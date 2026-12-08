'use strict';
// Runs the browser-side compare/export code (core.js + results.js) in a VM against the demo models,
// then writes a real .xlsx to the temp folder so it can be opened in Excel.
const vm = require('vm');
const fs = require('fs');
const os = require('os');
const path = require('path');
const demo = require('../lib/demo');
const { buildPivotDax } = require('../lib/dax');
const { buildXlsx } = require('../lib/xlsx');

const ctx = vm.createContext({ console, Intl, Compare: require('../public/compare'), Pivot: require('../public/pivot'), ValidationConfig: require('../public/configuration'), demo, buildPivotDax, structuredClone,
  document: { querySelector: () => ({ disabled: false, textContent: '' }) } });
for (const f of ['core.js', 'results.js', 'sections.js', 'month-bar.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8'), ctx, { filename: f });

const sheets = vm.runInContext(`
  state.sides.A.catalog = 'PAF Reporting (demo)'; state.sides.A.server = 'demo:ours';
  state.sides.B.label = 'GPSHUBAS (demo)'; state.sides.B.server = 'demo:gpshub';
  const col = (table, name) => ({ kind: 'column', table, name });
  const mea = (name) => ({ kind: 'measure', table: 'M', name });
  const P = (label, A, B, extra) => Object.assign(newPair(), { label, A, B }, extra || {});
  const valueMap = {};
  for (const g of ['UK & Ireland', 'France', 'Germany'])
    for (const [b, a] of [['SME&C - SMB', 'SMB'], ['SME&C - Corporate', 'SME&C-C'], ['Enterprise', 'Enterprise']]) valueMap[g + ' | ' + b] = g + ' - ' + a;
  state.layout.filters = [
    P('Fiscal month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')],
      { filter: { A: { values: ['FY27 Jul', 'FY27 Aug'], type: 'string' }, B: { values: ['July, 2026', 'August, 2026'], type: 'string' } } }),
  ];
  state.layout.cols = [P('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')], { valueMap: { 'July, 2026': 'FY27 Jul', 'August, 2026': 'FY27 Aug' } })];
  state.layout.rows = [
    P('Field unit', [col('Field', 'Field Accountability Unit')], [col('Geography - Field Geography', 'Field Geography Area'), col('Segment', 'Field Super Summary Segment')], { valueMap }),
    P('PartnerOne', [col('Partner', 'PartnerOne Name')], [col('Reporting PartnerOne', 'PartnerOne Name')]),
  ];
  state.layout.values = [
    P('ACR', [mea('ACR')], [mea('Azure Consumed Revenue Actual')]),
    P('Plan', [mea('ACR Plan')], [mea('Azure Consumed Revenue Budget')]),
  ];
  const layout = JSON.parse(JSON.stringify(state.layout));
  const raw = {};
  for (const side of SIDES) {
    const res = buildQueries(side).map((q) => Object.assign({ name: q.name, dax: buildPivotDax(q.spec), ms: 1 }, demo.pivot(state.sides[side].server, q.spec)));
    raw[side] = { main: res.find((r) => r.name === 'main'), total: res.find((r) => r.name === 'total') };
  }
  const cmp = Compare.compare(layout, raw.A.main, raw.B.main, raw.A.total, raw.B.total, state.opts);
  const R = { layout, cmp, raw, at: new Date(), opts: { ...state.opts },
    conn: Object.fromEntries(SIDES.map(s => [s, { ...connOf(s), label: label(s) }])) };
  rememberResult(R);
  sessionSheets();
`, ctx);

const out = path.join(os.tmpdir(), 'vsim-export-smoke.xlsx');
fs.writeFileSync(out, buildXlsx({ sheets }));
console.log(`wrote ${out}`);
