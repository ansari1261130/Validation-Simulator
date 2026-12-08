'use strict';
/* Builder: connections, field tree, pivot areas (pairs), dialogs */

const AREAS = [
  { id: 'filters', title: 'Filters', hint: 'Drop columns to filter by' },
  { id: 'cols', title: 'Columns', hint: 'Drop columns to pivot across' },
  { id: 'rows', title: 'Rows', hint: 'Drop columns to group by' },
  { id: 'values', title: 'Values', hint: 'Drop measures to compare' },
];

/* ---------- connections ---------- */

const PLACEHOLDER = {
  A: 'powerbi://api.powerbi.com/v1.0/myorg/<workspace>',
  B: 'GPSHUBAS  or  asazure://<region>.asazure.windows.net/<server>',
};

function renderConnections() {
  ConnectionCards.clear($('#connCards'));
  $('#connCards').replaceChildren(...SIDES.map(connCard));
  SIDES.forEach(renderStatus);
}

const SAVED_KEY = 'validation-simulator.connections.v1';
const SAVED_LIMIT = 20;
const savedKey = (c) => `${c.server.trim().toLowerCase()}|${(c.catalog || '').trim().toLowerCase()}`;

function savedConnections() {
  try {
    const list = JSON.parse(localStorage.getItem(accountStorageKey(SAVED_KEY)) || '[]');
    return Array.isArray(list) ? list.filter((c) => c && typeof c.server === 'string' && c.server.trim()).slice(0, SAVED_LIMIT) : [];
  } catch { return []; }
}

function writeSavedConnections(list) {
  try { localStorage.setItem(accountStorageKey(SAVED_KEY), JSON.stringify(list.slice(0, SAVED_LIMIT))); }
  catch (e) { toast(`Could not save the connection list: ${e.message}`, true); }
}

// Remembers a server/database that connected successfully (never tokens, never demo servers).
function rememberConnection(side, s = state.sides[side]) {
  const server = s.server.trim();
  if (!server || isDemoServer(server)) return;
  const entry = { server, catalog: s.catalog.trim(), usedAt: Date.now() };
  const others = savedConnections().filter((c) => savedKey(c) !== savedKey(entry) &&
    !(entry.catalog && !c.catalog && c.server.trim().toLowerCase() === server.toLowerCase()));
  writeSavedConnections([entry, ...others]);
}

function forgetConnection(index) {
  const list = savedConnections();
  if (!list[index]) return;
  list.splice(index, 1);
  writeSavedConnections(list);
  renderConnections();
}

function useSavedConnection(side, index) {
  const entry = savedConnections()[Number(index)];
  if (!entry) return;
  if (state.running) return toast('Wait for the running validation before changing the connection.', true);
  if (connectionMode(side) !== 'none') return toast('Disconnect first to choose a different saved connection.', true);
  changeConnection(side, 'server', entry.server);
  changeConnection(side, 'catalog', entry.catalog || '');
  renderConnections();
  return connectSide(side);
}

function connectionReady(side) {
  const s = state.sides[side];
  return !!s.server.trim() && (!!s.catalog.trim() || isDemoServer(s.server));
}

function connectionControls(side) {
  const s = state.sides[side];
  const mode = connectionMode(side);
  const busy = s.status === 'busy';
  const ready = connectionReady(side);
  const missing = 'Enter both the server and the database name first.';
  return {
    server: { disabled: mode === 'live', title: mode === 'live' ? 'Disconnect to change the server.' : '' },
    catalog: { disabled: mode === 'live', title: mode === 'live' ? 'Disconnect to change the database.' : '' },
    token: { disabled: mode === 'live' },
    saved: { disabled: mode !== 'none' || busy || state.running, title: mode !== 'none' ? 'Disconnect to choose another saved connection.' : '' },
    find: { disabled: mode !== 'none' || busy || !s.server.trim(),
      title: !s.server.trim() ? 'Enter the server first.' : 'List the models available on this server' },
    dbselect: { disabled: mode !== 'none' || busy },
    connect: { disabled: mode !== 'none' || busy || !ready,
      title: mode === 'bim' ? 'Disconnect the BIM file to connect to a live server.' : mode === 'live' ? 'Already connected to the live server.' : !ready ? missing : 'Connect to the live server and load its fields' },
    load: { disabled: mode === 'bim' || busy || !ready, title: mode === 'bim' ? 'Disconnect the BIM file to load live fields.' : !ready ? missing : 'Reload the live model fields' },
    bim: { disabled: state.running || mode !== 'none' || busy,
      title: mode === 'live' ? 'Disconnect the live server to connect a BIM file.' : mode === 'bim' ? 'A BIM file is already connected.' : 'Connect a BIM file' },
  };
}

// Keeps button/input states in step with the connection state without re-rendering (and losing focus in) the card.
function applyConnectionState(side) {
  const controls = connectionControls(side);
  const updates = [];
  for (const [name, { disabled, title }] of Object.entries(controls)) {
    const el = $(`#ctl-${name}-${side}`);
    if (!el) continue;
    updates.push({ element: el, attributes: { disabled: !!disabled, ...(title !== undefined ? { title } : {}) } });
  }
  ConnectionCards.updateControls(updates);
}

function connCard(side) {
  const h = ConnectionCards.element;
  const s = state.sides[side];
  const mode = connectionMode(side);
  const ctl = connectionControls(side);
  const saved = savedConnections();
  const current = saved.findIndex((c) => savedKey(c) === savedKey(s));
  return ConnectionCards.mount(
    { class: `conn side${side}${mode === 'none' ? '' : ' active'}` },
    modelConnectionHeader(side,
        h('input', { id: `name-${side}`, class: 'conn-name', value: connectionLabel(side, s), placeholder: 'Display name',
          readOnly: !!derivedLabel(s),
          title: isGpsHubServer(s.server) ? 'Uses the GPSHUBAS server name.' : s.catalog.trim() ? 'Uses the selected database / semantic-model name.' : 'Display name',
          oninput: (e) => { s.label = e.target.value; persist(); refreshLabels(); } }), h),
    saved.length ? h('div', { class: 'row' }, 'Saved',
      h('div', { class: 'saved-row' },
        h('select', { id: `ctl-saved-${side}`, 'aria-label': `Saved connections for ${label(side)}`, disabled: ctl.saved.disabled, title: ctl.saved.title,
          onchange: (e) => { const index = e.target.value; e.target.value = ''; if (index !== '') useSavedConnection(side, index); } },
        h('option', { value: '' }, 'Choose a previously used connection…'),
        ...saved.map((c, i) => h('option', { value: String(i), selected: i === current }, c.catalog ? `${c.server}  ·  ${c.catalog}` : c.server))),
        h('button', { class: 'row-remove', 'aria-label': `Forget the saved connection for ${label(side)}`, title: 'Forget this saved connection',
          disabled: current < 0, onclick: () => forgetConnection(current) }, '✕'))) : null,
    h('div', { class: 'row' }, 'Server',
      h('input', { id: `ctl-server-${side}`, value: s.server, placeholder: PLACEHOLDER[side], spellcheck: false, disabled: ctl.server.disabled,
        title: ctl.server.title, oninput: (e) => changeConnection(side, 'server', e.target.value) })),
    h('div', { class: 'row' }, 'Database',
      h('div', { class: 'db-row' },
        h('input', { id: `ctl-catalog-${side}`, value: s.catalog, list: `cat-${side}`, placeholder: 'Semantic model / database name', spellcheck: false, disabled: ctl.catalog.disabled,
          title: ctl.catalog.title, oninput: (e) => changeConnection(side, 'catalog', e.target.value) }),
        h('datalist', { id: `cat-${side}` }, s.catalogs.map((c) => h('option', { value: c }))),
        h('button', { id: `ctl-find-${side}`, class: 'find-db', disabled: ctl.find.disabled, title: ctl.find.title, onclick: () => findDatabases(side) }, 'Find models'))),
    s.catalogs.length ? h('div', { class: 'row' }, 'Choose',
      h('select', { id: `ctl-dbselect-${side}`, 'aria-label': `Databases on the ${label(side)} server`, disabled: ctl.dbselect.disabled,
        onchange: (e) => {
          if (!e.target.value) return;
          const input = $(`#ctl-catalog-${side}`);
          if (input) input.value = e.target.value;
          changeConnection(side, 'catalog', e.target.value);
        } },
      h('option', { value: '' }, `${s.catalogs.length} model(s) found — select one`),
      ...s.catalogs.map((c) => h('option', { value: c, selected: c.toLowerCase() === s.catalog.trim().toLowerCase() }, c)))) : null,
    h('div', { class: 'conn-actions' },
      h('span', { class: 'muted' }, mode === 'bim' ? 'BIM file active: server/database below are only where values are queried.' :
        'Read-only: only DAX EVALUATE / schema queries are sent.'),
      h('button', { id: `ctl-connect-${side}`, class: 'primary', disabled: ctl.connect.disabled, onclick: () => connectSide(side), title: ctl.connect.title }, 'Connect to Live Server'),
      h('button', { id: `ctl-load-${side}`, disabled: ctl.load.disabled, onclick: () => loadSchema(side, true), title: ctl.load.title }, 'Load fields')),
    h('div', { class: 'conn-or' }, h('span', {}, 'or')),
    h('div', { class: 'bim-controls' },
      h('button', { id: `ctl-bim-${side}`, onclick: () => $(`#bim-${side}`).click(), disabled: ctl.bim.disabled, title: ctl.bim.title }, 'Connect BIM File'),
      h('input', { id: `bim-${side}`, type: 'file', accept: '.bim,application/json', hidden: true,
        onchange: (e) => { if (e.target.files[0]) loadBimFile(side, e.target.files[0]); e.target.value = ''; } }),
      h('span', { class: 'muted' }, s.bim ? `Metadata: ${s.bim.name}. Values and validation still query this server/database.` :
        'Optional .bim metadata; numeric validation requires a live connection.')),
    h('details', {}, h('summary', {}, 'Advanced: sign-in / token'),
      h('div', { class: 'muted', style: 'margin:6px 0' }, 'Power BI / Azure AS use your Microsoft sign-in (Az PowerShell or Azure CLI). On-prem servers use Windows authentication. You can also paste an access token here (kept in memory only, never saved).'),
      h('textarea', { id: `ctl-token-${side}`, rows: 2, placeholder: 'Optional: paste an access token', value: s.token, style: 'width:100%', disabled: ctl.token.disabled,
        oninput: (e) => changeConnection(side, 'token', e.target.value) })),
    h('div', { id: `status-${side}`, class: 'status' })
  );
}

function setStatus(side, kind, msg) {
  Object.assign(state.sides[side], { status: kind, message: msg });
  renderStatus(side);
}

function renderStatus(side) {
  const el = $(`#status-${side}`);
  applyConnectionState(side);
  if (!el) return;
  const s = state.sides[side];
  const mode = connectionMode(side);
  const disconnect = (extra = {}) => h('button', { class: 'disconnect', 'aria-label': `Disconnect ${label(side)}`, disabled: state.running,
    onclick: () => disconnectSide(side), ...extra }, 'Disconnect');
  if (mode !== 'none' && s.status !== 'busy' && s.status !== 'fail') {
    el.className = 'status ok';
    el.replaceChildren(
      h('span', { class: 'chip ok connected', role: 'status' }, `● Connected · ${mode === 'bim' ? 'BIM file' : 'Live server'}`),
      h('span', { class: 'status-msg' }, s.message || ''), disconnect());
    return;
  }
  const txt = { idle: 'Not connected', busy: 'Working…', ok: 'Ready', fail: 'Error' }[s.status];
  el.className = `status ${s.status === 'fail' ? 'fail' : s.status === 'busy' ? 'busy' : ''}`;
  const help = s.status === 'fail' ? SetupHelp.explain(s.message) : null;
  el.replaceChildren(...[h('span', { class: `chip ${s.status === 'idle' ? '' : s.status}` }, txt),
    help ? setupHelpPanel(side, help, s.message) : h('span', { class: 'status-msg' }, s.message || ''),
    mode !== 'none' ? disconnect() : null].filter((node) => node !== null));
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied. Paste it into Windows PowerShell and press Enter.'); }
  catch { toast('Could not copy automatically. Select the command and copy it manually.', true); }
}

function setupHelpPanel(side, help, technical) {
  const check = h('div', { class: 'help-check', 'aria-live': 'polite' });
  const run = async (button) => {
    button.disabled = true;
    check.textContent = 'Checking this computer…';
    try {
      const scan = await api('/api/prereqs', {});
      check.replaceChildren(...SetupHelp.checklist(scan).map((item) => h('div', { class: `help-item ${item.ok ? 'ok' : 'bad'}` },
        h('span', {}, item.ok ? '✓' : '✗'), h('b', {}, item.label), h('span', { class: 'muted' }, item.detail))));
    } catch (e) { check.textContent = `Could not check: ${e.message}`; }
    button.disabled = false;
  };
  const checkButton = h('button', { class: 'soft', onclick: (e) => run(e.currentTarget) }, 'Check this computer');
  return h('div', { class: 'help' },
    h('div', { class: 'help-title' }, help.title),
    h('p', {}, help.summary),
    h('ol', {}, ...help.steps.map((step) => h('li', {}, step.text,
      step.command ? h('div', { class: 'help-cmd' }, h('code', {}, step.command),
        h('button', { class: 'link', 'aria-label': `Copy: ${step.command}`, onclick: () => copyText(step.command) }, 'Copy')) : null))),
    help.note ? h('p', { class: 'muted' }, help.note) : null,
    h('div', { class: 'help-actions' }, checkButton),
    check,
    h('details', { class: 'help-tech' }, h('summary', {}, 'Technical details'), h('pre', {}, technical || '')));
}

// Lists the databases on the typed server (no fields loaded, no connection marked) so one can be chosen.
async function findDatabases(side) {
  const s = state.sides[side];
  if (!s.server.trim()) return toast('Enter the server first.', true);
  if (connectionMode(side) !== 'none') return toast('Disconnect first to look for other models.', true);
  const server = s.server, token = s.token;
  setStatus(side, 'busy', 'Looking for models… (a Microsoft sign-in window may open)');
  try {
    const r = await connectServer(connOf(side));
    if (s.server !== server || s.token !== token) return;
    s.catalogs = r.catalogs || [];
    setStatus(side, 'idle', s.catalogs.length ? `${s.catalogs.length} model(s) found. Choose one, then connect.`
      : 'The server answered but listed no models. Type the model name manually.');
    renderConnections();
  } catch (e) {
    if (s.server === server && s.token === token) setStatus(side, 'fail', e.message);
  }
}

function disconnectSide(side) {
  const s = state.sides[side];
  if (state.running) return toast('Wait for the running validation before disconnecting.', true);
  const mode = connectionMode(side);
  if (mode === 'none') return;
  Object.assign(s, { bim: null, connected: false, schema: null, index: null, catalogs: [] });
  setStatus(side, 'idle', `Disconnected from the ${mode === 'bim' ? 'BIM file' : 'live server'}. Connect to a live server or connect a BIM file.`);
  renderConnections();
  applyConnectionState(side);
  renderFieldPanel();
  renderAreas();
  persist();
  toast(`${label(side)} disconnected. Pivot settings and existing results are kept.`);
}

async function connectSide(side) {
  const s = state.sides[side];
  if (connectionMode(side) === 'bim') return toast('Disconnect the BIM file before connecting to a live server.', true);
  if (!connectionReady(side)) return toast('Enter both the server and the database name before connecting.', true);
  const live = !isDemoServer(s.server);
  const server = s.server;
  const catalog = s.catalog;
  const token = s.token;
  setStatus(side, 'busy', live ? 'Connecting… (a Microsoft sign-in window may open)' : 'Connecting…');
  try {
    const r = await connectServer(connOf(side));
    if (s.server !== server || s.catalog !== catalog || s.token !== token || s.bim) return;
    s.catalogs = r.catalogs || [];
    if (!s.catalog.trim() && s.catalogs.length === 1) {
      s.catalog = s.catalogs[0];
      resetExportSession();
    }
    renderConnections();
    setStatus(side, 'busy', `Connected via ${r.auth}. Loading fields…`);
    if (s.catalog.trim()) await loadSchema(side);
    else setStatus(side, 'idle', `Server reachable via ${r.auth}, but no database is set. Enter the database name, then connect again.`);
  } catch (e) {
    if (s.server === server && s.catalog === catalog && s.token === token) setStatus(side, 'fail', e.message);
  }
}

async function loadSchema(side, refresh) {
  const s = state.sides[side];
  if (!s.server.trim()) return toast('Enter a server name first.', true);
  if (!s.catalog.trim() && !isDemoServer(s.server)) return toast('Choose a database / semantic model first.', true);
  if (s.bim && !refresh) {
    s.schema = structuredClone(s.bim.schema);
    indexFields(side);
    setStatus(side, 'ok', `BIM file: ${s.bim.name}. Numeric queries still use this connection.`);
    renderFieldPanel();
    return;
  }
  if (s.bim) return toast('Disconnect the BIM file before loading live fields.', true);
  setStatus(side, 'busy', 'Loading fields…');
  const key = JSON.stringify([s.server, s.catalog, s.token]);
  try {
    const schema = await api('/api/schema', { conn: connOf(side), refresh: !!refresh });
    if (JSON.stringify([s.server, s.catalog, s.token]) !== key || s.bim) return;
    s.schema = schema;
    s.connected = true;
    rememberConnection(side);
    indexFields(side);
    const cols = s.index.column.length;
    setStatus(side, 'ok', `Ready · ${s.schema.tables.length} tables · ${cols} columns · ${s.index.measure.length} measures`);
    renderFieldPanel();
    renderAreas();
    renderConnections();
    persist();
  } catch (e) {
    if (JSON.stringify([s.server, s.catalog, s.token]) === key) setStatus(side, 'fail', e.message);
  }
}

async function loadBimFile(side, file) {
  try {
    if (!SIDES.includes(side)) throw new Error('Choose a valid model side.');
    if (state.running) throw new Error('Wait for the running validation before importing BIM metadata.');
    if (connectionMode(side) !== 'none') throw new Error(`Disconnect the ${connectionMode(side) === 'bim' ? 'BIM file' : 'live server'} before connecting a BIM file.`);
    if (state.sides[side].status === 'busy') throw new Error('Wait for the connection attempt to finish.');
    if (file.size > 25 * 1024 * 1024) throw new Error('BIM files must be 25 MB or smaller.');
    const key = connectionKey();
    const schema = ValidationConfig.parseBim(JSON.parse((await file.text()).replace(/^\uFEFF/, '')));
    if (state.running || connectionKey() !== key || connectionMode(side) !== 'none') throw new Error('The connection changed or a query started. Import the BIM again.');
    resetExportSession();
    const source = state.sides[side];
    source.bim = { name: file.name || 'model.bim', schema };
    source.schema = structuredClone(schema);
    indexFields(side);
    setStatus(side, 'ok', `Imported ${source.bim.name}: ${source.index.column.length} columns, ${source.index.measure.length} measures. Metadata only; connect to the matching model to validate.`);
    renderConnections();
    renderFieldPanel();
    renderAreas();
    persist();
    toast(`BIM metadata loaded for ${label(side)}. No deployment, refresh or DAX-definition execution was performed. Previous results were cleared.`);
    return true;
  } catch (e) { toast(`BIM import failed: ${e.message}`, true); return false; }
}

function indexFields(side) {
  const s = state.sides[side];
  s.index = {
    column: s.schema.tables.flatMap((t) => t.columns.map((c) => ({ kind: 'column', table: t.name, name: c }))),
    measure: s.schema.measures.map((m) => ({ kind: 'measure', table: m.table, name: m.name })),
  };
}

function refreshLabels() {
  SIDES.forEach((side) => {
    const name = $(`#name-${side}`);
    if (!name) return;
    name.value = connectionLabel(side, state.sides[side]);
    name.readOnly = !!derivedLabel(state.sides[side]);
    name.title = isGpsHubServer(state.sides[side].server) ? 'Uses the GPSHUBAS server name.' :
      state.sides[side].catalog.trim() ? 'Uses the selected database / semantic-model name.' : 'Display name';
  });
  renderFieldTabs();
  renderAreas();
}

/* ---------- field panel ---------- */

let activeTab = 'A';
let fieldSearch = '';

function renderFieldPanel() {
  $('#fieldPanel').replaceChildren(
    h('div', { class: 'tabs', id: 'fieldTabs' }),
    h('input', { class: 'search', type: 'search', placeholder: 'Search fields…', value: fieldSearch, oninput: (e) => { fieldSearch = e.target.value; renderTree(); } }),
    h('div', { class: 'tree', id: 'tree' }),
    h('div', { class: 'tree-foot' },
      h('button', { class: 'link', id: 'btnAliases', title: 'Names that mean the same field in different models, used for automatic pairing', onclick: openAliasesDialog },
        `Name matches (${state.aliases.length})`))
  );
  renderFieldTabs();
  renderTree();
}

function renderFieldTabs() {
  const el = $('#fieldTabs');
  if (!el) return;
  const aliasButton = $('#btnAliases');
  if (aliasButton) aliasButton.textContent = `Name matches (${state.aliases.length})`;
  el.replaceChildren(
    ...SIDES.map((side) => {
      const n = state.sides[side].index ? state.sides[side].index.column.length + state.sides[side].index.measure.length : 0;
      return h('button', { class: `${side} ${activeTab === side ? 'active' : ''}`, onclick: () => { activeTab = side; renderFieldTabs(); renderTree(); } }, `${label(side)}${n ? ` (${n})` : ''}`);
    })
  );
}

function renderTree() {
  const tree = $('#tree');
  if (!tree) return;
  tree.replaceChildren();
  const side = activeTab;
  const s = state.sides[side];
  if (!s.schema) {
    tree.append(h('div', { class: 'muted', style: 'padding:12px' }, `Connect to ${label(side)} and load its fields to see them here.`));
    return;
  }
  const groups = s.schema.tables.map((t) => ({ title: t.name, items: t.columns.map((c) => ({ kind: 'column', table: t.name, name: c })) }));
  const byMeasureTable = new Map();
  for (const m of s.schema.measures) {
    if (!byMeasureTable.has(m.table)) byMeasureTable.set(m.table, []);
    byMeasureTable.get(m.table).push({ kind: 'measure', table: m.table, name: m.name });
  }
  for (const [t, items] of byMeasureTable) groups.unshift({ title: `Σ ${t}`, items });

  const q = fieldSearch.trim().toLowerCase();
  let budget = 400;
  for (const g of groups) {
    const items = q ? g.items.filter((f) => `${f.name} ${f.table}`.toLowerCase().includes(q)) : g.items;
    if (!items.length) continue;
    const det = h('details', { open: !!q }, h('summary', {}, g.title, ' ', h('span', { class: 'badge' }, `(${items.length})`)));
    const fill = (list) => list.forEach((f) => det.append(fieldRow(side, f)));
    if (q) {
      fill(items.slice(0, budget));
      budget -= items.length;
    } else {
      det.addEventListener('toggle', () => { if (det.open && !det.dataset.filled) { det.dataset.filled = '1'; fill(items.slice(0, 3000)); } });
    }
    tree.append(det);
    if (q && budget <= 0) { tree.append(h('div', { class: 'muted', style: 'padding:6px' }, 'More matches exist — refine the search.')); break; }
  }
  if (!tree.children.length) tree.append(h('div', { class: 'muted', style: 'padding:12px' }, 'No fields match.'));
}

function fieldRow(side, f) {
  const btn = (area, txt, title) => h('button', { title, onclick: (e) => { e.stopPropagation(); addField(side, f, area); } }, txt);
  const mini = f.kind === 'measure'
    ? [btn('values', 'V', 'Add to Values')]
    : [btn('filters', 'F', 'Add to Filters'), btn('cols', 'C', 'Add to Columns'), btn('rows', 'R', 'Add to Rows')];
  return h('div', {
    class: `fld ${f.kind}`, draggable: true, title: fdisp(f),
    ondragstart: (e) => { e.dataTransfer.setData('application/json', JSON.stringify({ side, field: f })); e.dataTransfer.effectAllowed = 'copy'; },
  }, h('span', { class: 'name' }, f.name), h('span', { class: 'mini' }, mini));
}

/* ---------- pairing helpers ---------- */

const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const tokens = (s) => new Set(String(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));

function similarity(a, b) {
  const x = tokens(a), y = tokens(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  x.forEach((t) => y.has(t) && inter++);
  return inter / (x.size + y.size - inter);
}

function suggest(fromSide, field) {
  const to = other(fromSide);
  const idx = state.sides[to].index;
  if (!idx) return null;
  const candidates = idx[field.kind];
  const nm = squash(field.name);
  for (const group of state.aliases) {
    const names = group.map(squash);
    if (!names.includes(nm)) continue;
    for (const n of names) {
      if (n === nm) continue;
      const hit = candidates.find((c) => squash(c.name) === n);
      if (hit) return hit;
    }
  }
  const exact = candidates.filter((c) => squash(c.name) === nm);
  if (exact.length) return exact.find((c) => squash(c.table) === squash(field.table)) || exact[0];
  return null;
}

/* ---------- name matches (aliases): remembered across sessions in config/aliases.json ---------- */

let aliasWrites = Promise.resolve();

// Writes run one after another so a later, longer list can never be overtaken by an earlier one.
function persistAliases(groups, message) {
  state.aliases = Aliases.clean(groups);
  const snapshot = state.aliases;
  renderFieldTabs();
  const write = aliasWrites.then(() => api('/api/aliases', { groups: snapshot }));
  aliasWrites = write.catch(() => {});
  return write.then(() => { if (message) toast(message); return true; }).catch((e) => {
    toast(`Could not save the name match to config/aliases.json (${e.message}). It applies until you reload.`, true);
    return false;
  });
}

// A manual pairing of two differently named single fields is remembered, so the next import or month finds it automatically.
function learnFromPair(pair) {
  if (pair.A.length !== 1 || pair.B.length !== 1) return false;
  const a = pair.A[0], b = pair.B[0];
  if (a.kind !== b.kind || squash(a.name) === squash(b.name) || Aliases.sameGroup(state.aliases, a.name, b.name)) return false;
  let next;
  try { next = Aliases.learn(state.aliases, a.name, b.name); } catch { return false; }
  persistAliases(next, `Remembered “${a.name}” = “${b.name}” in config/aliases.json. Edit it under Name matches.`);
  return true;
}

function openAliasesDialog() {
  const area = h('textarea', { rows: 14, spellcheck: false, 'aria-label': 'Name matches', style: 'width:100%; font-family: Consolas, monospace; font-size: 13px',
    placeholder: 'ACR = Azure Consumed Revenue Actual = Azure Consumed Revenue Actual MTD' });
  area.value = Aliases.format(state.aliases);
  const error = h('div', { class: 'mapping-error', role: 'alert' });
  let dialog;
  const save = async () => {
    let groups;
    try { groups = Aliases.parse(area.value); } catch (e) { error.textContent = e.message; return; }
    error.textContent = '';
    if (await persistAliases(groups, `Saved ${groups.length} name match group(s) to config/aliases.json.`)) dialog.close();
  };
  dialog = openDialog('Name matches', [
    h('p', { class: 'muted' }, 'Names that mean the same field or measure in different models. One group per line, names separated by “=”. A model only needs to contain one of the names. Lines starting with # are ignored. Matching ignores case, spaces and punctuation. Saved to config/aliases.json and used for automatic pairing, so a name that is wrong here will pair the wrong fields.'),
    area, error,
  ], [
    h('button', { onclick: () => dialog.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: save }, 'Save name matches'),
  ]);
  area.focus();
}

function usedIn(side, field, areas) {
  return areas.some((a) => state.layout[a].some((p) => p[side].some((f) => fkey(f) === fkey(field))));
}

function resetFilter(pair, side) {
  pair.filter[side] = { values: [], type: 'string' };
}

function selectionFor(pair, side, field, area) {
  return area === 'filters' ? pair.filter[side] : (pair.selections?.[side]?.[fkey(field)] || { values: [], type: 'string' });
}

function setSelection(pair, side, field, area, selection) {
  if (area === 'filters') pair.filter[side] = selection;
  else {
    pair.selections ||= { A: {}, B: {} };
    pair.selections[side] ||= {};
    pair.selections[side][fkey(field)] = selection;
  }
}

function editPairFields(pair, area, edit) {
  const before = SIDES.map((s) => pair[s].map(fkey));
  const names = SIDES.flatMap((s) => pair[s].map((f) => f.name));
  edit();
  if (JSON.stringify(before) === JSON.stringify(SIDES.map((s) => pair[s].map(fkey)))) return;
  if (!pair.label || names.includes(pair.label)) pair.label = (pair.A[0] || pair.B[0])?.name || '';
  SIDES.forEach((s, i) => {
    if (before[i][0] !== (pair[s][0] && fkey(pair[s][0]))) resetFilter(pair, s);
    if (pair.selections?.[s]) {
      const keep = new Set(pair[s].map(fkey));
      Object.keys(pair.selections[s]).forEach((key) => { if (!keep.has(key)) delete pair.selections[s][key]; });
    }
  });
  if (area !== 'rows' && area !== 'cols') return;
  const hadMap = Object.keys(pair.valueMap).length;
  pair.valueMap = {};
  let removed = 0;
  for (const key of ['pivotFilters', 'pivotSort']) {
    state.layout[key] = (state.layout[key] || []).filter((r) => {
      const stale = r.area === area && r.pairId === pair.id &&
        (!r.fieldKey || !pair[r.side]?.some((f) => fkey(f) === r.fieldKey));
      if (stale) removed++;
      return !stale;
    });
  }
  if (hadMap || removed) toast('Field changed: cleared its old value map and affected pivot filters/sorts.');
}

function replacePairField(side, field, area, pair, index = 0) {
  const old = pair[side][index];
  if (old && fkey(old) === fkey(field)) return true;
  const multi = area === 'rows' || area === 'cols';
  if (multi && usedIn(side, field, ['rows', 'cols'])) {
    toast(`${fdisp(field)} is already used in Rows/Columns.`, true);
    return false;
  }
  editPairFields(pair, area, () => {
    if (multi) pair[side].splice(index, 1, field);
    else pair[side] = [field];
    pair.auto[side] = false;
    const to = other(side);
    if (multi && pair[side].length === 1 && pair.auto[to]) {
      const hit = suggest(side, field);
      const usedElsewhere = hit && ['rows', 'cols'].some((a) =>
        state.layout[a].some((p) => p !== pair && p[to].some((f) => fkey(f) === fkey(hit))));
      pair[to] = hit && !usedElsewhere ? [hit] : [];
      pair.auto[to] = !!pair[to].length;
      if (!pair[to].length) toast(`Pick the new counterpart in ${label(to)}. The previous automatic match was removed.`);
    }
  });
  return true;
}

function findSideEntry(area, side, field) {
  return state.layout[area].find((p) => p[side].some((f) => fkey(f) === fkey(field)));
}

// Where a field goes in an area: its existing entry for this model, a half-filled pair waiting for this
// model's counterpart, or a new pair. A field never appears twice for the same model in one area.
function placeField(area, side, field, autoCounterpart) {
  const existing = findSideEntry(area, side, field);
  if (existing) return { pair: existing, existed: true };
  const to = other(side);
  const half = state.layout[area].find((p) => {
    if (p[side].length || !p[to].length) return false;
    const hit = suggest(to, p[to][0]);
    return hit && fkey(hit) === fkey(field);
  });
  if (half) {
    editPairFields(half, area, () => { half[side] = [field]; });
    half.auto[side] = true;
    return { pair: half, attached: true };
  }
  const pair = newPair();
  pair[side] = [field];
  pair.label = field.name;
  if (autoCounterpart) {
    const hit = suggest(side, field);
    const taken = hit && usedIn(to, hit, area === 'rows' || area === 'cols' ? ['rows', 'cols'] : [area]);
    if (hit && !taken) { pair[to] = [hit]; pair.auto[to] = true; }
  }
  state.layout[area].push(pair);
  return { pair, created: true };
}

function addField(side, field, area, targetPair) {
  if (field.kind === 'measure' && area !== 'values') return toast('Measures can only be added to Values.', true);
  if (field.kind === 'column' && area === 'values') return toast('Only measures can be added to Values.', true);
  const multi = area === 'rows' || area === 'cols';
  if (targetPair?.[side].some((f) => fkey(f) === fkey(field))) return;
  if (multi && usedIn(side, field, ['rows', 'cols'])) return toast(`${fdisp(field)} is already used in Rows/Columns.`, true);
  if (!multi && findSideEntry(area, side, field) && findSideEntry(area, side, field) !== targetPair)
    return toast(`${fdisp(field)} is already in ${area} for ${label(side)}. Edit the existing entry instead of adding a duplicate.`, true);
  let pair = targetPair;
  if (pair) {
    if (multi && pair[side].length) editPairFields(pair, area, () => pair[side].push(field));
    else if (!replacePairField(side, field, area, pair)) return;
    pair.auto[side] = false;
  } else {
    if (area === 'filters') filterSearch = '';
    pair = placeField(area, side, field, true).pair;
    if (!pair[other(side)].length && state.sides[other(side)].index) toast(`No automatic match for ${fdisp(field)} in ${label(other(side))} — pick its counterpart on the card.`);
  }
  if (targetPair) learnFromPair(pair);
  afterLayoutChange();
}

function afterLayoutChange() {
  if (state.running || (state.result && grainKey(state.layout) !== grainKey(state.result.layout))) {
    discardResult();
    toast('Fields changed. Generate pivots to display the new grain; saved exports are retained.');
  }
  const before = (state.layout.pivotFilters || []).length + (state.layout.pivotSort || []).length;
  for (const key of ['pivotFilters', 'pivotSort']) {
    state.layout[key] = (state.layout[key] || []).filter((r) => {
      const pair = state.layout[r.area]?.find((p) => p.id === r.pairId);
      return pair && (r.side === 'both' ? SIDES : [r.side]).every((s) => pair[s]?.some((f) => !r.fieldKey || fkey(f) === r.fieldKey)) &&
        (!r.value || state.layout.values.some((p) => p.id === r.value.measureId)) &&
        (!r.measureId || state.layout.values.some((p) => p.id === r.measureId));
    });
  }
  if (before > state.layout.pivotFilters.length + state.layout.pivotSort.length) toast('Removed pivot filters/sorts referencing removed fields or measures.');
  renderAreas();
  persist();
}

/* ---------- areas & pair cards ---------- */

function readDrop(e) {
  try { return JSON.parse(e.dataTransfer.getData('application/json')); } catch { return null; }
}

function renderAreas() {
  $('#areas').replaceChildren(...AREAS.map(areaBox));
}

let filterSearch = '';

function addFilterDialog() {
  const side = h('select', { 'aria-label': 'Filter source model' }, SIDES.map((s) => h('option', { value: s, selected: s === activeTab }, label(s))));
  let dlg;
  dlg = openDialog('Add filter', [
    h('p', { class: 'muted' }, 'Choose the source model, then select a column. Repeat to add independent filters; all conditions are applied together.'),
    side,
  ], [
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: () => { const s = side.value; dlg.close(); pickFieldDialog(s, 'column', null, false); } }, 'Choose column'),
  ]);
}

function areaBox(a) {
  const pairs = state.layout[a.id];
  const el = h('div', { class: `area area-${a.id}`, dataset: { area: a.id } },
    h('div', { class: 'ttl' }, a.title, h('span', { class: 'ttl-tools' },
      pairs.length ? h('span', { class: 'muted' }, `${pairs.length} item(s)`) : null,
      pairs.length ? h('button', { class: 'link', 'aria-label': `Clear all ${a.title}`, title: `Remove every item from ${a.title}`,
        onclick: () => clearArea(a) }, 'Clear') : null)),
    a.id === 'filters' ? h('div', { class: 'filter-toolbar' },
      h('input', { type: 'search', placeholder: 'Find an added filter…', value: filterSearch, 'aria-label': 'Find an added filter', oninput: (e) => { filterSearch = e.target.value; renderFilterCards(); } }),
      h('button', { onclick: addFilterDialog }, 'Add filter')) : null);
  if (a.id === 'filters') {
    el.append(h('div', { class: 'muted' }, 'Filters combine with AND; selected members within a filter combine with OR. No selection includes all members.'));
    el.append(h('div', { class: 'filter-list', id: 'filterCards' }));
    fillFilterCards($('#filterCards', el));
  } else el.append(pairs.length ? fillAreaCards(a, pairs) : h('div', { class: 'empty' }, a.hint));
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    el.classList.remove('over');
    const d = readDrop(e);
    if (d) { if (d.move) moveField(d.move, a.id); else addField(d.side, d.field, a.id); }
  });
  return el;
}

function renderFilterCards() {
  fillFilterCards($('#filterCards'));
}

const openEditors = new Set();

// Removes one model's field from a pair without touching the other model. An emptied pair is dropped.
function dropSideField(area, pair, side, field) {
  editPairFields(pair, area, () => { pair[side] = pair[side].filter((f) => fkey(f) !== fkey(field)); });
  pair.auto[side] = false;
  if (area === 'filters' && !pair[side].length) resetFilter(pair, side);
  if (pair.selections?.[side]) delete pair.selections[side][fkey(field)];
  if (!pair.A.length && !pair.B.length) state.layout[area] = state.layout[area].filter((p) => p !== pair);
}

function removeSideField(area, pair, side, field) {
  dropSideField(area, pair, side, field);
  afterLayoutChange();
}

function clearArea(a, side) {
  const pairs = state.layout[a.id];
  if (!pairs.length) return;
  if (!side) state.layout[a.id] = [];
  else [...pairs].forEach((p) => [...p[side]].forEach((f) => dropSideField(a.id, p, side, f)));
  afterLayoutChange();
}

function removeSideButton(area, pair, side, field) {
  return h('button', { class: 'row-remove', 'aria-label': `Remove ${field.name} from ${label(side)} ${area}`,
    title: `Remove ${field.name} from ${label(side)} only`, onclick: () => removeSideField(area, pair, side, field) }, '✕');
}

// Move one model's field to another area (e.g. Filters -> Rows); the other model is not touched.
function moveField(src, targetArea) {
  const backup = structuredClone(state.layout);
  const fail = (message) => { state.layout = backup; toast(message, true); return false; };
  const from = state.layout[src.area]?.find((p) => p.id === src.pairId);
  const field = from?.[src.side].find((f) => fkey(f) === src.fieldKey);
  const side = src.side;
  if (!field || src.area === targetArea) return false;
  if (field.kind === 'measure' && targetArea !== 'values') return fail('Measures can only be moved to Values.');
  if (field.kind === 'column' && targetArea === 'values') return fail('Only measures can be moved to Values.');
  const carried = structuredClone(selectionFor(from, side, field, src.area));
  dropSideField(src.area, from, side, field);
  const multi = targetArea === 'rows' || targetArea === 'cols';
  if (multi && usedIn(side, field, ['rows', 'cols'])) return fail(`${fdisp(field)} is already used in Rows/Columns.`);
  const to = other(side);
  const placed = placeField(targetArea, side, field, false);
  const pair = placed.pair;
  if (carried.values.length) setSelection(pair, side, field, targetArea, carried);
  afterLayoutChange();
  if (placed.existed) toast(`${field.name} is already in ${targetArea} for ${label(side)}; its entry was updated instead of adding a duplicate.`);
  else if (!pair[to].length && state.sides[to].index) toast(`Moved ${field.name} in ${label(side)} only. Move or pick its counterpart in ${label(to)} to compare.`);
  return true;
}

const dragRow = (area, pair, side, field) => ({ draggable: true,
  ondragstart: (e) => {
    e.dataTransfer.setData('application/json', JSON.stringify({ side, field, move: { area, pairId: pair.id, side, fieldKey: fkey(field) } }));
    e.dataTransfer.effectAllowed = 'copyMove';
  } });

// Moves one model's field into the empty side of another pair (this is how two half-filled items become one comparable pair).
function attachField(src, targetPair, targetArea) {
  const backup = structuredClone(state.layout);
  const fail = (message) => { state.layout = backup; toast(message, true); return false; };
  const from = state.layout[src.area]?.find((p) => p.id === src.pairId);
  const field = from?.[src.side].find((f) => fkey(f) === src.fieldKey);
  const side = src.side;
  if (!field || !targetPair || from === targetPair) return false;
  if (field.kind === 'measure' && targetArea !== 'values') return fail('Measures can only be paired with a measure.');
  if (field.kind === 'column' && targetArea === 'values') return fail('Only measures can be paired in Values.');
  if (targetPair[side].length) return fail(`${label(side)} already has ${fdisp(targetPair[side][0])} there. Remove it first, or drop onto an item that has no ${label(side)} field.`);
  if (state.layout[targetArea].every((p) => p.id !== targetPair.id)) return false;
  const carried = structuredClone(selectionFor(from, side, field, src.area));
  dropSideField(src.area, from, side, field);
  if ((targetArea === 'rows' || targetArea === 'cols') && usedIn(side, field, ['rows', 'cols'])) return fail(`${fdisp(field)} is already used in Rows/Columns.`);
  if (findSideEntry(targetArea, side, field)) return fail(`${fdisp(field)} is already in ${targetArea} for ${label(side)}.`);
  editPairFields(targetPair, targetArea, () => { targetPair[side] = [field]; });
  targetPair.auto[side] = false;
  if (carried.values.length) setSelection(targetPair, side, field, targetArea, carried);
  learnFromPair(targetPair);
  afterLayoutChange();
  toast(`Paired ${field.name} (${label(side)}) with ${pairName(targetPair)}.`);
  return true;
}

// Dropping a pane row on another item pairs them when that item has no field for the dragged model; otherwise the area handles the drop.
function rowDrop(area, pair) {
  return {
    ondragover: (e) => e.currentTarget.classList.add('drop-target'),
    ondragleave: (e) => e.currentTarget.classList.remove('drop-target'),
    ondrop: (e) => {
      e.currentTarget.classList.remove('drop-target');
      const d = readDrop(e);
      if (!d || pair[d.side]?.length) return;
      e.preventDefault();
      e.stopPropagation();
      if (d.move) attachField(d.move, pair, area);
      else addField(d.side, d.field, area, pair);
    },
  };
}

// Half-filled items (a field for only one model) in Rows/Columns/Values, matched A-only with B-only by name similarity, then by order.
function orphanPlan(layout = state.layout) {
  const plan = [];
  for (const area of ['rows', 'cols', 'values']) {
    const aOnly = layout[area].filter((p) => p.A.length && !p.B.length);
    const bOnly = layout[area].filter((p) => p.B.length && !p.A.length);
    const options = [];
    aOnly.forEach((a, i) => bOnly.forEach((b, j) => options.push({ a, b, i, j,
      score: Aliases.sameGroup(state.aliases, a.A[0].name, b.B[0].name) ? 10 : similarity(a.A[0].name, b.B[0].name) })));
    options.sort((x, y) => y.score - x.score || x.i - y.i || x.j - y.j);
    const usedA = new Set(), usedB = new Set();
    for (const o of options) {
      if (usedA.has(o.a) || usedB.has(o.b)) continue;
      usedA.add(o.a); usedB.add(o.b);
      plan.push({ area, a: o.a, b: o.b });
    }
  }
  return plan;
}

function applyOrphanPlan(plan = orphanPlan()) {
  let merged = 0;
  for (const { area, a, b } of plan) {
    if (!state.layout[area].includes(a) || !state.layout[area].includes(b) || a.B.length || b.A.length) continue;
    const bSelections = b.selections?.B || {};
    editPairFields(a, area, () => { a.B = [...b.B]; });
    a.auto.B = false;
    if (area !== 'values') {
      a.selections ||= { A: {}, B: {} };
      a.selections.B = { ...bSelections };
    }
    state.layout[area] = state.layout[area].filter((p) => p !== b);
    learnFromPair(a);
    merged++;
  }
  if (merged) afterLayoutChange();
  return merged;
}
const editorDetails = (key, summary, children) => h('details', { class: 'filter-mapping-details', open: openEditors.has(key),
  ontoggle: (e) => { if (e.target.open) openEditors.add(key); else openEditors.delete(key); } },
h('summary', {}, summary), children);

// Pane header: the model name plus a per-model Clear that leaves the other model untouched.
const paneHeader = (a, side) => h('h3', {}, h('span', {}, label(side)),
  state.layout[a.id].some((p) => p[side].length)
    ? h('button', { class: 'pane-clear', 'aria-label': `Clear ${a.title} in ${label(side)}`,
      title: `Remove every ${a.title.toLowerCase()} field from ${label(side)} only`, onclick: () => clearArea(a, side) }, 'Clear')
    : null);

// Rows/Columns/Values use the same two model panes as Filters; the pair cards remain below for editing.
function fillAreaCards(a, pairs) {
  const paneRow = (name, title, text, tip, onclick, aria, pair, side, field) => h('div', { class: 'model-filter-row', ...(field ? dragRow(a.id, pair, side, field) : {}), ...rowDrop(a.id, pair) },
    h('span', { title }, name),
    h('button', { 'aria-label': aria, title: tip, onclick }, text, ' ▾'),
    field ? removeSideButton(a.id, pair, side, field) : h('span', { class: 'row-remove-spacer' }));
  const rowsFor = (side, p) => {
    const fields = p[side];
    const name = pairName(p);
    if (!fields.length) return [];
    if (a.id === 'values') {
      const f = fields[0];
      return [paneRow(name, name, `[${f.name}]`, fdisp(f),
        () => pickFieldDialog(side, 'measure', p, false), `Measure ${name} in ${label(side)}`, p, side, f)];
    }
    return fields.map((f) => {
      const selection = selectionFor(p, side, f, a.id), values = selection.values;
      const text = !values.length ? 'All' : selection.mode === 'exclude' ? `Exclude ${values.length}` : values.length === 1 ? valueLabel(values[0]) : `(Multiple items: ${values.length})`;
      return paneRow(f.name, fdisp(f), text, values.length ? BulkFilter.describe(selection) : 'All values',
        () => openValuesDialog(p, side, f, a.id), `Select values of ${f.name} in ${label(side)}`, p, side, f);
    });
  };
  const panes = h('div', { class: 'model-filter-panes' }, SIDES.map((side) => {
    const rows = pairs.flatMap((p) => rowsFor(side, p));
    return h('section', { class: `model-filter-pane ${side}` }, paneHeader(a, side), ...rows,
      rows.length ? null : h('p', { class: 'muted' }, `No ${a.title.toLowerCase()} for this model. Drag a field here or use the edit section below.`));
  }));
  return h('div', { class: 'area-cards' }, panes, editorDetails(a.id,
    `Edit ${a.title.toLowerCase()} pairs, fields, value filters and mappings`,
    h('div', { class: 'filter-pair-list' }, ...pairs.map((p) => pairCard(a.id, p)))));
}

function fillFilterCards(container) {
  const q = filterSearch.trim().toLowerCase();
  const pairs = state.layout.filters.filter((p) => `${p.label} ${[...p.A, ...p.B].map(fdisp).join(' ')}`.toLowerCase().includes(q));
  const panes = h('div', { class: 'model-filter-panes' }, SIDES.map((side) => h('section', { class: `model-filter-pane ${side}` },
    paneHeader({ id: 'filters', title: 'Filters' }, side),
    ...pairs.filter((p) => p[side].length).map((p) => {
      const values = p.filter[side].values;
      const text = !values.length ? 'All' : p.filter[side].mode === 'exclude' ? `Exclude ${values.length}` : values.length === 1 ? valueLabel(values[0]) : `(Multiple items: ${values.length})`;
      return h('div', { class: 'model-filter-row', ...dragRow('filters', p, side, p[side][0]), ...rowDrop('filters', p) },
        h('span', { title: fdisp(p[side][0]) }, p[side][0].name),
        h('button', { 'aria-label': `Filter ${p[side][0].name} in ${label(side)}`,
          title: values.length ? BulkFilter.describe(p.filter[side]) : 'All values', onclick: () =>
          openValuesDialog(p, side, p[side][0], 'filters', () => { if (state.result) run({ tab: view.tab }); }) }, text, ' ▾'),
        removeSideButton('filters', p, side, p[side][0]));
    }),
    pairs.some((p) => p[side].length) ? null : h('p', { class: 'muted' }, 'No filters for this model. Use Add filter.'))));
  container.replaceChildren(panes, editorDetails('filters', 'Edit filter pairs, mappings and source selections',
    h('div', { class: 'filter-pair-list' }, ...(pairs.length ? pairs.map((p) => pairCard('filters', p)) : [
      h('div', { class: 'empty' }, q ? 'No added filters match your search.' : 'Add a filter or drag a column here.'),
    ]))));
}

function pairCard(area, pair) {
  const multi = area === 'rows' || area === 'cols';
  const sideRow = (side) => {
    const fields = pair[side];
    return h('div', { class: `side ${side}` },
      h('span', { class: `tag ${side}`, title: label(side) }, label(side)),
      fields.length
        ? fields.map((f, i) => h('span', { class: 'fchip', title: fdisp(f) }, fdisp(f),
            multi ? h('button', { class: 'member-select', onclick: () => openValuesDialog(pair, side, f, area) },
              selectionFor(pair, side, f, area).values.length ? `${selectionFor(pair, side, f, area).mode === 'exclude' ? 'Exclude' : 'Include'} ${selectionFor(pair, side, f, area).values.length}` : 'All values') : null,
            multi ? h('button', { class: 'link', title: `Change ${f.name}`,
              'aria-label': `Change ${f.name} in ${label(side)}`,
              onclick: () => pickFieldDialog(side, 'column', pair, false, i) }, 'change') : null,
            h('button', { class: 'x', title: `Remove ${f.name}`, onclick: () => {
              editPairFields(pair, area, () => pair[side].splice(i, 1));
              pair.auto[side] = false;
              if (area === 'filters') resetFilter(pair, side);
              if (pair.selections?.[side]) delete pair.selections[side][fkey(f)];
              afterLayoutChange();
            } }, '×')))
        : h('span', { class: 'none' }, 'not set'),
      pair.auto[side] && fields.length ? h('span', { class: 'autotag', title: 'Matched automatically by name' }, 'auto') : null,
      h('button', { class: 'link', onclick: () => pickFieldDialog(side, area === 'values' ? 'measure' : 'column', pair, multi) }, fields.length ? (multi ? '＋ add' : 'change') : 'pick…'));
  };

  const tools = [];
  if (multi) tools.push(h('button', { 'aria-label': `Value filter for ${pairName(pair)}`,
    onclick: () => openPivotMenu({ view: 'cmp', area, pairId: pair.id, side: 'both', canonical: true }, { builder: true }) }, 'Value filter'));
  if (area === 'filters') {
    for (const side of SIDES) {
      if (!pair[side].length) continue;
      const n = pair.filter[side].values.length;
      tools.push(h('button', { onclick: () => openValuesDialog(pair, side) }, `${label(side)}: ${n ? `${pair.filter[side].mode === 'exclude' ? 'exclude' : 'include'} ${n}` : 'all values'}`));
      if (n) tools.push(h('span', { class: 'selection-summary', title: pair.filter[side].values.map(valueLabel).join('; ') },
        pair.filter[side].values.slice(0, 3).map(valueLabel).join(', ') + (n > 3 ? ` +${n - 3} more` : '')));
    }
    if (pair.A.length && pair.B.length) {
      tools.push(h('button', { title: `Copy the selection to ${label('B')}, matching values by name / value map`, onclick: () => mirrorSelection(pair, 'A', 'B') }, `${label('A')} → ${label('B')}`));
      tools.push(h('button', { title: `Copy the selection to ${label('A')}, matching values by name / value map`, onclick: () => mirrorSelection(pair, 'B', 'A') }, `${label('B')} → ${label('A')}`));
    }
  }
  if (area !== 'values') {
    const n = Object.keys(pair.valueMap).length;
    tools.push(h('button', { onclick: () => openMapDialog(pair) }, `Value map${n ? ` (${n})` : ''}`));
  }

  const el = h('div', { class: 'pair' },
    h('div', { class: 'head' },
      h('input', { value: pair.label, placeholder: 'Label', oninput: (e) => { pair.label = e.target.value; persist(); } }),
      h('button', { class: 'link', title: 'Remove', onclick: () => { state.layout[area] = state.layout[area].filter((p) => p !== pair); afterLayoutChange(); } }, '✕')),
    sideRow('A'), sideRow('B'),
    tools.length ? h('div', { class: 'tools' }, tools) : null);

  el.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); el.classList.add('over'); });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('over');
    const d = readDrop(e);
    if (d?.move) {
      if (d.move.pairId !== pair.id && !pair[d.move.side].length) attachField(d.move, pair, area);
      else moveField(d.move, area);
      return;
    }
    if (d) {
      const newFilter = area === 'filters' && pair[d.side].length && fkey(pair[d.side][0]) !== fkey(d.field);
      addField(d.side, d.field, area, newFilter ? undefined : pair);
    }
  });
  return el;
}

/* ---------- dialogs ---------- */

function pickFieldDialog(side, kind, pair, multi, replaceIndex) {
  const idx = state.sides[side].index;
  if (!idx) return toast(`Load ${label(side)} fields first.`, true);
  const ref = pair && pair[other(side)][0];
  const refName = ref ? ref.name : pair ? pair.label : '';
  const search = h('input', { type: 'search', placeholder: 'Search…', style: 'width:100%' });
  const list = h('div', { class: 'plist vlist' });
  let dlg;
  const render = () => {
    const q = search.value.trim().toLowerCase();
    let items = idx[kind].filter((f) => !q || `${f.name} ${f.table}`.toLowerCase().includes(q));
    if (!q && refName) items = items.map((f) => ({ f, s: similarity(f.name, refName) })).sort((x, y) => y.s - x.s).map((x) => x.f);
    list.replaceChildren(...items.slice(0, 200).map((f) => h('div', { class: 'item', onclick: () => {
      if (!pair) {
        dlg.close();
        addField(side, f, 'filters');
        return;
      }
      const area = AREAS.find((a) => state.layout[a.id].includes(pair)).id;
      if (multi) {
        if (usedIn(side, f, ['rows', 'cols'])) return toast(`${fdisp(f)} is already used.`, true);
        editPairFields(pair, area, () => pair[side].push(f));
        pair.auto[side] = false;
      } else if (!replacePairField(side, f, area, pair, replaceIndex ?? 0)) return;
      dlg.close();
      learnFromPair(pair);
      afterLayoutChange();
    } }, h('span', {}, f.name), h('small', {}, f.kind === 'measure' ? 'measure' : f.table))));
    if (!items.length) list.append(h('div', { class: 'muted', style: 'padding:8px' }, 'No matches.'));
  };
  search.addEventListener('input', render);
  dlg = openDialog(`Pick a ${kind} from ${label(side)}`, [search, list, h('div', { class: 'muted' }, refName ? `Sorted by similarity to “${refName}”.` : '')], [h('button', { onclick: () => dlg.close() }, 'Cancel')]);
  render();
  search.focus();
}

function openValuesDialog(pair, side, f = pair[side][0], area = 'filters', onApply) {
  if (!f) return toast(`Pick a field for ${label(side)} first.`, true);
  const selection = selectionFor(pair, side, f, area);
  const selected = new Map(selection.values.map((v) => [JSON.stringify(v), v]));
  const mode = h('select', { 'aria-label': 'Bulk filter mode' },
    h('option', { value: 'include', selected: selection.mode !== 'exclude' }, 'Include these values'),
    h('option', { value: 'exclude', selected: selection.mode === 'exclude' }, 'Exclude these values'));
  const bulk = h('textarea', { rows: 4, 'aria-label': 'Bulk filter values',
    placeholder: 'Paste IDs separated by commas, spaces or new lines. Quote values containing spaces.' });
  let type = selection.type || 'string';
  let typeKnown = false;
  let shown = [];
  const search = h('input', { type: 'search', placeholder: 'Search values…', style: 'width:100%' });
  const info = h('div', { class: 'muted' });
  const list = h('div', { class: 'vlist' });
  const numeric = area === 'rows' || area === 'cols';
  const target = { view: side, side, area, pairId: pair.id, fieldKey: fkey(f), canonical: false };
  const previous = numeric && (state.layout.pivotFilters || []).find((r) => samePivotTarget(r, target));
  const originalLayout = numeric && JSON.stringify(state.layout);
  const valueOp = h('select', { 'aria-label': 'Member value filter operator' },
    [['', 'No value filter'], ...Object.entries(Pivot.valueOps)].map(([key, text]) =>
      h('option', { value: key, selected: key === (previous?.value?.op || '') }, text)));
  const measure = h('select', { 'aria-label': 'Member value filter measure' },
    state.layout.values.map((p) => h('option', { value: p.id,
      selected: p.id === (previous?.value?.measureId || state.layout.values[0]?.id) },
    p[side][0]?.name || pairName(p))));
  const first = h('input', { type: 'number', step: 'any', value: previous?.value?.first ?? '',
    placeholder: 'Number / N', 'aria-label': 'Member value filter number' });
  const second = h('input', { type: 'number', step: 'any', value: previous?.value?.second ?? '',
    placeholder: 'Upper bound', 'aria-label': 'Member value filter upper bound' });
  const error = h('div', { class: 'mapping-error', role: 'alert' });
  const updateValueInputs = () => {
    measure.hidden = first.hidden = !valueOp.value;
    second.hidden = !['between', 'notBetween'].includes(valueOp.value);
  };
  valueOp.addEventListener('change', updateValueInputs);
  updateValueInputs();
  let dlg;

  const renderList = () => {
    const all = new Map(selected);
    for (const v of shown) if (!all.has(JSON.stringify(v))) all.set(JSON.stringify(v), v);
    const entries = [...all.entries()].sort((a, b) => (selected.has(b[0]) ? 1 : 0) - (selected.has(a[0]) ? 1 : 0));
    list.replaceChildren(...entries.slice(0, 500).map(([k, v]) => h('label', {}, h('input', { type: 'checkbox', checked: selected.has(k), onchange: (e) => { e.target.checked ? selected.set(k, v) : selected.delete(k); count.textContent = `${selected.size} selected`; } }), valueLabel(v))));
    if (entries.length > 500) list.append(h('p', { class: 'muted' }, 'Showing the first 500 values; all pasted values will be applied.'));
  };
  const count = h('span', { class: 'muted' }, `${selected.size} selected`);
  let timer, request = 0;
  const load = async () => {
    const id = ++request;
    info.textContent = 'Loading values…';
    try {
      const r = await api('/api/values', { conn: connOf(side), table: f.table, column: f.name, search: search.value.trim(), limit: 500 });
      if (id !== request || !dlg.open) return;
      type = r.type;
      typeKnown = true;
      shown = r.values;
      info.textContent = `${r.values.length} value(s) shown${r.truncated ? ' — more exist, refine the search' : ''}. Selections are retained when searching. Leave nothing selected to include all values.`;
      renderList();
    } catch (e) {
      if (id === request && dlg.open) info.textContent = e.message;
    }
  };
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 300); });

  const apply = async () => {
    try {
      if (state.running) throw new Error('A query is running. Wait before applying this filter.');
      if (bulk.value.trim()) {
        if (!typeKnown) throw new Error('Wait for the source member type to load before applying pasted values. If loading failed, reconnect and reopen the filter.');
        const values = BulkFilter.parse(bulk.value, type);
        selected.clear();
        values.forEach((v) => selected.set(JSON.stringify(v), v));
        bulk.value = '';
        renderList(); count.textContent = `${selected.size} selected`;
      }
      if (!numeric) {
        setSelection(pair, side, f, area, { values: [...selected.values()], type, mode: mode.value });
        dlg.close(); afterLayoutChange(); if (onApply) onApply();
        return;
      }
      if (state.running) throw new Error('A query is running. Wait before applying this filter.');
      if (JSON.stringify(state.layout) !== originalLayout) throw new Error('The builder changed. Reopen this filter for the current field.');
      const candidate = structuredClone(state.layout);
      const candidatePair = candidate[area].find((p) => p.id === pair.id);
      setSelection(candidatePair, side, f, area, { values: [...selected.values()], type, mode: mode.value });
      candidate.pivotFilters = (candidate.pivotFilters || []).filter((r) => !samePivotTarget(r, target));
      const rule = { ...previous, ...target, value: null };
      if (valueOp.value) {
        if (!first.value.trim() || (['between', 'notBetween'].includes(valueOp.value) && !second.value.trim()))
          throw new Error('Enter the required numeric value.');
        rule.value = { op: valueOp.value, measureId: measure.value, first: Number(first.value),
          ...(['between', 'notBetween'].includes(valueOp.value) ? { second: Number(second.value) } : {}) };
      }
      if (rule.value || rule.members != null || rule.excluded?.length || rule.label) candidate.pivotFilters.push(rule);
      validatePivotSettings(candidate);
      const errors = valueOp.value ? preflight(candidate) : [];
      if (errors.length) throw new Error(errors.join(' '));
      if (state.result) {
        if (!await run({ layout: candidate, tab: view.tab })) {
          error.textContent = $('#runMsg').textContent || 'Filter query failed. Previous selections and results were kept.';
          return;
        }
      } else {
        state.layout = candidate;
        afterLayoutChange();
        toast('Selections and value filter saved. Generate pivots to apply them.');
      }
      dlg.close();
    } catch (e) { error.textContent = e.message; }
  };
  dlg = openDialog(`${label(side)} · ${fdisp(f)}`, [
    ...(numeric ? [
      h('div', { class: 'pivot-form-row' }, 'Value filter', valueOp, measure, first, second),
      h('p', { class: 'muted' }, `Top/Bottom N ranks this field by the selected measure in ${label(side)} only, within the selected members and other source filters. Includes ties. Applied conditions are exported to Excel.`),
    ] : []),
    h('div', { class: 'bulk-filter' }, h('strong', {}, 'Bulk selection'), mode, bulk,
      h('p', { class: 'muted' }, 'Pasted values replace the checkbox list on Apply. Use "(blank)" for null. No selected values means All.')),
    search, info, list, count, error,
  ], [
    h('button', { onclick: () => { shown.forEach((v) => selected.set(JSON.stringify(v), v)); renderList(); count.textContent = `${selected.size} selected`; } }, 'Select all shown'),
    h('button', { onclick: () => { selected.clear(); bulk.value = ''; renderList(); count.textContent = '0 selected'; } }, 'Clear'),
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: apply }, 'Apply'),
  ]);
  dlg.addEventListener('close', () => { clearTimeout(timer); request++; }, { once: true });
  load();
  search.focus();
}

function lookupMap(pair) {
  return Compare.normMap(pair.valueMap);
}

async function mirrorSelection(pair, from, to) {
  const src = pair.filter[from].values;
  if (!src.length) return toast(`Select values for ${label(from)} first.`, true);
  const f = pair[to][0];
  try {
    const r = await api('/api/values', { conn: connOf(to), table: f.table, column: f.name, limit: 5000 });
    if (r.truncated) throw new Error('The target member list is incomplete. Select target values manually; the previous selection was kept.');
    const vm = lookupMap(pair);
    // Map-key direction is always B -> A.
    const canonical = (side, v) => Compare.canonicalValue(side, v, vm);
    const bucket = new Map();
    for (const v of r.values) {
      const k = canonical(to, v);
      if (!bucket.has(k)) bucket.set(k, []);
      bucket.get(k).push(v);
    }
    const out = new Map();
    const miss = [];
    for (const v of src) {
      const hit = bucket.get(canonical(from, v));
      hit ? hit.forEach((v) => out.set(JSON.stringify(v), v)) : miss.push(valueLabel(v));
    }
    if (miss.length) throw new Error(`Not found in ${label(to)}: ${miss.slice(0, 4).join(', ')}${miss.length > 4 ? '…' : ''}. Fix the B => A value map or select values manually. The previous selection was kept.`);
    pair.filter[to] = { values: [...out.values()], type: r.type, ...(pair.filter[from].mode ? { mode: pair.filter[from].mode } : {}) };
    afterLayoutChange();
    toast(`Matched ${src.length - miss.length} of ${src.length} value(s) in ${label(to)}.${miss.length ? ` Not found: ${miss.slice(0, 4).join(', ')}${miss.length > 4 ? '…' : ''}. Use “Value map” to link them.` : ''}`, miss.length > 0);
  } catch (e) {
    toast(e.message, true);
  }
}

function openMapDialog(pair) {
  const ta = h('textarea', { rows: 10, style: 'width:100%;font-family:Consolas,monospace', spellcheck: false,
    placeholder: `${label('B')} value => ${label('A')} value\nUK & Ireland | SME&C - SMB => UK & Ireland - SMB` });
  ta.value = Object.entries(pair.valueMap).map(([k, v]) => `${k} => ${v}`).join('\n');
  const error = h('div', { class: 'mapping-error', role: 'alert' });
  let dlg;
  dlg = openDialog(`Value map · ${pair.label || 'item'}`, [
    h('div', { class: 'muted' }, `One mapping per line, written as “${label('B')} value => ${label('A')} value”. Use it when the same member is spelled differently in the two models. When ${label('B')} uses several fields on a row, join its values with “ | ” in the order shown on the card. Matching ignores case and extra spaces.`),
    ta, error,
  ], [
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: () => {
      try {
        pair.valueMap = Compare.parseValueMap(ta.value);
        dlg.close();
        afterLayoutChange();
        toast('Value map saved. Use the copy-selection buttons for filters, then rerun the comparison.');
      } catch (e) {
        error.textContent = e.message;
      }
    } }, 'Save'),
  ]);
  ta.focus();
}
