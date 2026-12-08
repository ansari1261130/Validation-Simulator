'use strict';
/* Bootstrap, demo, layout save/load */

function renderAll() {
  $('#okPct').value = state.opts.okPct;
  $('#failPct').value = state.opts.failPct;
  $('#maxRows').value = state.opts.maxRows;
  renderConnections();
  renderFieldPanel();
  renderAreas();
  renderExportSession();
  renderSections();
}

function findField(side, kind, table, name) {
  const idx = state.sides[side].index;
  const f = idx && idx[kind].find((x) => x.name === name && (!table || x.table === table));
  if (!f) throw new Error(`Field ${table ? `${table}[${name}]` : `[${name}]`} not found in ${label(side)}.`);
  return f;
}

async function loadDemo() {
  if (!sectionReady()) return;
  if (state.sides.A.server !== 'demo:ours' || state.sides.B.server !== 'demo:gpshub') resetExportSession();
  else discardResult();
  Object.assign(state.sides.A, { label: 'Model A (demo)', server: 'demo:ours', catalog: '', token: '', schema: null, index: null, bim: null, connected: false });
  Object.assign(state.sides.B, { label: 'GPSHUBAS (demo)', server: 'demo:gpshub', catalog: '', token: '', schema: null, index: null, bim: null, connected: false });
  state.sourceId = null;
  state.layout = emptyLayout();
  renderAll();
  await Promise.all(SIDES.map(connectSide));
  try {
    const A = (t, n) => findField('A', 'column', t, n);
    const B = (t, n) => findField('B', 'column', t, n);
    const P = (lbl, a, b, extra) => Object.assign(newPair(), { label: lbl, A: a, B: b }, extra || {});
    const sel = (a, b) => ({ filter: { A: { values: a, type: 'string' }, B: { values: b, type: 'string' } } });

    const valueMap = {};
    const geos = ['UK & Ireland', 'France', 'Germany'];
    const segs = [['SME&C - SMB', 'SMB'], ['SME&C - Corporate', 'SME&C-C'], ['Enterprise', 'Enterprise']];
    for (const g of geos) for (const [b, a] of segs) valueMap[`${g} | ${b}`] = `${g} - ${a}`;

    state.layout.filters = [
      P('Fiscal month', [A('Date', 'Fiscal Month Short')], [B('Date', 'Fiscal Month')], sel(['FY27 Jul', 'FY27 Aug'], ['July, 2026', 'August, 2026'])),
      P('Custom Partner Segment', [A('Partner', 'Custom Partner Segment')], [B('Partner', 'Custom Partner Segment')], sel(['Channel Managed'], ['Channel Managed'])),
      P('Is CSP', [A('Partner', 'Is CSP')], [], sel(['Yes'], [])),
      P('Partner Attribution Type', [], [B('Partner', 'Partner Attribution Type')], sel([], ['CSP Tier 1'])),
    ];
    state.layout.filters[0].valueMap = { 'July, 2026': 'FY27 Jul', 'August, 2026': 'FY27 Aug', 'September, 2026': 'FY27 Sep', 'October, 2026': 'FY27 Oct' };
    state.layout.rows = [
      P('Field unit', [A('Field', 'Field Accountability Unit')], [B('Geography - Field Geography', 'Field Geography Area'), B('Segment', 'Field Super Summary Segment')], { valueMap }),
      P('PartnerOne Name', [A('Partner', 'PartnerOne Name')], [B('Reporting PartnerOne', 'PartnerOne Name')]),
    ];
    state.layout.values = [P('ACR', [findField('A', 'measure', null, 'ACR')], [findField('B', 'measure', null, 'Azure Consumed Revenue Actual')])];
    afterLayoutChange();
    await run();
  } catch (e) {
    toast(e.message, true);
  }
}

function saveLayout() {
  const blob = new Blob([JSON.stringify(snapshot(), null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: 'validation-configuration.json' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function loadLayoutFile(file) {
  try {
    const snap = JSON.parse(await file.text());
    applySnapshot(snap);
    discardResult();
    renderAll();
    persist();
    toast(`Imported the working pivot and ${state.sections.length} validation section(s). Enter the Fiscal Month under Validation sections and click Generate all sections.`);
    await Promise.all(SIDES.filter((s) => isDemoServer(state.sides[s].server) && connectionMode(s) === 'none').map(connectSide));
    if (state.sections.length) focusMonthBar();
  } catch (e) {
    toast(e.message, true);
  }
}

function resetAll() {
  if (!confirm('Reset all connections, layouts, uploads and comparison results?')) return;
  localStorage.removeItem(accountStorageKey(STORE_KEY));
  localStorage.removeItem(accountStorageKey(SAVED_KEY));

  state.sides.A = newSide('Model A');
  state.sides.B = newSide('GPSHUBAS');
  state.layout = emptyLayout();
  state.opts = { ...DEFAULT_OPTS };
  state.result = null;
  state.exports.clear();
  state.runVersion++;
  state.running = false;
  state.sections = [];
  state.sourceId = null;

  fieldSearch = '';
  filterSearch = '';
  clearTimeout(view.t);
  Object.assign(view, { tab: 'cmp', hide: false, status: 'all', q: '', limit: 1000 });
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined')
    window.dispatchEvent(new CustomEvent('validationSimulator.reset'));
  $('#navModels').click();
  renderAll();
  persist();
  toast('Validation Simulator reset. All connections and comparison data cleared.');
}

function clearLayout() {
  discardResult();
  state.sourceId = null;
  state.layout = emptyLayout();
  state.opts = { ...DEFAULT_OPTS };
  fieldSearch = '';
  filterSearch = '';
  clearTimeout(view.t);
  Object.assign(view, { tab: 'cmp', hide: false, status: 'all', q: '', limit: 1000 });
  renderAll();
  persist();
  toast(`Builder cleared. Connections and ${state.sections.length} validation section(s) retained.`);
}

async function init() {
  if (globalThis.validationSimulatorEnterprise?.ready) await globalThis.validationSimulatorEnterprise.ready;
  let cfg = { connections: {}, aliases: [] };
  if (!globalThis.validationSimulatorEnterprise?.profile) {
    try { cfg = await api('/api/config'); } catch (e) { toast(`Could not load connection defaults: ${e.message}`, true); }
  }
  state.aliases = cfg.aliases || [];
  for (const s of SIDES) if (cfg.connections[s]) Object.assign(state.sides[s], cfg.connections[s]);
  try {
    const saved = localStorage.getItem(accountStorageKey(STORE_KEY));
    if (saved) applySnapshot(JSON.parse(saved), { restoreSections: false });
  } catch (e) { toast(`Saved configuration could not be restored: ${e.message}. Import a valid JSON file or rebuild the sections.`, true); }

  $('#btnRun').addEventListener('click', run);
  $('#btnDemo').addEventListener('click', loadDemo);
  $('#btnSave').addEventListener('click', saveLayout);
  $('#btnLoad').addEventListener('click', () => $('#fileLoad').click());
  $('#btnClear').addEventListener('click', clearLayout);
  $('#btnExportSession').addEventListener('click', exportExcel);
  $('#btnExportAll').addEventListener('click', exportAllSections);
  $('#btnGenerateAll').addEventListener('click', generateFromMonthBar);
  $('#monthScope').addEventListener('change', (e) => onScopeChange(e.target.value));
  $('#monthKeep').addEventListener('change', updateGenerateLabel);
  $('#fileLoad').addEventListener('change', (e) => { if (e.target.files[0]) loadLayoutFile(e.target.files[0]); e.target.value = ''; });
  $('#btnReset').addEventListener('click', resetAll);
  for (const id of ['okPct', 'failPct', 'maxRows']) $(`#${id}`).addEventListener('change', readOpts);
  renderAll();
}

init();
