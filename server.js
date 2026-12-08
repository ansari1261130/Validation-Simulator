'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { buildPivotDax, buildValuesDax, typeFromClr } = require('./lib/dax');
const { isDuplicateValuesError, explainDuplicateValues, isResultTooLargeError, explainResultTooLarge } = require('./lib/diagnose');
const { buildXlsx } = require('./lib/xlsx');
const demo = require('./lib/demo');
const live = require('./lib/live');
const aliasStore = require('./lib/aliasstore');
const prereqs = require('./lib/prereqs');
const { importFile } = require('./lib/file-import');
const modelMetadata = require('./lib/model-metadata');
const ModelCompare = require('./public/model-compare');
const notebooks = require('./lib/notebooks');
const pipelines = require('./lib/pipelines');
const fabric = require('./lib/fabric');
const compareBatch = require('./lib/definition-batch');

const PORT = Number(process.env.PORT) || 5179;
const HOST = '127.0.0.1';
if (typeof require('zlib').crc32 !== 'function') {
  console.error(`Node.js 22.2 or newer is required (found ${process.version}).`);
  process.exit(1);
}
const PUBLIC = path.join(__dirname, 'public');
// Graph libraries are served from node_modules so they are never copied into public/.
const VENDOR = {
  '/vendor/cytoscape.min.js': path.join(__dirname, 'node_modules', 'cytoscape', 'dist', 'cytoscape.min.js'),
  '/vendor/cytoscape-dagre.min.js': path.join(__dirname, 'node_modules', 'cytoscape-dagre', 'dist', 'cytoscape-dagre.min.js'),
};
const CONFIG = path.join(__dirname, 'config');
const MAX_BODY = 100 * 1024 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

const schemaCache = new Map();
const SCHEMA_TTL = 15 * 60 * 1000;

const isDemo = (conn) => demo.isDemo(conn.server);
const need = (cond, msg) => { if (!cond) { const e = new Error(msg); e.status = 400; throw e; } };

async function connect(conn) {
  need(conn && conn.server, 'Enter a server name.');
  if (isDemo(conn)) return { catalogs: demo.catalogs(conn.server), auth: 'demo' };
  const auth = await live.getToken(conn.server, conn.token);
  const data = await live.call(conn, 'catalogs', { catalog: '' }, 120000);
  return { catalogs: data.catalogs || [], auth: auth ? `${auth.source}${auth.account ? ` (${auth.account})` : ''}` : 'Windows integrated' };
}

async function getSchema(conn, refresh) {
  need(conn && conn.server, 'Enter a server name.');
  if (isDemo(conn)) return demo.schema(conn.server);
  need(conn.catalog, 'Select a database / semantic model.');
  const key = `${conn.server}|${conn.catalog}`.toLowerCase();
  const hit = schemaCache.get(key);
  if (!refresh && hit && Date.now() - hit.at < SCHEMA_TTL) return hit.data;
  const data = await live.call(conn, 'schema', {}, 300000);
  schemaCache.set(key, { at: Date.now(), data });
  return data;
}

async function getValues(conn, { table, column, search, limit }) {
  need(table && column, 'table and column are required.');
  const lim = Math.min(Math.max(Number(limit) || 500, 1), 5000);
  if (isDemo(conn)) return demo.values(conn.server, table, column, search, lim);
  let res;
  try { res = await live.call(conn, 'query', { query: buildValuesDax(table, column, search, lim), maxRows: lim + 1 }, 120000); }
  catch (e) {
    if (!isDuplicateValuesError(e)) throw e;
    throw await explainDuplicateValues(e, { rows: [{ table, column }] }, () => Promise.reject(e));
  }
  const type = typeFromClr(res.columns[0] && res.columns[0].type);
  const vals = res.rows.map((r) => r[0]);
  return { type, values: vals.slice(0, lim), truncated: vals.length > lim };
}

async function runPivot(conn, queries, maxRows) {
  need(Array.isArray(queries) && queries.length, 'No queries supplied.');
  const out = [];
  for (const q of queries) {
    const started = Date.now();
    const dax = buildPivotDax(q.spec);
    let data;
    if (isDemo(conn)) data = demo.pivot(conn.server, q.spec);
    else {
      try { data = await live.call(conn, 'query', { query: dax, maxRows: maxRows || 50000 }, 600000); }
      catch (e) {
        if (isResultTooLargeError(e)) throw explainResultTooLarge(e, q.spec);
        if (!isDuplicateValuesError(e)) throw e;
        throw await explainDuplicateValues(e, q.spec, (query) => live.call(conn, 'query', { query, maxRows: 2 }, 120000));
      }
    }
    out.push({ name: q.name, dax, columns: data.columns, rows: data.rows, truncated: !!data.truncated, ms: Date.now() - started });
  }
  return out;
}

async function route(req, body) {
  const url = new URL(req.url, `http://${HOST}`);
  switch (`${req.method} ${url.pathname}`) {
    case 'GET /api/health': return { ok: true, node: process.version };
    case 'GET /api/config': {
      const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(CONFIG, f), 'utf8')); } catch { return d; } };
      return { connections: read('connections.json', {}), aliases: read('aliases.json', []) };
    }
    case 'POST /api/connect': return connect(body.conn);
    case 'POST /api/prereqs': return prereqs.check();
    case 'POST /api/models/metadata': return modelMetadata.load(body.conn);
    case 'POST /api/models/diff': return modelMetadata.diff(body.a, body.b);
    case 'POST /api/notebooks/list': return notebooks.list(body.source);
    case 'POST /api/notebooks/import': return notebooks.importNotebooks(body.files);
    case 'POST /api/notebooks/read': return notebooks.read(body.source, body.id, { resolveLakehouses: body.resolveLakehouses === true });
    case 'POST /api/notebooks/inventory': return notebooks.inventory(body.A, body.B);
    case 'POST /api/notebooks/diff': return notebooks.lineDiff(body.a, body.b);
    case 'POST /api/notebooks/compare': return notebooks.compare(body.a, body.b);
    case 'POST /api/notebooks/compare-batch': return compareBatch(body, notebooks);
    case 'POST /api/fabric/folders': return fabric.folders(body.source);
    case 'POST /api/pipelines/list': return pipelines.list(body.source);
    case 'POST /api/pipelines/read': return pipelines.read(body.source, body.id);
    case 'POST /api/pipelines/inventory': return notebooks.inventory(body.A, body.B);
    case 'POST /api/pipelines/compare': return pipelines.compare(body.a, body.b);
    case 'POST /api/pipelines/compare-batch': return compareBatch(body, pipelines);
    case 'POST /api/files/import': {
      try { return await importFile(body); }
      catch (e) { throw Object.assign(e, { status: 400 }); }
    }
    case 'POST /api/aliases': {
      try { return { aliases: aliasStore.save(path.join(CONFIG, 'aliases.json'), body.groups) }; }
      catch (e) { throw Object.assign(e, { status: e.status || 400 }); }
    }
    case 'POST /api/schema': return getSchema(body.conn, body.refresh);
    case 'POST /api/values': return getValues(body.conn, body);
    case 'POST /api/pivot': return { results: await runPivot(body.conn, body.queries, body.maxRows) };
    default: return undefined;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('Request too large.'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('Invalid JSON body.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function send(res, status, payload, headers = {}) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload));
  res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Length': buf.length, ...headers });
  res.end(buf);
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${HOST}`);
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  if (VENDOR[rel]) return send(res, 200, fs.readFileSync(VENDOR[rel]), { 'Content-Type': MIME['.js'] });
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
  }
  send(res, 200, fs.readFileSync(file), { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
}

const server = http.createServer(async (req, res) => {
  try {
    const hostOk = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.headers.host || '');
    const origin = req.headers.origin;
    if (!hostOk || (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) && !/^vscode-webview:\/\//i.test(origin))) {
      return send(res, 403, { error: 'Forbidden' });
    }
    if (!req.url.startsWith('/api/')) return serveStatic(req, res);

    const body = req.method === 'POST' ? await readBody(req) : {};
    if (req.method === 'POST' && body.stream === true && ['/api/notebooks/compare-batch', '/api/pipelines/compare-batch'].includes(req.url)) {
      const event = (data) => {
        if (res.destroyed) return;
        if (!res.headersSent) res.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'application/x-ndjson; charset=utf-8' });
        res.write(JSON.stringify(data) + '\n');
      };
      try {
        const result = await compareBatch(body, req.url.includes('/notebooks/') ? notebooks : pipelines, event);
        event({ type: 'complete', ...result });
      } catch (e) {
        if (!res.headersSent) throw e;
        event({ type: 'error', error: e.message });
      }
      res.end();
      return;
    }
    if (req.method === 'POST' && req.url.split('?')[0] === '/api/models/export') {
      return send(res, 200, buildXlsx({ sheets: modelMetadata.sheets(ModelCompare.compare(body.A, body.B)) }), {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="semantic-model-comparison.xlsx"',
      });
    }
    if (req.method === 'POST' && req.url.startsWith('/api/export')) {
      need(body.sheets && body.sheets.length, 'No sheets to export.');
      const name = String(body.filename || 'validation').replace(/[^\w\- .]/g, '_').slice(0, 80);
      return send(res, 200, buildXlsx({ sheets: body.sheets }), {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${name}.xlsx"`,
      });
    }
    const data = await route(req, body);
    if (data === undefined) return send(res, 404, { error: 'Unknown endpoint' });
    send(res, 200, data);
  } catch (e) {
    send(res, e.status || 500, { error: e.message || String(e) });
  }
});

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use. Close the other instance or start with a different port:  set PORT=5180 && node --use-system-ca server.js`
    : e.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => console.log(`Validation Simulator running at http://localhost:${PORT}  (Ctrl+C to stop)`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { live.shutdown(); process.exit(0); });
process.on('exit', () => live.shutdown());

module.exports = { server };
