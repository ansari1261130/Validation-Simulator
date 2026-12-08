'use strict';
// Power BI engine over the Power BI REST API (workspace/datasets + executeQueries). Read-only: DAX EVALUATE only.
// Used for powerbi:// servers because it needs only a normal user token (no XMLA endpoint access).
const API = 'https://api.powerbi.com/v1.0/myorg';
const ROW_LIMIT = 100000; // executeQueries hard limit per query

const wsCache = new Map(); // workspace name -> id
const dsCache = new Map(); // wsId -> [{id,name}]
const discovery = require('./single-flight')();

function workspaceName(server) {
  const m = /^powerbi:\/\/[^/]+\/v1\.0\/[^/]+\/(.+?)\/?$/i.exec(server.trim());
  if (!m) throw new Error('Power BI server must look like powerbi://api.powerbi.com/v1.0/myorg/<workspace name>');
  return decodeURIComponent(m[1]);
}

function apiError(status, json, text) {
  const details = json && json.error && json.error['pbi.error'] && json.error['pbi.error'].details;
  const detail = Array.isArray(details) ? details.map((d) => d.detail && d.detail.value).filter(Boolean).join(' ') : '';
  const msg = detail || (json && json.error && (json.error.message || json.error.code)) || (text || '').slice(0, 300) || 'request failed';
  const hint = status === 401 ? ' (sign-in expired — press Connect again)' : status === 403 ? ' (you need Build permission on the semantic model)' : '';
  return new Error(`Power BI API ${status}: ${msg}${hint}`);
}

async function pbi(token, method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) throw apiError(res.status, json, text);
  return json;
}

function listAll(token, path) {
  return discovery(JSON.stringify([token, path]), () => readPages(token, path));
}

async function readPages(token, path) {
  const values = [], visited = new Set();
  while (path) {
    if (visited.has(path)) throw new Error('Power BI returned a repeated pagination link.');
    visited.add(path);
    const page = await pbi(token, 'GET', path);
    if (!Array.isArray(page?.value)) throw new Error('Power BI did not return an item list.');
    values.push(...page.value);
    const next = page['@odata.nextLink'] || page.continuationUri;
    if (next && !next.startsWith(API + '/')) throw new Error('Power BI returned an invalid pagination link.');
    path = next ? next.slice(API.length) : null;
  }
  return values;
}

async function workspaceId(token, name) {
  const key = name.toLowerCase();
  if (wsCache.has(key)) return wsCache.get(key);
  const q = `/groups?$filter=${encodeURIComponent(`name eq '${name.replace(/'/g, "''")}'`)}&$top=5`;
  const list = await listAll(token, q);
  const hit = list.find((g) => g.name.toLowerCase() === key);
  if (!hit) throw new Error(`Workspace "${name}" was not found, or your account has no access to it.`);
  wsCache.set(key, hit.id);
  return hit.id;
}

async function datasets(token, wsId, refresh) {
  if (!refresh && dsCache.has(wsId)) return dsCache.get(wsId);
  const rows = await listAll(token, `/groups/${wsId}/datasets`);
  const list = rows.map((d) => ({ id: d.id, name: d.name }));
  dsCache.set(wsId, list);
  return list;
}

async function resolve(token, conn) {
  const ws = await workspaceId(token, workspaceName(conn.server));
  if (!conn.catalog) throw new Error('Choose a semantic model first.');
  let list = await datasets(token, ws);
  let ds = list.find((d) => d.name.toLowerCase() === conn.catalog.trim().toLowerCase());
  if (!ds) {
    list = await datasets(token, ws, true);
    ds = list.find((d) => d.name.toLowerCase() === conn.catalog.trim().toLowerCase());
  }
  if (!ds) throw new Error(`Semantic model "${conn.catalog}" was not found in workspace "${workspaceName(conn.server)}".`);
  return { ws, ds: ds.id };
}

function inferType(v) {
  if (typeof v === 'number') return 'Double';
  if (typeof v === 'boolean') return 'Boolean';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)) return 'DateTime';
  return 'String';
}

async function runQuery(token, conn, dax, maxRows) {
  const { ws, ds } = await resolve(token, conn);
  const r = await pbi(token, 'POST', `/groups/${ws}/datasets/${ds}/executeQueries`, {
    queries: [{ query: dax }],
    serializerSettings: { includeNulls: true },
  });
  const res = r && r.results && r.results[0];
  if (r?.error || res?.tables?.some((table) => table.error)) throw new Error(`DAX result error: ${JSON.stringify(r.error || res.tables.find((table) => table.error).error).slice(0, 500)}`);
  if (res && res.error) throw new Error(`DAX error: ${JSON.stringify(res.error).slice(0, 500)}`);
  if (!res || !Array.isArray(res.tables) || res.tables.length !== 1) throw new Error('Power BI did not return a single query table. Retry the request; no comparison was generated.');
  const rows = (res && res.tables && res.tables[0] && res.tables[0].rows) || [];
  const keys = rows.length ? Object.keys(rows[0]) : [];
  const limit = Math.min(maxRows || ROW_LIMIT, ROW_LIMIT);
  const out = rows.slice(0, limit).map((row) => keys.map((k) => (row[k] === undefined ? null : row[k])));
  return {
    columns: keys.map((k) => ({ name: k, type: inferType(rows[0][k]) })),
    rows: out,
    truncated: rows.length > limit || rows.length >= ROW_LIMIT,
  };
}

const norm = (s) => String(s).replace(/^\[|\]$/g, '').toLowerCase();

function pick(row, name) {
  for (const k of Object.keys(row)) if (norm(k).endsWith(name)) return row[k];
  return undefined;
}

async function schema(token, conn) {
  const [cols, meas] = await Promise.all([
    runQuery(token, conn, 'EVALUATE INFO.VIEW.COLUMNS()', ROW_LIMIT),
    runQuery(token, conn, 'EVALUATE INFO.VIEW.MEASURES()', ROW_LIMIT),
  ]);
  const toObjs = (r) => r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [norm(c.name), row[i]])));
  const tables = new Map();
  for (const c of toObjs(cols)) {
    if (c.ishidden === true || !c.table || !c.name || String(c.name).startsWith('RowNumber')) continue;
    if (!tables.has(c.table)) tables.set(c.table, []);
    tables.get(c.table).push(String(c.name));
  }
  const measures = toObjs(meas)
    .filter((m) => m.ishidden !== true && m.name)
    .map((m) => ({ name: String(m.name), table: String(m.table || ''), folder: String(m.displayfolder || '') }));
  return {
    cube: 'Model',
    tables: [...tables.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, columns]) => ({ name, columns: [...new Set(columns)].sort((a, b) => a.localeCompare(b)) })),
    measures,
  };
}

async function call(conn, token, action, extra) {
  switch (action) {
    case 'ping': return { pong: true, engine: 'Power BI REST executeQueries' };
    case 'catalogs': {
      const ws = await workspaceId(token, workspaceName(conn.server));
      const list = await datasets(token, ws, true);
      return { catalogs: list.map((d) => d.name).sort((a, b) => a.localeCompare(b)) };
    }
    case 'schema': return schema(token, conn);
    case 'query': return runQuery(token, conn, extra.query, extra.maxRows);
    default: throw new Error(`Unknown action '${action}'`);
  }
}

module.exports = { call };
