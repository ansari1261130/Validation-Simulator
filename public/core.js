'use strict';

const $ = (sel, el = document) => el.querySelector(sel);

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'for') el.setAttribute('for', v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function apiHeaders(additional = {}) {
  const csrf = globalThis.validationSimulatorEnterprise?.csrf;
  return { 'Content-Type': 'application/json', ...additional, ...(csrf ? { [csrf.headerName]: csrf.token } : {}) };
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: apiHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || res.statusText);
  return json;
}

async function apiStream(path, body, onEvent) {
  const response = await fetch(path, { method: 'POST',
    headers: apiHeaders({ Accept: 'application/x-ndjson' }),
    body: JSON.stringify({ ...body, stream: true }) });
  if (!response.ok) throw new Error((await response.json()).error || response.statusText);
  if (!response.headers.get('Content-Type')?.includes('application/x-ndjson') || !response.body)
    throw new Error('Live progress is unavailable. Restart the simulator and refresh the utility.');
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = '', result = null;
  function event(line) {
    if (!line.trim()) return;
    const data = JSON.parse(line);
    if (result) throw new Error('Unexpected progress after comparison completion.');
    if (data.type === 'error') throw new Error(data.error || 'Live comparison failed.');
    if (data.type === 'complete') {
      if (!Array.isArray(data.results)) throw new Error('Invalid comparison completion response.');
      result = { results: data.results };
    } else if (['started', 'result'].includes(data.type)) onEvent(data);
    else throw new Error('Invalid comparison progress event.');
  }
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        event(buffer.slice(0, newline)); buffer = buffer.slice(newline + 1);
      }
      if (done) break;
    }
    if (buffer.trim()) event(buffer);
    if (!result) throw new Error('Live progress connection ended before completion. Retry the comparison.');
    return result;
  } finally { reader.releaseLock(); }
}

const serverConnections = new Map();
function serverConnection(connection) {
  const conn = { server: connection.server.trim(), catalog: connection.catalog?.trim() || '', token: connection.token?.trim() || undefined };
  if (!conn.token) {
    const pivot = SIDES.map((side) => state.sides[side]).find((source) =>
      source.connected && source.schema && !source.bim &&
      source.server.trim() === conn.server && (!conn.catalog || source.catalog.trim() === conn.catalog) && source.token.trim());
    if (pivot) conn.token = pivot.token.trim();
  }
  return conn;
}
function connectServer(connection) {
  const conn = serverConnection(connection);
  const key = JSON.stringify([conn.server, conn.token || '']);
  if (!serverConnections.has(key)) {
    const request = api('/api/connect', { conn }).finally(() => serverConnections.delete(key));
    serverConnections.set(key, request);
  }
  return serverConnections.get(key).then((result) => structuredClone(result));
}

function toast(msg, isErr) {
  const t = h('div', { class: `toast${isErr ? ' err' : ''}` }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), isErr ? 7000 : 3500);
}

function openDialog(title, bodyNodes, buttons) {
  const dlg = $('#dlg');
  dlg.replaceChildren(
    h('div', { class: 'dh' }, title, h('button', { class: 'link', onclick: () => dlg.close(), title: 'Close' }, '✕')),
    h('div', { class: 'db' }, ...bodyNodes),
    h('div', { class: 'df' }, ...buttons)
  );
  dlg.showModal();
  return dlg;
}

const SIDES = ['A', 'B'];
const other = (s) => (s === 'A' ? 'B' : 'A');
const DEFAULT_OPTS = { okPct: 0.1, failPct: 1, maxRows: 50000 };

const state = {
  sides: { A: newSide('Model A'), B: newSide('GPSHUBAS') },
  layout: emptyLayout(),
  opts: { ...DEFAULT_OPTS },
  aliases: [],
  result: null,
  exports: new Map(),
  runVersion: 0,
  running: false,
  sections: [],
  sourceId: null,
};

function emptyLayout() {
  return { filters: [], cols: [], rows: [], values: [], pivotFilters: [], pivotSort: [] };
}

function newSide(lbl) {
  return { label: lbl, server: '', catalog: '', token: '', status: 'idle', message: '', catalogs: [], schema: null, index: null, bim: null, connected: false };
}

let pairSeq = 0;
function newPair() {
  return {
    id: `p${Date.now().toString(36)}${++pairSeq}`,
    label: '',
    A: [],
    B: [],
    valueMap: {},
    filter: { A: { values: [], type: 'string' }, B: { values: [], type: 'string' } },
    selections: { A: {}, B: {} },
    auto: { A: false, B: false },
  };
}

const isGpsHubServer = (server) => /^GPSHUBAS(?:\.corp\.microsoft\.com)?$/i.test((server || '').trim());
// A model is named after its GPSHUBAS server or, otherwise, the selected database; only then does the typed name apply.
const derivedLabel = (source) => (isGpsHubServer(source.server) ? 'GPSHUBAS' : source.catalog?.trim() || '');
function connectionLabel(side, source) {
  const derived = derivedLabel(source);
  if (derived) return derived;
  const configured = source.label?.trim();
  return configured && configured !== 'Our model' ? configured : (side === 'A' ? 'Model A' : 'Model B');
}
const label = (side) => `${connectionLabel(side, state.sides[side])} - ${side === 'A' ? 'Source' : 'Target'}`;
const fkey = (f) => `${f.kind}|${f.table}|${f.name}`;
const fdisp = (f) => (f.kind === 'measure' ? `[${f.name}]` : `${f.table}[${f.name}]`);
function valueLabel(v) {
  return v === null || v === undefined || v === '' ? '(blank)' : String(v);
}
const isDemoServer = (s) => /^demo:/i.test(s || '');

function connOf(side) {
  const s = state.sides[side];
  return { server: s.server.trim(), catalog: s.catalog.trim(), token: s.token.trim() || undefined };
}

function modelConnectionHeader(side, title, create = h) {
  return create('div', { class: 'conn-head' },
    create('span', { class: `model-badge ${side}`, 'aria-hidden': 'true' }, side),
    create('div', { class: 'conn-title' },
      create('span', { class: 'conn-kicker' }, side === 'A' ? 'Model A - Source' : 'Model B - Target'), title));
}

const STORE_KEY = 'validation-simulator.v1';
function accountStorageKey(base) {
  const profile = globalThis.validationSimulatorEnterprise?.profile;
  return profile ? `${base}.${profile.tenantId}.${profile.userId}` : base;
}

function connectionKey(sides = state.sides) {
  return JSON.stringify(SIDES.map((s) => [sides[s].server.trim().toLowerCase(), sides[s].catalog.trim().toLowerCase()]));
}

function discardResult() {
  state.runVersion++;
  state.result = null;
  const box = $('#results');
  box.hidden = true;
  box.replaceChildren();
  $('#runMsg').textContent = '';
}

function resetExportSession() {
  discardResult();
  state.exports.clear();
  state.sections.forEach((s) => { s.result = null; });
  renderExportSession();
  renderSections();
}

function connectionMode(side) {
  const s = state.sides[side];
  return s.bim ? 'bim' : s.connected ? 'live' : 'none';
}

function changeConnection(side, key, value) {
  const s = state.sides[side];
  const changed = key === 'token' ? s[key] !== value : s[key].trim().toLowerCase() !== value.trim().toLowerCase();
  s[key] = value;
  if (changed && s.bim) resetExportSession();
  else if (changed) {
    s.schema = null;
    s.index = null;
    if (key !== 'catalog') s.connected = false;
    s.catalogs = key === 'catalog' ? s.catalogs : [];
    resetExportSession();
    setStatus(side, 'idle', s.connected ? 'Database changed. Press “Load fields”.' : 'Connection changed. Connect or load fields again.');
    renderFieldPanel();
  }
  applyConnectionState(side);
  refreshLabels();
  persist();
}

// Auto-save keeps the working pivot and connections; validation sections live for the session and in Export JSON.
function snapshot(includeSections = true) {
  return {
    version: 3,
    sides: Object.fromEntries(SIDES.map((k) => [k, { label: state.sides[k].label, server: state.sides[k].server,
      catalog: state.sides[k].catalog, ...(state.sides[k].bim ? { bim: state.sides[k].bim } : {}) }])),
    layout: state.layout,
    opts: state.opts,
    sourceId: includeSections ? state.sourceId : null,
    sections: includeSections ? state.sections.map((s) => ({ id: s.id, name: s.name, layout: s.layout, opts: s.opts })) : [],
  };
}

function applySnapshot(snap, { restoreSections = true } = {}) {
  if (state.running) throw new Error('Wait for the running validation before importing a configuration.');
  const project = ValidationConfig.project(snap);
  [project, ...project.sections].forEach((s) => {
    for (const area of ['filters', 'rows', 'cols']) s.layout[area].forEach((p) => Compare.normMap(p.valueMap));
    validatePivotSettings(s.layout);
  });
  resetExportSession();
  for (const k of SIDES) {
    const s = project.sides[k];
    const server = k === 'B' && isGpsHubServer(s.server) ? 'GPSHUBAS' : (s.server || '');
    if (state.sides[k].server !== server || state.sides[k].catalog !== (s.catalog || '')) {
      Object.assign(state.sides[k], { schema: null, index: null, token: '', status: 'idle', message: '', catalogs: [], connected: false });
    }
    const hadBim = !!state.sides[k].bim;
    Object.assign(state.sides[k], { label: s.label || state.sides[k].label, server, catalog: s.catalog || '', bim: s.bim || null });
    if (s.bim) {
      state.sides[k].connected = false;
      state.sides[k].schema = structuredClone(s.bim.schema);
      indexFields(k);
      setStatus(k, 'ok', `BIM file: ${s.bim.name}. Numeric queries still require the configured model.`);
    } else if (hadBim) Object.assign(state.sides[k], { schema: null, index: null, status: 'idle', message: '' });
  }
  state.sections = restoreSections ? project.sections.map((s) => ({ ...s, result: null })) : [];
  state.sourceId = restoreSections ? project.sourceId : null;
  state.layout = project.layout;
  state.opts = project.opts;
  renderSections();
}

function persist() {
  try { localStorage.setItem(accountStorageKey(STORE_KEY), JSON.stringify(snapshot(false))); }
  catch (e) { toast(`Could not save this configuration in browser storage: ${e.message}. Use Export JSON.`, true); }
  renderSections();
}

let sectionSeq = 0;
