'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const Compare = require('../public/compare');
const Pivot = require('../public/pivot');
const demo = require('../lib/demo');
const { buildPivotDax } = require('../lib/dax');
const { buildXlsx } = require('../lib/xlsx');

function context() {
  const elements = new Map();
  const storage = new Map();
  const document = { querySelector(selector) {
    if (!elements.has(selector)) elements.set(selector, { value: '', hidden: false, disabled: false, textContent: '', style: {}, replaceChildren() {}, scrollIntoView() {} });
    return elements.get(selector);
  } };
  const ctx = vm.createContext({
    console, Intl, Compare, Pivot, BulkFilter: require('../public/bulk-filter'), ValidationConfig: require('../public/configuration'), Aliases: require('../public/aliases'), SetupHelp: require('../public/setup-help'), demo, buildPivotDax, structuredClone, document,
    performance, setTimeout, clearTimeout,
    // Keep bootstrap pending; each test supplies the API behavior it exercises.
    fetch: () => new Promise(() => {}),
    localStorage: { setItem: (k, v) => storage.set(k, v), getItem: (k) => storage.get(k) || null, removeItem: (k) => storage.delete(k) },
  });
  ctx.ConnectionCards = { element: (...args) => ctx.h(...args), mount: (props, ...children) => ctx.h('div', props, ...children), clear() {},
    updateControls: (updates) => updates.forEach(({ element, attributes }) => Object.assign(element, attributes)) };
  for (const file of ['core.js', 'builder.js', 'results.js', 'pivot-ui.js', 'sections.js', 'month-bar.js', 'main.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8'), ctx, { filename: file });
  }
  vm.runInContext(`
    const messages = [];
    h = () => ({ nodeType: 1 });
    confirm = () => true;
    toast = (message) => messages.push(message);
    renderAreas = renderFieldPanel = renderConnections = renderResults = () => {};
    renderAll = () => {
      $('#okPct').value = state.opts.okPct; $('#failPct').value = state.opts.failPct; $('#maxRows').value = state.opts.maxRows;
    };
    setStatus = (side, status, message) => Object.assign(state.sides[side], { status, message });
    state.sides.A.server = 'demo:ours'; state.sides.A.catalog = 'PAF Reporting (demo)';
    state.sides.B.server = 'demo:gpshub'; state.sides.B.catalog = 'GPSHUB (demo)';
    SIDES.forEach((s) => { state.sides[s].schema = demo.schema(state.sides[s].server); indexFields(s); });
    const col = (table, name) => ({ kind: 'column', table, name });
    const measure = (name) => ({ kind: 'measure', table: 'Measures', name });
    const pair = (label, A, B) => Object.assign(newPair(), { label, A, B });
    state.layout.rows = [pair('Partner', [col('Partner', 'PartnerOne Name')], [col('Reporting PartnerOne', 'PartnerOne Name')])];
    state.layout.values = [pair('ACR', [measure('ACR')], [measure('Azure Consumed Revenue Actual')])];
    $('#okPct').value = '0.1'; $('#failPct').value = '1'; $('#maxRows').value = '50000';
    const savedAliasLists = [];
    const demoApi = async (url, body) => {
      if (url === '/api/aliases') { savedAliasLists.push(structuredClone(body.groups)); return { aliases: body.groups }; }
      if (url === '/api/values') return demo.values(body.conn.server, body.table, body.column, body.search, body.limit);
      if (url !== '/api/pivot') throw new Error('Unexpected API ' + url);
      return { results: body.queries.map((q) => ({
        name: q.name, dax: buildPivotDax(q.spec), ms: 1, ...demo.pivot(body.conn.server, q.spec),
      })) };
    };
    api = demoApi;
  `, ctx);
  return ctx;
}

const evaluate = (ctx, source) => vm.runInContext(source, ctx);
const json = (ctx, source) => JSON.parse(evaluate(ctx, `JSON.stringify(${source})`));
const dataStart = (sheet) => sheet.cells.findIndex((r) => r.some((c) => c?.fill === 'diffHead' && /^Diff %/.test(c.v))) + 1;

function memberDialog(ctx, side = 'A', area = 'rows') {
  evaluate(ctx, `
    h = (tag, props, ...children) => {
      const el = { tag, ...props, value: props?.value ?? '', children: children.flat(Infinity),
        addEventListener() {}, focus() {}, replaceChildren(...items) { this.children = items; } };
      if (tag === 'select') el.value = el.children.find(c => c.selected)?.value || el.children[0]?.value || '';
      return el;
    };
    let dialog;
    openDialog = (title, body, buttons) => (dialog = {
      open: true, title, body, buttons, close() { this.open = false; }, addEventListener() {},
    });
    const walk = nodes => nodes.flatMap(n => n && typeof n === 'object' ? [n, ...walk(n.children || [])] : []);
    openValuesDialog(state.layout.${area}[0], '${side}', state.layout.${area}[0].${side}[0], '${area}');
    const controls = walk(dialog.body);
    const control = name => controls.find(n => n['aria-label'] === name);
    const apply = dialog.buttons.find(n => n.children.includes('Apply'));
  `);
}

function unzip(buffer) {
  const entries = new Map();
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const start = offset + 30 + nameLength + extraLength;
    const name = buffer.toString('utf8', offset + 30, offset + 30 + nameLength);
    entries.set(name, zlib.inflateRawSync(buffer.subarray(start, start + size)).toString('utf8'));
    offset = start + size;
  }
  return entries;
}

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (error) { process.exitCode = 1; console.error(`FAIL  ${name}\n${error.stack}`); }
}

(async () => {
  await test('bulk filters: exclusions intersect includes across main, totals, JSON and Excel metadata', async () => {
    const ctx = context();
    evaluate(ctx, `
      const month = pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]);
      month.valueMap = { 'July, 2026': 'FY27 Jul' };
      month.filter.A = { values: ['FY27 Jul'], type: 'string', mode: 'exclude' };
      state.layout.filters.push(month);
      state.layout.rows.push(pair('Month row', month.A, month.B));
      const monthKey = fkey(month.A[0]);
      state.layout.rows[1].selections.A[monthKey] = { values: ['FY27 Jul', 'FY27 Aug'], type: 'string' };
      const spec = specFor('A', true);
      const data = demo.pivot('demo:ours', spec);
    `);
    assert.ok(json(ctx, 'data.rows').length > 0);
    assert.ok(json(ctx, 'data.rows').every((r) => r[1] === 'FY27 Aug'));
    assert.match(evaluate(ctx, "buildPivotDax(spec)"), /KEEPFILTERS\(FILTER\(ALL\('Date'\[Fiscal Month Short\]\), NOT/);
    assert.ok(json(ctx, "buildQueries('A')").every((q) => q.spec.filters.some((f) => f.exclude)));
    assert.equal(evaluate(ctx, "ValidationConfig.project(snapshot()).layout.filters[0].filter.A.mode"), 'exclude');
    assert.ok(await evaluate(ctx, 'run()'));
    assert.ok(json(ctx, "exportSourceFilters(state.result, 'A')").some((r) => r[1] === 'Exclude: FY27 Jul'));
    assert.ok(await evaluate(ctx, "mirrorSelection(month, 'A', 'B').then(() => month.filter.B.mode === 'exclude')"));
  });

  await test('bulk member dialog: pasted typed values are applied together, invalid input retains state', async () => {
    const ctx = context();
    memberDialog(ctx);
    await evaluate(ctx, 'Promise.resolve()');
    evaluate(ctx, `
      control('Bulk filter mode').value = 'exclude';
      control('Bulk filter values').value = '"Arrow Electronics HQ", "Crayon Group"';
    `);
    await evaluate(ctx, "apply.onclick()");
    assert.equal(evaluate(ctx, "state.layout.rows[0].selections.A[fkey(state.layout.rows[0].A[0])].mode"), 'exclude');
    assert.equal(evaluate(ctx, "state.layout.rows[0].selections.A[fkey(state.layout.rows[0].A[0])].values.length"), 2);
    assert.ok(await evaluate(ctx, 'run()'));
    assert.ok(json(ctx, 'state.result.raw.A.main.rows').every((r) => !['Arrow Electronics HQ', 'Crayon Group'].includes(r[0])));
    const invalid = context();
    const before = evaluate(invalid, 'JSON.stringify(state.layout)');
    memberDialog(invalid);
    await evaluate(invalid, 'Promise.resolve()');
    evaluate(invalid, `control('Bulk filter values').value = '"unclosed';`);
    await evaluate(invalid, 'apply.onclick()');
    assert.equal(evaluate(invalid, 'JSON.stringify(state.layout)'), before);
    assert.equal(evaluate(invalid, 'dialog.open'), true);
  });

  await test('mapping: validate lines, duplicate sources, blanks and compound whitespace', () => {
    const map = Compare.parseValueMap(' UK|  SMB => UK - SMB\n(blank) => Unknown');
    assert.strictEqual(Compare.canonicalValue('B', 'uk | smb', Compare.normMap(map)), 'uk - smb');
    assert.strictEqual(Compare.canonicalValue('B', null, Compare.normMap(map)), 'unknown');
    assert.throws(() => Compare.parseValueMap('broken line'), /Line 1/);
    assert.throws(() => Compare.parseValueMap('July => '), /Line 1/);
    assert.throws(() => Compare.parseValueMap('July => A\n july => B'), /Conflicting/);
    assert.throws(() => Compare.parseValueMap('July => A\nJuly => B'), /conflicting/);
  });

  await test('mapping: ambiguous row and total keys fail instead of overwriting values', () => {
    const L = { rows: [{ A: [{}], B: [{}], valueMap: { first: 'all', second: 'all' } }], cols: [], values: [{ A: [{}], B: [{}] }] };
    assert.throws(() => Compare.compare(L, { rows: [['all', 3]] }, { rows: [['first', 1], ['second', 2]] }), /multiple source groups/);
    const C = { rows: [], cols: L.rows, values: L.values };
    assert.throws(() => Compare.compare(C, { rows: [['all', 3]] }, { rows: [['first', 1]] }, null, { rows: [['first', 1], ['second', 2]] }), /multiple total groups/);
  });

  await test('filters: multiple independent predicates and column selections reach main and total DAX', () => {
    const ctx = context();
    evaluate(ctx, `
      const month = pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]);
      month.filter.A.values = ['FY27 Jul', 'FY27 Aug'];
      const segment = pair('Segment', [col('Partner', 'Custom Partner Segment')], []);
      segment.filter.A.values = ['Channel Managed'];
      state.layout.filters = [month, segment];
      state.layout.cols = [pair('Month columns', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')])];
      setSelection(state.layout.cols[0], 'A', state.layout.cols[0].A[0], 'cols', { values: ['FY27 Jul'], type: 'string' });
    `);
    const filters = json(ctx, "specFor('A', true).filters");
    assert.strictEqual(filters.length, 2);
    assert.deepStrictEqual(filters[0].values, ['FY27 Jul']);
    assert.strictEqual(filters[1].values[0], 'Channel Managed');
    assert.deepStrictEqual(json(ctx, "specFor('A', false).filters"), filters);
    assert.match(evaluate(ctx, "buildPivotDax(specFor('A', true))"), /TREATAS\(\{"FY27 Jul"\}/);
  });

  await test('filters: non-overlapping selections produce no members, never an unfiltered query', () => {
    const ctx = context();
    evaluate(ctx, `
      const one = pair('Month 1', [col('Date', 'Fiscal Month Short')], []);
      const two = pair('Month 2', [col('Date', 'Fiscal Month Short')], []);
      one.filter.A.values = ['FY27 Jul']; two.filter.A.values = ['FY27 Aug'];
      state.layout.filters = [one, two];
    `);
    assert.strictEqual(evaluate(ctx, "specFor('A', true).filters[0].matchNone"), true);
    assert.match(evaluate(ctx, "buildPivotDax(specFor('A', true))"), /TREATAS\(\{\},/);
    assert.strictEqual(evaluate(ctx, "demo.pivot('demo:ours', specFor('A', true)).rows.length"), 0);
  });

  await test('columns: adding fields, choosing the same field and saving/loading preserve member selections', () => {
    const ctx = context();
    evaluate(ctx, `
      const columns = pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]);
      state.layout.cols = [columns];
      setSelection(columns, 'A', columns.A[0], 'cols', { values: ['FY27 Jul'], type: 'string' });
      addField('A', col('Partner', 'Is CSP'), 'cols', columns);
      const before = JSON.stringify(snapshot());
      applySnapshot(JSON.parse(before));
    `);
    assert.deepStrictEqual(json(ctx, "selectionFor(state.layout.cols[0], 'A', state.layout.cols[0].A[0], 'cols').values"), ['FY27 Jul']);
    evaluate(ctx, `
      const filter = pair('CSP', [col('Partner', 'Is CSP')], []);
      state.layout.filters = [filter]; filter.filter.A.values = ['Yes'];
      addField('A', col('Partner', 'Is CSP'), 'filters', filter);
    `);
    assert.deepStrictEqual(json(ctx, 'state.layout.filters[0].filter.A.values'), ['Yes']);
  });

  await test('mapping: filter copying works both ways and keeps the previous selection on misses', async () => {
    const ctx = context();
    evaluate(ctx, `
      const month = pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]);
      month.valueMap = { 'July, 2026': 'FY27 Jul', 'August, 2026': 'FY27 Aug' };
      month.filter.A.values = ['FY27 Jul']; month.filter.B.values = ['August, 2026'];
      state.layout.filters = [month];
    `);
    await evaluate(ctx, "mirrorSelection(month, 'A', 'B')");
    assert.deepStrictEqual(json(ctx, 'month.filter.B.values'), ['July, 2026']);
    evaluate(ctx, "month.filter.A.values = []; month.filter.B.values = ['August, 2026']");
    await evaluate(ctx, "mirrorSelection(month, 'B', 'A')");
    assert.deepStrictEqual(json(ctx, 'month.filter.A.values'), ['FY27 Aug']);
    evaluate(ctx, "month.filter.A.values = ['missing'];");
    await evaluate(ctx, "mirrorSelection(month, 'A', 'B')");
    assert.deepStrictEqual(json(ctx, 'month.filter.B.values'), ['August, 2026']);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /previous selection was kept/);
  });

  await test('mapping: incomplete target lists do not clear filters', async () => {
    const ctx = context();
    evaluate(ctx, `
      const month = pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]);
      month.filter.A.values = ['FY27 Jul']; month.filter.B.values = ['July, 2026'];
      api = async () => ({ values: [], type: 'string', truncated: true });
    `);
    await evaluate(ctx, "mirrorSelection(month, 'A', 'B')");
    assert.deepStrictEqual(json(ctx, 'month.filter.B.values'), ['July, 2026']);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /incomplete/);
  });

  await test('session: one immutable result per grain, replaced on rerun', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 1);
    evaluate(ctx, "state.layout.rows[0].label = 'Changed label'");
    assert.strictEqual(evaluate(ctx, '[...state.exports.values()][0].layout.rows[0].label'), 'Partner');
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 1);
    assert.strictEqual(evaluate(ctx, '[...state.exports.values()][0].layout.rows[0].label'), 'Changed label');
    evaluate(ctx, 'state.layout.rows = []');
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 2);
  });

  await test('clear: resets all builder configuration but keeps connections, schemas and session export', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    const key = evaluate(ctx, 'connectionKey()');
    evaluate(ctx, "state.opts.okPct = 9; state.sides.A.token = 'in-memory'; clearLayout()");
    assert.strictEqual(evaluate(ctx, 'connectionKey()'), key);
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 1);
    assert.strictEqual(evaluate(ctx, 'state.result'), null);
    assert.strictEqual(evaluate(ctx, "Object.values(state.layout).every((a) => !a.length)"), true);
    assert.strictEqual(evaluate(ctx, 'state.opts.okPct'), 0.1);
    assert.strictEqual(evaluate(ctx, '!!state.sides.A.schema'), true);
    assert.strictEqual(evaluate(ctx, "$('#btnExportSession').disabled"), false);
    assert.strictEqual(evaluate(ctx, "localStorage.getItem(STORE_KEY).includes('in-memory')"), false);
    assert.strictEqual(evaluate(ctx, 'sessionSheets().length'), 1);
  });

  await test('session: connection changes invalidate history, current results and stale schema', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, "changeConnection('A', 'catalog', 'Another model')");
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 0);
    assert.strictEqual(evaluate(ctx, 'state.result'), null);
    assert.strictEqual(evaluate(ctx, 'state.sides.A.schema'), null);
    assert.strictEqual(evaluate(ctx, "$('#btnExportSession').disabled"), true);
  });

  await test('session: loading a different connection layout starts a new export session', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, "const saved = structuredClone(snapshot()); saved.sides.B.catalog = 'Other'; applySnapshot(saved)");
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 0);
    assert.strictEqual(evaluate(ctx, 'state.sides.B.index'), null);
  });

  await test('queries: clearing while a request is pending cannot resurrect cleared results', async () => {
    const ctx = context();
    evaluate(ctx, "const pending = []; api = (url, body) => new Promise((resolve) => pending.push(() => demoApi(url, body).then(resolve))); const running = run(); clearLayout(); pending.forEach((resolve) => resolve())");
    await evaluate(ctx, 'running');
    assert.strictEqual(evaluate(ctx, 'state.result'), null);
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 0);
    assert.strictEqual(evaluate(ctx, 'state.running'), false);
  });

  await test('queries: failed runs keep previously accumulated successful grains', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, "api = async () => { throw new Error('Test query failed'); }");
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 1);
    assert.strictEqual(evaluate(ctx, "$('#runMsg').textContent"), 'Query failed.');
  });

  await test('export: filters, mappings, snapshots, continuous rows and formula references survive XLSX generation', async () => {
    const ctx = context();
    evaluate(ctx, `
      const month = pair('Fiscal month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]);
      month.filter.A.values = ['FY27 Jul']; month.filter.B.values = ['July, 2026'];
      month.valueMap = { 'July, 2026': 'FY27 Jul' };
      const csp = pair('Is CSP', [col('Partner', 'Is CSP')], []);
      csp.filter.A.values = ['Yes'];
      state.layout.filters = [month, csp];
      state.layout.cols = [pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')])];
      state.layout.cols[0].valueMap = month.valueMap;
      setSelection(state.layout.cols[0], 'A', state.layout.cols[0].A[0], 'cols', { values: ['FY27 Jul'], type: 'string' });
    `);
    await evaluate(ctx, 'run()');
    evaluate(ctx, "state.layout.rows = []; state.layout.cols = []");
    await evaluate(ctx, 'run()');
    evaluate(ctx, "state.sides.A.label = 'Edited after run'; state.layout.filters = []");
    const sheets = evaluate(ctx, 'sessionSheets()');
    assert.strictEqual(sheets.length, 2);
    assert.ok(sheets.every((s) => !/^(Pivot|Setup)/.test(s.name)));
    const sheet = sheets[0];
    assert.strictEqual(sheet.cells[0][0].v, 'PAF Reporting (demo) - Source');
    const text = sheet.cells.flat().map((c) => c && c.v).join('\n');
    for (const expected of ['Fiscal Month Short', 'FY27 Jul', 'Fiscal Month', 'July, 2026', 'Is CSP', 'Yes', 'Fiscal Month Short (cols)']) assert.ok(text.includes(expected), expected);
    for (const removed of ['Applied filters', 'Value map', 'Grain / measure mapping', 'Generated', 'Validation:', '(Multiple items']) assert.ok(!text.includes(removed), removed);
    const first = dataStart(sheet);
    const dataRows = evaluate(ctx, '[...state.exports.values()][0].cmp.rows.length');
    assert.strictEqual(sheet.cells[first + dataRows][0].v, 'Grand total');
    assert.ok(sheet.cells.slice(first, first + dataRows).every((r) => r[1]?.f));
    assert.strictEqual(sheet.autofilter, `A${first}:${evaluate(ctx, `colLetter(${sheet.cells[first].length - 1})`)}${first + dataRows}`);
    assert.strictEqual(sheet.freeze, undefined);
    const formula = sheet.cells[first].find((c) => c && c.formula);
    assert.strictEqual(formula.formula, `IF(N(G${first + 1})=0,"",(N(B${first + 1})-N(G${first + 1}))/ABS(N(G${first + 1})))`);
    const entries = unzip(buildXlsx({ sheets }));
    assert.strictEqual([...entries.keys()].filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).length, 2);
    assert.ok(!entries.get('xl/workbook.xml').includes('Setup'));
    assert.ok(!entries.get('xl/workbook.xml').includes('Pivot -'));
    assert.ok(!entries.get('xl/worksheets/sheet1.xml').includes('Applied filters'));
    assert.match(entries.get('xl/worksheets/sheet1.xml'), /showGridLines="0"/);
    assert.ok(!entries.get('xl/worksheets/sheet1.xml').includes('rowBreaks'));
    assert.ok(!entries.get('xl/worksheets/sheet1.xml').includes('colBreaks'));
    assert.ok(!entries.get('xl/worksheets/sheet1.xml').includes('<pane'));
  });

  await test('pivot labels: all operators, excluded/unseen members and explicit empty selection', () => {
    const matches = (op, first, text, second) => Pivot.labelMatches(text, { label: { op, first, second } });
    for (const [op, a, text, b] of [
      ['eq', 'france', 'France'], ['ne', 'uk', 'France'], ['contains', 'ran', 'France'],
      ['notContains', 'UK', 'France'], ['starts', 'fr', 'France'], ['ends', 'ce', 'France'],
      ['gt', 'a', 'France'], ['ge', 'france', 'France'], ['lt', 'z', 'France'], ['le', 'france', 'France'],
      ['between', 'a', 'France', 'z'], ['notBetween', 'x', 'France', 'z'],
    ]) assert.strictEqual(matches(op, a, text, b), true, op);
    assert.strictEqual(Pivot.labelMatches('France', { members: [] }), false);
    assert.strictEqual(Pivot.labelMatches('unseen', { members: null, excluded: ['France'] }), true);
    assert.strictEqual(Pivot.labelMatches('France', { members: null, excluded: ['france'] }), false);
  });

  await test('pivot numeric filters: comparisons, ranges, zero, blank exclusion, Top/Bottom N ties and validation', () => {
    const groups = [{ key: 'blank', value: null }, ...[0, 10, 20, 20, 30].map((value, i) => ({ key: String(i), value }))];
    const keys = (op, first, second) => [...Pivot.valueKeys(groups, { op, first, second })];
    assert.deepStrictEqual(keys('eq', 0), ['0']);
    assert.deepStrictEqual(keys('ne', 20), ['0', '1', '4']);
    assert.deepStrictEqual(keys('gt', 20), ['4']);
    assert.deepStrictEqual(keys('ge', 20), ['2', '3', '4']);
    assert.deepStrictEqual(keys('lt', 10), ['0']);
    assert.deepStrictEqual(keys('le', 10), ['0', '1']);
    assert.deepStrictEqual(keys('between', 10, 20), ['1', '2', '3']);
    assert.deepStrictEqual(keys('notBetween', 10, 20), ['0', '4']);
    assert.deepStrictEqual(keys('top', 2), ['4', '2', '3']);
    assert.deepStrictEqual(keys('bottom', 2), ['0', '1']);
    const rule = { fields: [{ table: 'T', column: 'C' }], value: { measure: 'M', op: 'top', first: 0 } };
    assert.throws(() => Pivot.validate(rule), /positive whole/);
    assert.throws(() => Pivot.validate({ ...rule, value: { measure: 'M', op: 'bad', first: 1 } }), /valid value-filter/);
  });

  await test('pivot DAX: source filtering, escaped labels, grouped value evaluation and total predicates', () => {
    const spec = { rows: [{ table: 'Partner', column: 'Name' }], values: [{ measure: 'ACR' }],
      filters: [{ table: 'Date', column: 'Month', values: ['July'], type: 'string' }],
      pivotFilters: [{ fields: [{ table: 'Geo', column: 'Area' }, { table: 'Segment', column: 'Name' }],
        valueMap: { 'UK | SMB': 'UK - SMB' }, excluded: ['France'], label: { op: 'contains', first: '*?~"' },
        value: { op: 'top', first: 10, measure: 'A]B' } }] };
    const dax = buildPivotDax(spec);
    for (const expected of ['KEEPFILTERS(TREATAS', 'CROSSJOIN(ALL', 'SWITCH(', 'TOPN(10', '[A]]B]', 'SELECTCOLUMNS(', 'NOT ISBLANK([__PivotValue])', 'RETURN\nSUMMARIZECOLUMNS']) assert.ok(dax.includes(expected), expected);
    assert.match(dax, /~\*~\?~~""/);
    const total = buildPivotDax({ ...spec, rows: [] });
    assert.match(total, /TOPN\(10/);
    assert.match(total, /TREATAS\(SELECTCOLUMNS/);
    assert.throws(() => buildPivotDax({ ...spec, pivotFilters: [{ fields: [], label: { op: 'eq', first: 'x' } }] }), /valid pivot field/);
  });

  await test('pivot source queries: member and label filters affect both source main rows and source totals', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    const before = evaluate(ctx, 'state.result.raw.A.total.rows[0][0]');
    evaluate(ctx, `
      state.layout.pivotFilters = [{
        view: 'cmp', area: 'rows', pairId: state.layout.rows[0].id, side: 'both', canonical: true,
        members: null, label: { op: 'contains', first: 'Arrow' }, excluded: [],
      }];
    `);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.result.cmp.rows.length'), 1);
    assert.match(evaluate(ctx, 'state.result.cmp.rows[0].display[0]'), /Arrow/);
    assert.ok(evaluate(ctx, 'state.result.raw.A.total.rows[0][0]') < before);
    assert.strictEqual(evaluate(ctx, 'state.result.raw.A.total.rows[0][0]'), evaluate(ctx, 'state.result.raw.A.main.rows[0][1]'));
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 1);
  });

  await test('pivot numeric source filtering: measure threshold and Top N filter groups before recomputing totals', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    const top = evaluate(ctx, 'Math.max(...state.result.raw.A.main.rows.map(r => r[1]))');
    evaluate(ctx, `
      state.layout.pivotFilters = [{ view: 'A', area: 'rows', pairId: state.layout.rows[0].id, side: 'A',
        fieldKey: fkey(state.layout.rows[0].A[0]), value: { op: 'top', first: 1, measureId: state.layout.values[0].id } }];
    `);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.result.raw.A.main.rows.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.result.raw.A.total.rows[0][0]'), top);
    assert.strictEqual(evaluate(ctx, 'state.result.raw.B.main.rows.length'), 6);
    evaluate(ctx, `state.layout.pivotFilters[0].value = { op: 'gt', first: ${top + 1}, measureId: state.layout.values[0].id }`);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.result.raw.A.main.rows.length'), 0);
    assert.strictEqual(evaluate(ctx, 'state.result.raw.A.total.rows.length'), 0);
  });

  await test('pivot compound mapped labels: one canonical member filters both differently shaped models', async () => {
    const ctx = context();
    evaluate(ctx, `
      const field = pair('Unit', [col('Field', 'Field Accountability Unit')],
        [col('Geography - Field Geography', 'Field Geography Area'), col('Segment', 'Field Super Summary Segment')]);
      field.valueMap = { 'France | SME&C - SMB': 'France - SMB' };
      state.layout.rows = [field];
      state.layout.pivotFilters = [{ view: 'cmp', side: 'both', area: 'rows', pairId: field.id, canonical: true, members: ['France - SMB'] }];
    `);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.result.cmp.rows.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.result.cmp.rows[0].inA && state.result.cmp.rows[0].inB'), true);
    assert.strictEqual(evaluate(ctx, 'state.result.raw.B.main.rows.length'), 1);
  });

  await test('pivot sorting: label order and source measure scores, not summed rendered cells', async () => {
    const ctx = context();
    evaluate(ctx, `
      state.layout.pivotSort = [{ view: 'cmp', side: 'both', area: 'rows', pairId: state.layout.rows[0].id, canonical: true, kind: 'label', direction: 'desc' }];
    `);
    await evaluate(ctx, 'run()');
    const names = json(ctx, 'state.result.cmp.rows.map(r => r.display[0])');
    assert.deepStrictEqual(names, [...names].sort((a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: 'base' })));
    evaluate(ctx, `
      state.layout.pivotSort[0] = { ...state.layout.pivotSort[0], kind: 'value', measureId: state.layout.values[0].id, scoreSide: 'A' };
    `);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, "state.result.raw.A.sorts.cmp.rows.length"), 6);
    const numbers = json(ctx, 'state.result.cmp.rows.map(r => r.cells[0][0].a)');
    assert.deepStrictEqual(numbers, [...numbers].sort((a, b) => b - a));
  });

  await test('pivot menu changes: failed transactional query retains prior layout, result and session export', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, `
      const before = JSON.stringify(state.layout), oldResult = state.result;
      const candidate = structuredClone(state.layout);
      candidate.pivotFilters = [{ view: 'cmp', side: 'both', area: 'rows', pairId: candidate.rows[0].id, members: [] }];
      api = async () => { throw new Error('Source unavailable'); };
    `);
    assert.strictEqual(await evaluate(ctx, 'run({ layout: candidate, tab: "cmp" })'), false);
    assert.strictEqual(evaluate(ctx, 'JSON.stringify(state.layout) === before && state.result === oldResult'), true);
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 1);
  });

  await test('pivot filters: saved layouts restore settings, Clear removes them and export includes exact filtered data', async () => {
    const ctx = context();
    evaluate(ctx, `
      state.layout.pivotFilters = [{ view: 'cmp', side: 'both', area: 'rows', pairId: state.layout.rows[0].id, canonical: true,
        members: ['Arrow Electronics HQ'], label: { op: 'contains', first: 'Arrow' } }];
      const saved = structuredClone(snapshot()); applySnapshot(saved);
    `);
    await evaluate(ctx, 'run()');
    const sheets = evaluate(ctx, 'sessionSheets()');
    const text = sheets[0].cells.flat().map((c) => c?.v).join('\n');
    assert.match(text, /Members: Arrow Electronics HQ/);
    assert.match(text, /Label Contains Arrow/);
    assert.ok(!text.includes('Pivot header filter'));
    assert.strictEqual(evaluate(ctx, 'state.result.cmp.rows.length'), 1);
    assert.strictEqual(sheets[0].cells[dataStart(sheets[0]) + 1][0].v, 'Grand total');
    evaluate(ctx, 'clearLayout()');
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters.length'), 0);
    assert.strictEqual(evaluate(ctx, 'sessionSheets().length'), 1);
  });

  await test('pivot value grain: Top N groups span child rows/columns, and totals are recomputed for the retained source members', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    const top = evaluate(ctx, 'Math.max(...state.result.raw.A.main.rows.map(r => r[1]))');
    evaluate(ctx, `
      const field = pair('Unit', [col('Field', 'Field Accountability Unit')],
        [col('Geography - Field Geography', 'Field Geography Area'), col('Segment', 'Field Super Summary Segment')]);
      for (const geo of ['France', 'Germany', 'UK & Ireland'])
        for (const [b, a] of [['SME&C - SMB', 'SMB'], ['SME&C - Corporate', 'SME&C-C'], ['Enterprise', 'Enterprise']])
          field.valueMap[geo + ' | ' + b] = geo + ' - ' + a;
      state.layout.rows.push(field);
      state.layout.pivotFilters = [{ view: 'A', side: 'A', area: 'rows', pairId: state.layout.rows[0].id,
        fieldKey: fkey(state.layout.rows[0].A[0]), value: { op: 'top', first: 1, measureId: state.layout.values[0].id } }];
    `);
    await evaluate(ctx, 'run()');
    assert.ok(evaluate(ctx, 'state.result.raw.A.main.rows.length') > 1);
    assert.strictEqual(evaluate(ctx, 'new Set(state.result.raw.A.main.rows.map(r => r[0])).size'), 1);
    assert.ok(Math.abs(evaluate(ctx, 'state.result.raw.A.total.rows[0][0]') - top) < 1e-6);
  });

  await test('pivot columns: canonical filtering and sorted headers keep measure cells and totals aligned', async () => {
    const ctx = context();
    evaluate(ctx, `
      const month = pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]);
      month.valueMap = { 'July, 2026': 'FY27 Jul', 'August, 2026': 'FY27 Aug', 'September, 2026': 'FY27 Sep', 'October, 2026': 'FY27 Oct' };
      state.layout.cols = [month];
      state.layout.pivotSort = [{ view: 'cmp', side: 'both', area: 'cols', pairId: month.id, canonical: true,
        kind: 'value', direction: 'desc', scoreSide: 'A', measureId: state.layout.values[0].id }];
    `);
    await evaluate(ctx, 'run()');
    const correct = evaluate(ctx, `state.result.cmp.rows.every(row => state.result.cmp.cols.every((c, i) => {
      const raw = state.result.raw.A.main.rows.find(r => r[0] === row.display[0] && r[1] === c.display[0]);
      return row.cells[i][0].a === (raw ? raw[2] : null);
    }))`);
    assert.strictEqual(correct, true);
    const totals = json(ctx, 'state.result.cmp.totals.map(c => c[0].a)');
    assert.deepStrictEqual(totals, [...totals].sort((a, b) => b - a));
    evaluate(ctx, `state.layout.pivotFilters = [{ view: 'cmp', side: 'both', area: 'cols', pairId: month.id, canonical: true, members: ['FY27 Jul'] }]`);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.result.cmp.cols.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.result.cmp.cols[0].display[0]'), 'FY27 Jul');
    assert.strictEqual(evaluate(ctx, "state.result.raw.B.main.rows.every(r => r[1] === 'July, 2026')"), true);
  });

  await test('pivot safety: truncated sort scores reject the run, and removed fields explicitly clear their filters', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, `
      const oldResult = state.result;
      const candidate = structuredClone(state.layout);
      candidate.pivotSort = [{ view: 'cmp', side: 'both', area: 'rows', pairId: candidate.rows[0].id, canonical: true,
        kind: 'value', direction: 'desc', scoreSide: 'A', measureId: candidate.values[0].id }];
      api = async (url, body) => {
        const data = await demoApi(url, body);
        data.results.filter(r => r.name.startsWith('sort:')).forEach(r => { r.truncated = true; });
        return data;
      };
    `);
    assert.strictEqual(await evaluate(ctx, 'run({ layout: candidate })'), false);
    assert.strictEqual(evaluate(ctx, 'state.result === oldResult'), true);
    assert.match(evaluate(ctx, "$('#runMsg').textContent"), /sort scores were truncated/);
    evaluate(ctx, `
      state.layout.pivotFilters = [{ view: 'cmp', side: 'both', area: 'rows', pairId: state.layout.rows[0].id, members: [] }];
      state.layout.rows = []; afterLayoutChange();
    `);
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters.length'), 0);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /Removed pivot filters/);
  });

  await test('row replacement: new field/counterpart and label replace stale selections, maps, rules and displayed results', async () => {
    const ctx = context();
    evaluate(ctx, `
      state.layout.rows = [pair('Custom Partner Segment', [col('Partner', 'Custom Partner Segment')], [col('Partner', 'Custom Partner Segment')])];
      const p = state.layout.rows[0]; p.auto.B = true;
      p.valueMap = { 'Channel Managed': 'Channel Managed' };
      setSelection(p, 'A', p.A[0], 'rows', { values: ['Channel Managed'], type: 'string' });
      state.layout.pivotFilters = [{ view: 'cmp', side: 'both', area: 'rows', pairId: p.id, canonical: true, members: ['Channel Managed'] }];
      state.layout.pivotSort = [{ view: 'cmp', side: 'both', area: 'rows', pairId: p.id, canonical: true, kind: 'label', direction: 'asc' }];
    `);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 1);
    evaluate(ctx, `replacePairField('A', col('Partner', 'PartnerOne Name'), 'rows', p); afterLayoutChange()`);
    assert.strictEqual(evaluate(ctx, 'p.label'), 'PartnerOne Name');
    assert.strictEqual(evaluate(ctx, 'p.B[0].name'), 'PartnerOne Name');
    assert.strictEqual(evaluate(ctx, 'p.B[0].table'), 'Reporting PartnerOne');
    assert.deepStrictEqual(json(ctx, 'p.selections.A'), {});
    assert.deepStrictEqual(json(ctx, 'p.valueMap'), {});
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters.length + state.layout.pivotSort.length'), 0);
    assert.strictEqual(evaluate(ctx, 'state.result'), null);
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 1);
    await evaluate(ctx, 'run()');
    assert.ok(evaluate(ctx, 'state.result.cmp.rows.length') > 1);
    assert.ok(!evaluate(ctx, "state.result.raw.A.main.rows.some(r => r[0] === 'Channel Managed')"));
  });

  await test('row edits: custom labels and surviving field selections persist, while duplicate/same-field replacements are safe', () => {
    const ctx = context();
    evaluate(ctx, `
      const p = state.layout.rows[0]; p.label = 'Custom business grouping';
      const original = p.A[0];
      setSelection(p, 'A', original, 'rows', { values: ['Arrow Electronics HQ'], type: 'string' });
      addField('A', col('Partner', 'Is CSP'), 'rows', p);
    `);
    assert.strictEqual(evaluate(ctx, 'p.label'), 'Custom business grouping');
    assert.deepStrictEqual(json(ctx, "selectionFor(p, 'A', original, 'rows').values"), ['Arrow Electronics HQ']);
    const before = evaluate(ctx, 'JSON.stringify(state.layout)');
    assert.strictEqual(evaluate(ctx, "replacePairField('A', original, 'rows', p, 0)"), true);
    assert.strictEqual(evaluate(ctx, 'JSON.stringify(state.layout)'), before);
    assert.strictEqual(evaluate(ctx, "replacePairField('A', p.A[1], 'rows', p, 0)"), false);
    assert.strictEqual(evaluate(ctx, 'JSON.stringify(state.layout)'), before);
    evaluate(ctx, "editPairFields(p, 'rows', () => p.A.splice(0, 1))");
    assert.deepStrictEqual(json(ctx, 'p.selections.A'), {});
    assert.match(evaluate(ctx, 'messages.join(";")'), /already used/);
  });

  await test('row value-filter dialog: validates and saves Top N before the first pivot, then applies it in both source queries', async () => {
    const ctx = context();
    evaluate(ctx, `
      h = (tag, props, ...children) => ({
        tag, ...props, value: props?.value ?? '', children: children.flat(Infinity),
        addEventListener() {}, replaceChildren(...items) { this.children = items; },
      });
      let dialog;
      openDialog = (title, body, buttons) => (dialog = {
        open: true, title, body, buttons, close() { this.open = false; }, addEventListener() {},
      });
      const walk = nodes => nodes.flatMap(n => n && typeof n === 'object' ? [n, ...walk(n.children || [])] : []);
      openPivotMenu({ view: 'cmp', side: 'both', area: 'rows', pairId: state.layout.rows[0].id, canonical: true }, { builder: true });
      const controls = walk(dialog.body);
      const input = controls.find(n => n['aria-label'] === 'Value filter number');
      const op = controls.find(n => n['aria-label'] === 'Value filter operator');
      const apply = dialog.buttons.find(n => n.children.includes('Apply filter'));
    `);
    await evaluate(ctx, 'apply.onclick()');
    assert.strictEqual(evaluate(ctx, 'dialog.open'), true);
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters.length'), 0);
    assert.match(evaluate(ctx, "controls.find(n => n.role === 'alert').textContent"), /required numeric/);
    evaluate(ctx, "op.value = 'top'; input.value = '1'");
    await evaluate(ctx, 'apply.onclick()');
    assert.strictEqual(evaluate(ctx, 'dialog.open'), false);
    assert.strictEqual(evaluate(ctx, 'state.result'), null);
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters[0].value.first'), 1);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.result.raw.A.main.rows.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.result.raw.B.main.rows.length'), 1);
    assert.match(evaluate(ctx, 'state.result.raw.A.total.dax'), /TOPN\(1/);
  });

  await test('screenshot export: separate physical hierarchies, model filters, compact/full dollars and central Diff % formulas stay aligned', async () => {
    const ctx = context();
    evaluate(ctx, `
      const unit = pair('Unit', [col('Field', 'Field Accountability Unit')],
        [col('Geography - Field Geography', 'Field Geography Area'), col('Segment', 'Field Super Summary Segment')]);
      for (const geo of ['France', 'Germany', 'UK & Ireland'])
        for (const [b, a] of [['SME&C - SMB', 'SMB'], ['SME&C - Corporate', 'SME&C-C'], ['Enterprise', 'Enterprise']])
          unit.valueMap[geo + ' | ' + b] = geo + ' - ' + a;
      state.layout.rows.push(unit);
      const month = pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]);
      month.valueMap = { 'July, 2026': 'FY27 Jul', 'August, 2026': 'FY27 Aug' };
      month.filter = { A: { values: ['FY27 Jul', 'FY27 Aug'], type: 'string' }, B: { values: ['July, 2026', 'August, 2026'], type: 'string' } };
      state.layout.filters = [month];
      state.layout.cols = [pair('Month columns', month.A, month.B)]; state.layout.cols[0].valueMap = month.valueMap;
      state.layout.values.push(pair('Plan', [measure('ACR Plan')], [measure('Azure Consumed Revenue Budget')]));
    `);
    await evaluate(ctx, 'run()');
    const sheet = evaluate(ctx, 'sessionSheets()[0]'), first = dataStart(sheet);
    const header = sheet.cells[first - 1];
    assert.strictEqual(sheet.cells[0][0].fill, 'modelA');
    assert.strictEqual(sheet.cells[0][12].fill, 'modelB');
    assert.strictEqual(sheet.cells[2][0].v, 'Fiscal Month Short');
    assert.strictEqual(sheet.cells[2][12].v, 'Fiscal Month');
    assert.strictEqual(sheet.cells[2][1].v, 'FY27 Jul, FY27 Aug');
    assert.strictEqual(sheet.cells[2][0].b, true);
    assert.ok(!sheet.cells.some((r) => r.some((c) => /Multiple items/.test(c?.v))));
    assert.ok(!sheet.freeze);
    assert.strictEqual(sheet.hideGrid, true);
    assert.strictEqual(header[13].v, 'Field Geography Area');
    assert.strictEqual(header[14].v, 'Field Super Summary Segment');
    assert.strictEqual(header[7].v, 'Diff %: ACR');
    assert.strictEqual(header[7].fill, 'diffHead');
    const rows = json(ctx, 'state.result.cmp.rows');
    rows.forEach((source, i) => {
      const row = sheet.cells[first + i], rn = first + i + 1;
      source.cells.flat().forEach((c, j) => {
        assert.strictEqual(row[2 + j].v, c.a);
        const abs = Math.abs(c.a || 0);
        assert.strictEqual(row[2 + j].f, abs >= 1e9 ? 'dollarB' : abs >= 1e6 ? 'dollarM' : abs >= 1e3 ? 'dollarK' : 'dollar');
        assert.strictEqual(row[15 + j].v, c.b);
        assert.strictEqual(row[15 + j].f, 'dollar');
        assert.strictEqual(row[7 + j].v, c.pct === null ? '' : c.pct / 100);
        assert.strictEqual(row[7 + j].formula, `IF(N(${evaluate(ctx, `colLetter(${15 + j})`)}${rn})=0,"",(N(${evaluate(ctx, `colLetter(${2 + j})`)}${rn})-N(${evaluate(ctx, `colLetter(${15 + j})`)}${rn}))/ABS(N(${evaluate(ctx, `colLetter(${15 + j})`)}${rn})))`);
      });
      assert.strictEqual(row.filter((c) => c?.formula).length, 4);
    });
    assert.ok(sheet.cells.some((r) => r.some((c) => c?.f === 'dollarM')));
    const firstStatus = rows[0].cells[0][0].status;
    assert.strictEqual(sheet.cells[first][7].fill, { ok: 'ok', warn: 'warn', fail: 'fail', onlyA: 'miss', onlyB: 'miss' }[firstStatus]);
    assert.ok(!sheet.cells.flat().some((c) => /^WARNING/.test(c?.v)));
    evaluate(ctx, 'state.result.raw.A.main.truncated = true');
    assert.ok(evaluate(ctx, 'comparisonSheet(state.result)').cells.flat().some((c) => /^WARNING: .* incomplete/.test(c?.v)));
    assert.strictEqual(sheet.cells[first + 1][0].v, '');
    assert.ok(sheet.cells[first + rows.length][0].b);
    const entries = unzip(buildXlsx({ sheets: [sheet] }));
    const styles = entries.get('xl/styles.xml');
    for (const color of ['FFC000', 'E4A1DD', 'C0E6F5', 'FFFF00']) assert.ok(styles.includes(color), color);
    assert.match(styles, /numFmtId="166" formatCode="&quot;\$&quot;0.0,,&quot;M&quot;/);
    assert.match(entries.get('xl/worksheets/sheet1.xml'), /ht="32" customHeight="1"/);
  });

  await test('screenshot export: missing members, empty filters and totals-only grains keep numeric values and block structure', async () => {
    const ctx = context();
    evaluate(ctx, `state.layout.pivotFilters = [{ view: 'A', side: 'A', area: 'rows', pairId: state.layout.rows[0].id,
      fieldKey: fkey(state.layout.rows[0].A[0]), members: [] }]`);
    await evaluate(ctx, 'run()');
    let sheet = evaluate(ctx, 'sessionSheets()[0]');
    assert.strictEqual(sheet.cells[dataStart(sheet)][0].v, '');
    assert.strictEqual(sheet.cells[dataStart(sheet)][1].v, null);
    assert.ok(sheet.cells[dataStart(sheet)][5].v);
    assert.match(sheet.cells[2][1].v, /Members: \(none\)/);
    evaluate(ctx, "state.layout = { ...emptyLayout(), values: state.layout.values }");
    await evaluate(ctx, 'run()');
    sheet = evaluate(ctx, 'sessionSheets()[1]');
    assert.strictEqual(sheet.cells[dataStart(sheet)][0].v, 'Total');
    assert.strictEqual(sheet.cells[dataStart(sheet)][5].v, 'Total');
    const entries = unzip(buildXlsx({ sheets: [sheet] }));
    assert.ok(!entries.get('xl/worksheets/sheet1.xml').includes('<f>N('));
    assert.throws(() => buildXlsx({ sheets: [{ cells: [[1]], rowHeights: [500] }] }), /row heights/);
  });

  await test('connection names: selected database drives A headings immediately, GPSHUBAS uses its short server name', () => {
    const ctx = context();
    evaluate(ctx, "state.sides.A.label = 'Our model'; changeConnection('A', 'catalog', 'p-model')");
    assert.strictEqual(evaluate(ctx, "label('A')"), 'p-model - Source');
    assert.strictEqual(evaluate(ctx, "$('#name-A').value"), 'p-model');
    assert.strictEqual(evaluate(ctx, "$('#name-A').readOnly"), true);
    evaluate(ctx, "changeConnection('A', 'catalog', 'Another semantic model')");
    assert.strictEqual(evaluate(ctx, "label('A')"), 'Another semantic model - Source');
    assert.strictEqual(evaluate(ctx, "connectionLabel('B', { server: 'GPSHUBAS.corp.microsoft.com', label: 'GPSHub' })"), 'GPSHUBAS');
    assert.strictEqual(evaluate(ctx, "connectionLabel('B', { server: 'other-server', label: 'Custom source' })"), 'Custom source');
  });

  await test('member dialog: Top N validates before Generate, uses the selected measure and retains member selection', async () => {
    const ctx = context();
    evaluate(ctx, `
      state.layout.values.push(pair('Plan', [measure('ACR Plan')], [measure('Azure Consumed Revenue Budget')]));
      setSelection(state.layout.rows[0], 'A', state.layout.rows[0].A[0], 'rows',
        { values: ['Arrow Electronics HQ', 'Crayon Group'], type: 'string' });
    `);
    memberDialog(ctx);
    evaluate(ctx, `
      control('Member value filter operator').value = 'top';
      control('Member value filter measure').value = state.layout.values[1].id;
      control('Member value filter number').value = '0';
    `);
    await evaluate(ctx, 'apply.onclick()');
    assert.strictEqual(evaluate(ctx, 'dialog.open'), true);
    assert.match(evaluate(ctx, "controls.find(n => n.role === 'alert').textContent"), /positive whole/);
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters.length'), 0);
    evaluate(ctx, "control('Member value filter number').value = '1'");
    await evaluate(ctx, 'apply.onclick()');
    assert.strictEqual(evaluate(ctx, 'dialog.open'), false);
    assert.strictEqual(evaluate(ctx, 'state.result'), null);
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters[0].value.measureId === state.layout.values[1].id'), true);
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters[0].side'), 'A');
    assert.deepStrictEqual(json(ctx, "state.layout.rows[0].selections.A[fkey(state.layout.rows[0].A[0])].values"),
      ['Arrow Electronics HQ', 'Crayon Group']);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.result.raw.A.main.rows.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.result.raw.B.main.rows.length'), 6);
    assert.match(evaluate(ctx, 'state.result.raw.A.total.dax'), /ACR Plan/);
    const sheet = evaluate(ctx, 'sessionSheets()[0]');
    assert.ok(sheet.cells.flat().some((c) => /\[ACR Plan\] Top N 1/.test(c?.v)));
    assert.ok(!unzip(buildXlsx({ sheets: [sheet] })).get('xl/worksheets/sheet1.xml').includes('<pane'));
  });

  await test('member dialog: failed Bottom N rerun is atomic and retry updates source B only', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, 'const previousResult = state.result; const previousLayout = JSON.stringify(state.layout)');
    memberDialog(ctx, 'B');
    evaluate(ctx, `
      control('Member value filter operator').value = 'bottom';
      control('Member value filter number').value = '1';
      api = async () => { throw new Error('member filter source unavailable'); };
    `);
    await evaluate(ctx, 'apply.onclick()');
    assert.strictEqual(evaluate(ctx, 'dialog.open'), true);
    assert.strictEqual(evaluate(ctx, 'state.result === previousResult'), true);
    assert.strictEqual(evaluate(ctx, 'JSON.stringify(state.layout) === previousLayout'), true);
    assert.match(evaluate(ctx, "controls.find(n => n.role === 'alert').textContent"), /failed/i);
    evaluate(ctx, 'api = demoApi');
    await evaluate(ctx, 'apply.onclick()');
    assert.strictEqual(evaluate(ctx, 'dialog.open'), false);
    assert.strictEqual(evaluate(ctx, 'state.result.raw.B.main.rows.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.result.raw.A.main.rows.length'), 6);
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 1);
  });

  await test('member dialog: No value filter removes Top N but preserves existing label/member predicates and cancel changes nothing', async () => {
    const ctx = context();
    evaluate(ctx, `state.layout.pivotFilters = [{
      view: 'A', side: 'A', area: 'rows', pairId: state.layout.rows[0].id,
      fieldKey: fkey(state.layout.rows[0].A[0]), canonical: false,
      label: { op: 'contains', first: 'Group' }, members: ['Crayon Group'],
      value: { op: 'top', first: 1, measureId: state.layout.values[0].id },
    }]`);
    memberDialog(ctx);
    assert.strictEqual(evaluate(ctx, "control('Member value filter operator').value"), 'top');
    evaluate(ctx, "control('Member value filter operator').value = ''");
    await evaluate(ctx, 'apply.onclick()');
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters[0].value'), null);
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters[0].label.first'), 'Group');
    assert.deepStrictEqual(json(ctx, 'state.layout.pivotFilters[0].members'), ['Crayon Group']);
    evaluate(ctx, `
      const beforeCancel = JSON.stringify(state.layout);
      openValuesDialog(state.layout.rows[0], 'A', state.layout.rows[0].A[0], 'rows');
      walk(dialog.body).find(n => n['aria-label'] === 'Member value filter operator').value = 'bottom';
      dialog.buttons.find(n => n.children.includes('Cancel')).onclick();
    `);
    assert.strictEqual(evaluate(ctx, 'JSON.stringify(state.layout) === beforeCancel'), true);
  });

  await test('legacy naming: saved GPSHub host migrates to GPSHUBAS and database names persist into result/export snapshots', async () => {
    const ctx = context();
    evaluate(ctx, `
      const saved = structuredClone(snapshot());
      saved.sides.A.label = 'Our model'; saved.sides.A.catalog = 'p-model';
      saved.sides.B.label = 'GPSHub'; saved.sides.B.server = 'GPSHUBAS.corp.microsoft.com'; saved.sides.B.catalog = 'GPSHUB';
      applySnapshot(saved);
      api = (url, body) => demoApi(url, { ...body, conn: { ...body.conn,
        server: body.conn.server === 'GPSHUBAS' ? 'demo:gpshub' : body.conn.server } });
    `);
    assert.strictEqual(evaluate(ctx, 'snapshot().sides.B.server'), 'GPSHUBAS');
    assert.strictEqual(evaluate(ctx, "label('B')"), 'GPSHUBAS - Target');
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.result.conn.A.label'), 'p-model - Source');
    assert.strictEqual(evaluate(ctx, 'state.result.conn.B.label'), 'GPSHUBAS - Target');
    evaluate(ctx, "state.sides.A.catalog = 'Changed after run'");
    const sheet = evaluate(ctx, 'sessionSheets()[0]');
    assert.strictEqual(sheet.cells[0][0].v, 'p-model - Source');
    assert.ok(sheet.cells[0].some((c) => c?.v === 'GPSHUBAS - Target'));
    assert.ok(!sheet.cells.flat().some((c) => c?.v === 'Our model'));
  });

  await test('sections: each Add creates a separate named section, so Segment then Geo coexist with their own grain, filters and results', async () => {
    const ctx = context();
    evaluate(ctx, `
      state.layout.rows[0].label = 'Segment';
      state.layout.filters = [Object.assign(pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]),
        { filter: { A: { values: ['FY27 Jul'], type: 'string' }, B: { values: ['July, 2026'], type: 'string' } } })];
    `);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'defaultSectionName(state.result.layout)'), 'Segment');
    assert.strictEqual(evaluate(ctx, "saveResultAsSection('Sub Segment')"), true);
    evaluate(ctx, 'const segmentId = state.sections[0].id');
    evaluate(ctx, `
      state.layout.rows = [pair('Geo', [col('Field', 'Field Accountability Unit')], [col('Geography - Field Geography', 'Field Geography Area')])];
      state.layout.filters[0].filter.A.values = ['FY27 Aug'];
      state.layout.filters[0].filter.B.values = ['August, 2026'];
    `);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, "saveResultAsSection('Sub Segment')"), false);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /already exists/);
    assert.strictEqual(evaluate(ctx, "saveResultAsSection('Geo')"), true);
    assert.strictEqual(evaluate(ctx, 'state.sections.length'), 2);
    assert.deepStrictEqual(json(ctx, 'state.sections.map(s => s.name)'), ['Sub Segment', 'Geo']);
    assert.strictEqual(evaluate(ctx, 'state.sections[0].id === segmentId'), true);
    assert.strictEqual(evaluate(ctx, "state.sections[0].layout.rows[0].label"), 'Segment');
    assert.strictEqual(evaluate(ctx, "state.sections[1].layout.rows[0].label"), 'Geo');
    assert.deepStrictEqual(json(ctx, 'state.sections[0].layout.filters[0].filter.A.values'), ['FY27 Jul']);
    assert.deepStrictEqual(json(ctx, 'state.sections[1].layout.filters[0].filter.A.values'), ['FY27 Aug']);
    assert.notStrictEqual(evaluate(ctx, 'grainKey(state.sections[0].layout)'), evaluate(ctx, 'grainKey(state.sections[1].layout)'));
    assert.ok(evaluate(ctx, 'state.sections[0].result.cmp.summary.rows') >= 1);
    const sheets = evaluate(ctx, 'sectionSheets()');
    assert.deepStrictEqual(Array.from(sheets, (s) => s.name), ['Sub Segment', 'Geo']);
    assert.strictEqual(evaluate(ctx, 'sectionSheets(segmentId).length'), 1);
    const entries = unzip(buildXlsx({ sheets }));
    assert.strictEqual([...entries.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).length, 2);
    assert.match(entries.get('xl/workbook.xml'), /name="Sub Segment"/);
    assert.match(entries.get('xl/workbook.xml'), /name="Geo"/);
    assert.throws(() => evaluate(ctx, "sectionSheets('missing')"), /not found/);
    evaluate(ctx, 'openSection(segmentId)');
    assert.strictEqual(evaluate(ctx, 'state.layout.rows[0].label'), 'Segment');
    assert.strictEqual(evaluate(ctx, "state.result.layout.rows[0].label"), 'Segment');
    assert.strictEqual(evaluate(ctx, 'state.layout !== state.sections[0].layout'), true);
  });

  await test('sections: Update replaces only the opened section, refuses a different grain, and Clear keeps saved sections', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, "saveResultAsSection('Partners'); const firstId = state.sections[0].id");
    evaluate(ctx, `
      state.layout.rows = [pair('Geo', [col('Field', 'Field Accountability Unit')], [col('Geography - Field Geography', 'Field Geography Area')])];
    `);
    await evaluate(ctx, 'run()');
    evaluate(ctx, "saveResultAsSection('Geo'); const secondId = state.sections[1].id; const geoTotal = state.sections[1].result.raw.A.total.rows[0][0]");
    evaluate(ctx, 'openSection(firstId)');
    assert.strictEqual(evaluate(ctx, 'state.sourceId === firstId'), true);
    evaluate(ctx, `
      const firstTotal = state.sections[0].result.raw.A.total.rows[0][0];
      setSelection(state.layout.rows[0], 'A', state.layout.rows[0].A[0], 'rows', { values: ['Arrow Electronics HQ'], type: 'string' });
    `);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.sections[0].result.raw.A.main.rows.length'), 6);
    assert.strictEqual(evaluate(ctx, 'updateLinkedSection()'), true);
    assert.strictEqual(evaluate(ctx, 'state.sections[0].result.raw.A.main.rows.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.sections[1].result.raw.A.total.rows[0][0] === geoTotal'), true);
    assert.strictEqual(evaluate(ctx, 'state.sections.length'), 2);
    evaluate(ctx, `
      state.layout.rows = [pair('Geo', [col('Field', 'Field Accountability Unit')], [col('Geography - Field Geography', 'Field Geography Area')])];
    `);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'updateLinkedSection()'), false);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /different grain/);
    assert.strictEqual(evaluate(ctx, 'state.sections[0].layout.rows[0].label'), 'Partner');
    evaluate(ctx, 'clearLayout()');
    assert.strictEqual(evaluate(ctx, 'state.layout.values.length'), 0);
    assert.strictEqual(evaluate(ctx, 'state.sourceId'), null);
    assert.strictEqual(evaluate(ctx, 'sectionSheets().length'), 2);
  });

  await test('sections: names are unique, rename/remove are safe, and a pending run cannot change saved sections', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, "saveResultAsSection('Field Geo'); const firstId = state.sections[0].id");
    assert.strictEqual(evaluate(ctx, "saveResultAsSection('  ')"), false);
    evaluate(ctx, 'state.layout.rows[0].label = "Segment"');
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, "saveResultAsSection('field geo')"), false);
    assert.strictEqual(evaluate(ctx, "saveResultAsSection('Segment')"), true);
    evaluate(ctx, 'const secondId = state.sections[1].id');
    assert.strictEqual(evaluate(ctx, "renameSection(secondId, 'field geo')"), false);
    assert.strictEqual(evaluate(ctx, "renameSection(secondId, 'Segment 2')"), true);
    evaluate(ctx, `
      const pending = [];
      api = (url, body) => new Promise(resolve => pending.push(() => demoApi(url, body).then(resolve)));
      const pendingRun = run();
    `);
    assert.strictEqual(evaluate(ctx, 'openSection(firstId)'), false);
    assert.strictEqual(evaluate(ctx, 'removeSection(secondId)'), false);
    assert.strictEqual(evaluate(ctx, 'addResultToSection()'), false);
    evaluate(ctx, 'pending.forEach(resolve => resolve())');
    await evaluate(ctx, 'pendingRun');
    assert.strictEqual(evaluate(ctx, 'state.sections.length'), 2);
    assert.strictEqual(evaluate(ctx, 'removeSection(secondId)'), true);
    assert.strictEqual(evaluate(ctx, 'state.sections.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.sourceId'), null);
    assert.strictEqual(evaluate(ctx, 'removeSection(firstId)'), true);
    assert.strictEqual(evaluate(ctx, 'state.sections.length'), 0);
    assert.strictEqual(evaluate(ctx, 'saveResultAsSection("Again")'), true);
  });

  await test('configuration JSON: roundtrip working pivot and all sections without results/tokens; next-month edits stay local to their section', async () => {
    const ctx = context();
    evaluate(ctx, `
      const month = pair('Fiscal Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]);
      month.filter = { A: { values: ['FY27 Jul'], type: 'string' }, B: { values: ['July, 2026'], type: 'string' } };
      month.valueMap = { 'July, 2026': 'FY27 Jul', 'August, 2026': 'FY27 Aug' };
      state.layout.filters = [month];
      state.layout.pivotFilters = [{ view: 'cmp', side: 'both', area: 'rows', pairId: state.layout.rows[0].id,
        canonical: true, value: { op: 'top', first: 2, measureId: state.layout.values[0].id } }];
      state.layout.pivotSort = [{ view: 'cmp', side: 'both', area: 'rows', pairId: state.layout.rows[0].id,
        canonical: true, kind: 'label', direction: 'asc' }];
    `);
    await evaluate(ctx, 'run()');
    evaluate(ctx, `
      saveResultAsSection('Segment'); const segmentId = state.sections[0].id;
      state.layout.rows[0].label = 'Geo';
      saveResultAsSection('Geo'); const geoId = state.sections[1].id;
      state.sides.A.token = 'secret-token';
      const saved = structuredClone(snapshot()); const encoded = JSON.stringify(saved);
    `);
    assert.strictEqual(evaluate(ctx, 'saved.version'), 3);
    assert.strictEqual(evaluate(ctx, 'saved.sections.length'), 2);
    for (const word of ['secret-token', '"result"', '"raw"', '"token"']) assert.ok(!evaluate(ctx, 'encoded').includes(word));
    evaluate(ctx, 'applySnapshot(JSON.parse(encoded))');
    assert.strictEqual(evaluate(ctx, 'state.sourceId === geoId'), true);
    assert.deepStrictEqual(json(ctx, 'state.sections.map(s => s.name)'), ['Segment', 'Geo']);
    assert.strictEqual(evaluate(ctx, 'state.sections.every(s => !s.result)'), true);
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 0);
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotSort.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters[0].value.first'), 2);
    evaluate(ctx, 'openSection(segmentId)');
    evaluate(ctx, `
      state.layout.filters[0].filter.A.values = ['FY27 Aug'];
      state.layout.filters[0].filter.B.values = ['August, 2026'];
    `);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'updateLinkedSection()'), true);
    assert.deepStrictEqual(json(ctx, 'state.sections[0].layout.filters[0].filter.A.values'), ['FY27 Aug']);
    assert.deepStrictEqual(json(ctx, 'state.sections[1].layout.filters[0].filter.A.values'), ['FY27 Jul']);
    assert.strictEqual(evaluate(ctx, 'state.sections[1].result'), null);
    assert.deepStrictEqual(json(ctx, 'snapshot().sections[0].layout.filters[0].valueMap'),
      { 'July, 2026': 'FY27 Jul', 'August, 2026': 'FY27 Aug' });
    assert.strictEqual(evaluate(ctx, 'sectionSheets().length'), 1);
  });

  await test('configuration JSON: legacy import works and malformed projects cannot partially overwrite working state', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, `
      saveResultAsSection('Partners');
      const original = JSON.stringify(snapshot()); const originalResult = state.result;
      const bad = structuredClone(snapshot()); bad.sections.push(structuredClone(bad.sections[0]));
    `);
    assert.throws(() => evaluate(ctx, 'applySnapshot(bad)'), /Duplicate section/);
    assert.strictEqual(evaluate(ctx, 'JSON.stringify(snapshot()) === original'), true);
    assert.strictEqual(evaluate(ctx, 'state.result === originalResult'), true);
    evaluate(ctx, `
      const invalid = structuredClone(snapshot());
      invalid.sections[0].layout.pivotFilters = [{ view: 'cmp', side: 'both', area: 'rows', pairId: 'missing' }];
    `);
    assert.throws(() => evaluate(ctx, 'applySnapshot(invalid)'), /removed field/);
    evaluate(ctx, 'invalid.sections[0].layout.pivotFilters = []; invalid.sourceId = "missing"');
    assert.throws(() => evaluate(ctx, 'applySnapshot(invalid)'), /Linked section/);
    evaluate(ctx, 'invalid.sourceId = null; invalid.opts.maxRows = -1');
    assert.throws(() => evaluate(ctx, 'applySnapshot(invalid)'), /tolerances or Max rows/);
    evaluate(ctx, 'invalid.version = 99');
    assert.throws(() => evaluate(ctx, 'applySnapshot(invalid)'), /Unsupported configuration/);
    assert.strictEqual(evaluate(ctx, 'state.result === originalResult'), true);
    evaluate(ctx, `
      const legacy = { version: 1, sides: snapshot().sides, layout: state.layout, opts: state.opts };
      applySnapshot(legacy);
    `);
    assert.strictEqual(evaluate(ctx, 'state.sections.length'), 0);
    assert.strictEqual(evaluate(ctx, 'state.layout.rows[0].label'), 'Partner');
    assert.strictEqual(evaluate(ctx, 'state.result'), null);
    assert.strictEqual(evaluate(ctx, 'snapshot().version'), 3);
    evaluate(ctx, `
      const v2 = { version: 2, sides: snapshot().sides, activeSectionId: 's2', sections: [
        { id: 's1', name: 'Field Geography', layout: emptyLayout(), opts: { ...DEFAULT_OPTS } },
        { id: 's2', name: 'Segment', layout: state.layout, opts: state.opts },
      ] };
      applySnapshot(v2);
    `);
    assert.deepStrictEqual(json(ctx, 'state.sections.map(s => s.name)'), ['Field Geography', 'Segment']);
    assert.strictEqual(evaluate(ctx, "state.sourceId"), 's2');
    assert.strictEqual(evaluate(ctx, 'state.layout.rows[0].label'), 'Partner');
    assert.strictEqual(evaluate(ctx, 'state.layout !== state.sections[1].layout'), true);
  });

  await test('sections: changing shared connections clears every section result, but keeps saved section settings', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, "saveResultAsSection('Segment'); state.layout.rows[0].label = 'Geo'");
    await evaluate(ctx, 'run()');
    evaluate(ctx, "saveResultAsSection('Geo')");
    assert.strictEqual(evaluate(ctx, 'sectionSheets().length'), 2);
    evaluate(ctx, "changeConnection('A', 'catalog', 'Next model')");
    assert.strictEqual(evaluate(ctx, 'sectionSheets().length'), 0);
    assert.strictEqual(evaluate(ctx, 'state.sections.length'), 2);
    assert.strictEqual(evaluate(ctx, 'state.sections.every(s => s.layout.values.length === 1)'), true);
    assert.strictEqual(evaluate(ctx, 'state.sides.A.schema'), null);
  });

  await test('BIM parser: imports visible schema and DAX metadata, never partitions, data sources, roles or embedded credentials', () => {
    const Config = require('../public/configuration');
    const input = {
      name: 'CAIP schema', dataSources: [{ connectionString: 'secret-connection-string' }],
      model: { tables: [
        { name: 'Partner', columns: [{ name: 'Name' }, { name: 'Hidden', isHidden: true }, { name: 'RowNumber', type: 'rowNumber' }],
          partitions: [{ source: { expression: 'secret-partition' } }],
          measures: [{ name: 'ACR', expression: ['SUM(Fact[Revenue])', '+ 0'], description: 'Actual revenue',
            formatString: '$#,0', displayFolder: 'Revenue' }, { name: 'Internal', isHidden: true }] },
        { name: 'Hidden table', isHidden: true, columns: [{ name: 'Secret column' }] },
      ], roles: [{ name: 'secret-role' }] },
    };
    const schema = Config.parseBim(input);
    assert.deepStrictEqual(schema.tables, [{ name: 'Partner', columns: ['Name'] }]);
    assert.strictEqual(schema.measures[0].expression, 'SUM(Fact[Revenue])\n+ 0');
    assert.strictEqual(schema.measures[0].folder, 'Revenue');
    assert.strictEqual(schema.measures[0].formatString, '$#,0');
    const multiline = Config.parseBim({ model: { tables: [{ name: 'T', columns: [{ name: 'X' }],
      measures: [{ name: 'M', expression: 'SUM(T[X])', description: ['Line 1', 'Line 2'], formatString: ['0', '.00'], displayFolder: ['A', 'B'] }] }] } });
    assert.strictEqual(multiline.measures[0].description, 'Line 1\nLine 2');
    assert.strictEqual(multiline.measures[0].formatString, '0\n.00');
    assert.strictEqual(multiline.measures[0].folder, 'A\nB');
    assert.throws(() => Config.parseBim({ model: { tables: [{ name: 'T', measures: [{ name: 'M', description: [1] }] }] } }), /description/);
     const encoded = JSON.stringify(schema);
    for (const value of ['secret-', 'partitions', 'dataSources', 'roles']) assert.ok(!encoded.includes(value));
    assert.throws(() => Config.parseBim({}), /BIM model/);
    assert.throws(() => Config.parseBim({ model: { tables: [] } }), /no usable/);
    assert.throws(() => Config.parseBim({ model: { tables: [{ name: 'T', columns: [{ name: 'X' }, { name: 'x' }] }] } }), /Duplicate column/);
    assert.throws(() => Config.parseBim({ model: { tables: [{ name: 'T', measures: [{ name: 'M', expression: {} }] }] } }), /expression/);
  });

  await test('BIM upload: either source loads local metadata and persists it while validation and member values still call the source', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, `
      const calls = [];
      const bim = { name: 'BIM schema', model: { tables: [
        { name: 'Partner', columns: [{ name: 'PartnerOne Name' }], measures: [{ name: 'ACR', expression: 'SUM(Fact[Amount])' }] },
      ] } };
      api = async (url, body) => { calls.push({ url, server: body.conn.server }); return demoApi(url, body); };
      const file = { name: 'model.bim', size: 100, text: async () => JSON.stringify(bim) };
    `);
    assert.strictEqual(await evaluate(ctx, "loadBimFile('A', file)"), true);
    assert.strictEqual(evaluate(ctx, 'calls.length'), 0);
    assert.strictEqual(evaluate(ctx, 'state.exports.size'), 0);
    assert.strictEqual(evaluate(ctx, 'sectionSheets().length'), 0);
    assert.strictEqual(evaluate(ctx, "findField('A', 'measure', 'Partner', 'ACR').name"), 'ACR');
    assert.strictEqual(evaluate(ctx, 'state.layout.rows.length'), 1);
    await evaluate(ctx, 'run()');
    assert.strictEqual(evaluate(ctx, 'state.result.raw.A.main.rows.length'), 6);
    assert.strictEqual(evaluate(ctx, "calls.some(c => c.url === '/api/pivot' && c.server === 'demo:ours')"), true);
    evaluate(ctx, 'const saved = structuredClone(snapshot()); applySnapshot(saved)');
    assert.strictEqual(evaluate(ctx, "state.sides.A.bim.name"), 'model.bim');
    assert.strictEqual(evaluate(ctx, 'state.sides.A.schema.measures[0].expression'), 'SUM(Fact[Amount])');
    assert.strictEqual(evaluate(ctx, "findField('A', 'column', 'Partner', 'PartnerOne Name').name"), 'PartnerOne Name');
    assert.strictEqual(evaluate(ctx, 'state.result'), null);
    evaluate(ctx, `
      const bimB = { model: { tables: [{ name: 'Reporting PartnerOne', columns: [{ name: 'PartnerOne Name' }],
        measures: [{ name: 'Azure Consumed Revenue Actual', expression: 'SUM(Fact[Amount])' }] }] } };
    `);
    assert.strictEqual(await evaluate(ctx, "loadBimFile('B', { name: 'gpshub.bim', text: async () => JSON.stringify(bimB) })"), true);
    assert.strictEqual(evaluate(ctx, "findField('B', 'measure', 'Reporting PartnerOne', 'Azure Consumed Revenue Actual').name"), 'Azure Consumed Revenue Actual');
    await evaluate(ctx, 'run()');
    evaluate(ctx, "saveResultAsSection('BIM validated')");
    assert.strictEqual(evaluate(ctx, 'sectionSheets().length'), 1);
  });

  await test('BIM import: malformed, oversized and mismatched metadata fail explicitly without replacing valid results', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, 'const before = state.result; const beforeSchema = state.sides.A.schema');
    assert.strictEqual(await evaluate(ctx, "loadBimFile('A', { name: 'invalid.bim', text: async () => '{bad' })"), false);
    assert.strictEqual(await evaluate(ctx, "loadBimFile('A', { size: 26 * 1024 * 1024, text: async () => '' })"), false);
    assert.strictEqual(evaluate(ctx, 'state.result === before && state.sides.A.schema === beforeSchema'), true);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /25 MB/);
    await evaluate(ctx, `loadBimFile('A', { name: 'other.bim', text: async () => JSON.stringify({
      model: { tables: [{ name: 'Other', columns: [{ name: 'Other field' }] }] }
    }) })`);
    assert.ok(evaluate(ctx, 'preflight().some(e => e.includes("not present in the imported BIM"))'));
    evaluate(ctx, "state.sides.A.server = ''; state.sides.A.catalog = ''");
    assert.ok(evaluate(ctx, 'preflight().some(e => e.includes("Enter a server"))'));
    assert.strictEqual(evaluate(ctx, 'state.layout.values.length'), 1);
  });

  await test('areas: fields are removed per model, moved between areas per model, and Clear can target one model or the whole area', async () => {
    const ctx = context();
    evaluate(ctx, `
      const aMonth = col('Date', 'Fiscal Month Short'), bMonth = col('Date', 'Fiscal Month');
      const month = Object.assign(pair('Month', [aMonth], [bMonth]), {
        filter: { A: { values: ['FY27 Jul'], type: 'string' }, B: { values: ['July, 2026'], type: 'string' } } });
      state.layout.filters = [month];
      state.layout.pivotFilters = [{ view: 'cmp', side: 'both', area: 'rows', pairId: state.layout.rows[0].id,
        canonical: true, value: { op: 'top', first: 2, measureId: state.layout.values[0].id } }];
    `);
    evaluate(ctx, "removeSideField('filters', month, 'A', aMonth)");
    assert.strictEqual(evaluate(ctx, 'month.A.length'), 0);
    assert.strictEqual(evaluate(ctx, 'month.B[0].name'), 'Fiscal Month');
    assert.deepStrictEqual(json(ctx, 'month.filter.B.values'), ['July, 2026']);
    assert.deepStrictEqual(json(ctx, 'month.filter.A.values'), []);
    assert.strictEqual(evaluate(ctx, 'state.layout.rows.length + state.layout.values.length'), 2);
    assert.strictEqual(evaluate(ctx, 'state.layout.pivotFilters.length'), 1);
    evaluate(ctx, "removeSideField('filters', month, 'B', bMonth)");
    assert.strictEqual(evaluate(ctx, 'state.layout.filters.length'), 0);

    evaluate(ctx, `
      const aName = col('Partner', 'PartnerOne Name'), bName = col('Reporting PartnerOne', 'PartnerOne Name');
      state.layout.rows = [];
      const mover = Object.assign(pair('Partner', [aName], [bName]), {
        filter: { A: { values: ['Arrow Electronics HQ'], type: 'string' }, B: { values: ['Arrow Electronics HQ'], type: 'string' } } });
      state.layout.filters = [mover];
    `);
    assert.strictEqual(evaluate(ctx, "moveField({ area: 'filters', pairId: mover.id, side: 'A', fieldKey: fkey(aName) }, 'rows')"), true);
    assert.strictEqual(evaluate(ctx, 'state.layout.rows.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.layout.rows[0].A[0].name + "/" + state.layout.rows[0].B.length'), 'PartnerOne Name/0');
    assert.strictEqual(evaluate(ctx, 'mover.A.length + "/" + mover.B.length'), '0/1');
    assert.deepStrictEqual(json(ctx, 'Object.values(state.layout.rows[0].selections.A)[0].values'), ['Arrow Electronics HQ']);
    assert.deepStrictEqual(json(ctx, 'mover.filter.B.values'), ['Arrow Electronics HQ']);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /only/);
    assert.strictEqual(evaluate(ctx, "moveField({ area: 'filters', pairId: mover.id, side: 'B', fieldKey: fkey(bName) }, 'rows')"), true);
    assert.strictEqual(evaluate(ctx, 'state.layout.filters.length'), 0);
    assert.strictEqual(evaluate(ctx, 'state.layout.rows.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.layout.rows[0].B[0].name + "/" + state.layout.rows[0].auto.B'), 'PartnerOne Name/true');
    assert.deepStrictEqual(json(ctx, 'Object.values(state.layout.rows[0].selections.B)[0].values'), ['Arrow Electronics HQ']);
    assert.deepStrictEqual(json(ctx, 'preflight()'), []);

    evaluate(ctx, "const rowPair = state.layout.rows[0]; moveField({ area: 'rows', pairId: rowPair.id, side: 'A', fieldKey: fkey(aName) }, 'filters')");
    assert.strictEqual(evaluate(ctx, 'state.layout.rows[0].A.length + "/" + state.layout.rows[0].B.length'), '0/1');
    assert.deepStrictEqual(json(ctx, 'state.layout.filters[0].filter.A.values'), ['Arrow Electronics HQ']);
    assert.ok(evaluate(ctx, 'preflight().some(e => e.includes("no field for"))'));

    evaluate(ctx, "const before = JSON.stringify(state.layout)");
    assert.strictEqual(evaluate(ctx, "moveField({ area: 'values', pairId: state.layout.values[0].id, side: 'A', fieldKey: fkey(state.layout.values[0].A[0]) }, 'rows')"), false);
    assert.strictEqual(evaluate(ctx, 'JSON.stringify(state.layout) === before'), true);
    assert.strictEqual(evaluate(ctx, "moveField({ area: 'rows', pairId: rowPair.id, side: 'B', fieldKey: fkey(bName) }, 'values')"), false);
    assert.strictEqual(evaluate(ctx, 'JSON.stringify(state.layout) === before'), true);

    evaluate(ctx, "clearArea(AREAS.find((a) => a.id === 'values'), 'A')");
    assert.strictEqual(evaluate(ctx, 'state.layout.values[0].A.length + "/" + state.layout.values[0].B.length'), '0/1');
    evaluate(ctx, "clearArea(AREAS.find((a) => a.id === 'values'), 'B')");
    assert.strictEqual(evaluate(ctx, 'state.layout.values.length'), 0);
    evaluate(ctx, "clearArea(AREAS.find((a) => a.id === 'rows')); clearArea(AREAS.find((a) => a.id === 'filters'))");
    assert.strictEqual(evaluate(ctx, 'state.layout.rows.length + state.layout.filters.length'), 0);
  });

  await test('connections: one active connection per model (live server or BIM file); Disconnect re-enables both options', async () => {
    const ctx = context();
    evaluate(ctx, `
      const calls = [];
      state.sides.A.schema = null; state.sides.A.index = null;
      api = async (url, body) => {
        calls.push(url);
        if (url === '/api/connect') return { auth: 'demo', catalogs: [] };
        if (url === '/api/schema') return demo.schema(body.conn.server);
        return demoApi(url, body);
      };
      const bimFile = { name: 'caip.bim', text: async () => JSON.stringify({ model: { tables: [
        { name: 'Partner', columns: [{ name: 'PartnerOne Name' }], measures: [{ name: 'ACR', expression: '1' }] }] } }) };
    `);
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'none');
    await evaluate(ctx, "connectSide('A')");
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'live');
    assert.strictEqual(evaluate(ctx, "connectionMode('B')"), 'none');
    assert.strictEqual(await evaluate(ctx, 'loadBimFile("A", bimFile)'), false);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /Disconnect the live server/);
    assert.strictEqual(evaluate(ctx, 'state.sides.A.bim'), null);
    evaluate(ctx, 'const layoutBefore = JSON.stringify(state.layout)');
    evaluate(ctx, "disconnectSide('A')");
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'none');
    assert.strictEqual(evaluate(ctx, 'state.sides.A.schema'), null);
    assert.strictEqual(evaluate(ctx, 'JSON.stringify(state.layout) === layoutBefore'), true);

    assert.strictEqual(await evaluate(ctx, 'loadBimFile("A", bimFile)'), true);
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'bim');
    evaluate(ctx, 'calls.length = 0');
    await evaluate(ctx, "connectSide('A')");
    await evaluate(ctx, "loadSchema('A', true)");
    assert.strictEqual(evaluate(ctx, 'calls.length'), 0);
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'bim');
    await evaluate(ctx, "connectSide('B')");
    assert.strictEqual(evaluate(ctx, "connectionMode('B')"), 'live');
    assert.strictEqual(await evaluate(ctx, 'loadBimFile("A", bimFile)'), false);
    evaluate(ctx, "changeConnection('A', 'server', 'demo:other')");
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'bim');
    assert.strictEqual(evaluate(ctx, 'state.sides.A.schema.measures.length'), 1);

    evaluate(ctx, "disconnectSide('A')");
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'none');
    assert.strictEqual(evaluate(ctx, "connectionMode('B')"), 'live');
    evaluate(ctx, "state.sides.A.server = 'demo:ours'");
    await evaluate(ctx, "connectSide('A')");
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'live');
    evaluate(ctx, "changeConnection('A', 'catalog', 'Another model')");
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'live');
    evaluate(ctx, "changeConnection('A', 'server', 'demo:elsewhere')");
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'none');
  });

  await test('areas: moving or adding a field never creates a duplicate entry for the same model', async () => {
    const ctx = context();
    evaluate(ctx, `
      const aName = col('Partner', 'PartnerOne Name'), bName = col('Reporting PartnerOne', 'PartnerOne Name');
      const filterPair = Object.assign(pair('Partner', [aName], [bName]), {
        filter: { A: { values: ['Arrow Electronics HQ'], type: 'string' }, B: { values: ['Arrow Electronics HQ'], type: 'string' } } });
      state.layout.filters = [filterPair];
      state.layout.rows = [pair('Partner', [aName], [bName])];
      const rowId = state.layout.rows[0].id;
      const count = (area, side, f) => state.layout[area].filter((p) => p[side].some((x) => fkey(x) === fkey(f))).length;
    `);
    evaluate(ctx, "removeSideField('filters', filterPair, 'B', bName)");
    assert.strictEqual(evaluate(ctx, "count('filters', 'A', aName) + '/' + count('filters', 'B', bName)"), '1/0');
    evaluate(ctx, "moveField({ area: 'rows', pairId: rowId, side: 'A', fieldKey: fkey(aName) }, 'filters')");
    assert.strictEqual(evaluate(ctx, "count('filters', 'A', aName)"), 1);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /already in filters/);
    assert.deepStrictEqual(json(ctx, 'filterPair.filter.A.values'), ['Arrow Electronics HQ']);
    evaluate(ctx, "moveField({ area: 'rows', pairId: rowId, side: 'B', fieldKey: fkey(bName) }, 'filters')");
    assert.strictEqual(evaluate(ctx, "count('filters', 'A', aName) + '/' + count('filters', 'B', bName)"), '1/1');
    assert.strictEqual(evaluate(ctx, 'state.layout.filters.length'), 1);
    assert.strictEqual(evaluate(ctx, 'state.layout.rows.length'), 0);

    evaluate(ctx, "addField('A', aName, 'filters'); addField('B', bName, 'filters')");
    assert.strictEqual(evaluate(ctx, "count('filters', 'A', aName) + '/' + count('filters', 'B', bName)"), '1/1');
    assert.match(evaluate(ctx, 'messages.at(-1)'), /already in filters/);

    evaluate(ctx, "removeSideField('filters', filterPair, 'B', bName); addField('B', bName, 'filters')");
    assert.strictEqual(evaluate(ctx, 'state.layout.filters.length'), 1);
    assert.strictEqual(evaluate(ctx, "count('filters', 'B', bName)"), 1);
    assert.strictEqual(evaluate(ctx, 'state.layout.filters[0].A.length + "/" + state.layout.filters[0].B.length'), '1/1');
  });

  await test('months: sections are grouped by Fiscal Month, can keep the old month and add a new one, and export per month', async () => {
    const ctx = context();
    assert.strictEqual(evaluate(ctx, "monthOrder('Aug-2026') < monthOrder('Sep-2026')"), true);
    assert.strictEqual(evaluate(ctx, "monthOrder('FY27 Jul') < monthOrder('FY27 Aug')"), true);
    assert.strictEqual(evaluate(ctx, "monthOrder('August, 2026') < monthOrder('September, 2026')"), true);
    assert.strictEqual(evaluate(ctx, "monthOrder('Dec-2025') < monthOrder('Jan-2026')"), true);
    assert.strictEqual(evaluate(ctx, "monthOrder('nothing here')"), null);
    evaluate(ctx, `
      const month = Object.assign(pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]), {
        filter: { A: { values: ['FY27 Aug'], type: 'string' }, B: { values: ['August, 2026'], type: 'string' } },
        valueMap: { 'August, 2026': 'FY27 Aug', 'July, 2026': 'FY27 Jul' } });
      state.layout.filters = [month];
      state.layout.rows[0].label = 'Segment';
    `);
    await evaluate(ctx, 'run()');
    evaluate(ctx, `
      saveResultAsSection('Segment');
      state.layout.rows = [pair('Geo', [col('Field', 'Field Accountability Unit')], [col('Geography - Field Geography', 'Field Geography Area')])];
    `);
    await evaluate(ctx, 'run()');
    evaluate(ctx, "saveResultAsSection('Geo'); const originalIds = state.sections.map((s) => s.id)");
    assert.deepStrictEqual(json(ctx, 'sectionMonthGroups().map((g) => [g.month, g.sections.length])'), [['FY27 Aug', 2]]);

    const updates = [{ side: 'A', table: 'Date', column: 'Fiscal Month Short', values: ['FY27 Jul'] },
      { side: 'B', table: 'Date', column: 'Fiscal Month', values: ['July, 2026'] }];
    evaluate(ctx, `const updates = ${JSON.stringify(updates)}; const created = createMonthCopies(originalIds, updates)`);
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => s.name)'), ['Segment', 'Geo', 'Segment · FY27 Jul', 'Geo · FY27 Jul']);
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => s.layout.filters[0].filter.A.values[0])'), ['FY27 Aug', 'FY27 Aug', 'FY27 Jul', 'FY27 Jul']);
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => !!s.result)'), [true, true, false, false]);
    assert.deepStrictEqual(json(ctx, 'sectionMonthGroups().map((g) => [g.month, g.sections.map((s) => s.name)])'),
      [['FY27 Jul', ['Segment · FY27 Jul', 'Geo · FY27 Jul']], ['FY27 Aug', ['Segment', 'Geo']]]);

    const done = await evaluate(ctx, 'generateSections({ ids: created })');
    assert.strictEqual(done.ok, 2);
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => !!s.result)'), [true, true, true, true]);
    assert.ok(evaluate(ctx, 'state.sections[2].result.raw.A.main.dax').includes('FY27 Jul'));
    assert.ok(evaluate(ctx, 'state.sections[0].result.raw.A.main.dax').includes('FY27 Aug'));

    evaluate(ctx, "monthState.scope = 'month:FY27 Jul'");
    assert.deepStrictEqual(json(ctx, 'scopeIds().length'), 2);
    evaluate(ctx, "monthState.scope = 'section:' + originalIds[0]");
    assert.deepStrictEqual(json(ctx, 'scopeIds()'), [evaluate(ctx, 'originalIds[0]')]);
    evaluate(ctx, "monthState.scope = 'all'");
    assert.strictEqual(evaluate(ctx, 'scopeIds()'), null);

    evaluate(ctx, `
      const sent = []; downloadExcel = async (sheets, result, suffix) => sent.push({ names: sheets.map((s) => s.name), suffix });
      const julIds = sectionMonthGroups()[0].sections.map((s) => s.id);
    `);
    await evaluate(ctx, "exportSectionSet(julIds, 'Month_FY27 Jul')");
    assert.deepStrictEqual(json(ctx, 'sent'), [{ names: ['Segment · FY27 Jul', 'Geo · FY27 Jul'], suffix: 'Month_FY27 Jul' }]);
    evaluate(ctx, 'state.sections.forEach((s) => { if (julIds.includes(s.id)) s.result = null; })');
    await evaluate(ctx, "exportSectionSet(julIds, 'x')");
    assert.match(evaluate(ctx, 'messages.at(-1)'), /None of these sections has a result/);

    await evaluate(ctx, 'generateIds(julIds)');
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => !!s.result)'), [true, true, true, true]);
    evaluate(ctx, "state.sections.forEach((s) => { s.layout.filters = []; })");
    assert.deepStrictEqual(json(ctx, 'sectionMonthGroups().map((g) => g.month)'), ['']);
  });

  await test('generate all: every imported section is regenerated with the new month, keeping all other settings, and failures stay isolated', async () => {
    const ctx = context();
    evaluate(ctx, `
      const month = Object.assign(pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]), {
        filter: { A: { values: ['FY27 Jul'], type: 'string' }, B: { values: ['July, 2026'], type: 'string' } } });
      state.layout.filters = [month];
      state.layout.rows[0].label = 'Segment';
    `);
    await evaluate(ctx, 'run()');
    evaluate(ctx, `
      saveResultAsSection('Segment');
      state.layout.rows = [pair('Geo', [col('Field', 'Field Accountability Unit')], [col('Geography - Field Geography', 'Field Geography Area')])];
    `);
    await evaluate(ctx, 'run()');
    evaluate(ctx, "saveResultAsSection('Geo'); const encoded = JSON.stringify(snapshot()); applySnapshot(JSON.parse(encoded))");
    assert.strictEqual(evaluate(ctx, 'state.sections.every((s) => !s.result)'), true);
    const groups = json(ctx, 'monthGroups()');
    assert.strictEqual(groups.length, 1);
    assert.deepStrictEqual([groups[0].sides.A.column, groups[0].sides.A.current, groups[0].sides.B.column, groups[0].sides.B.current, groups[0].sections],
      ['Fiscal Month Short', ['FY27 Jul'], 'Fiscal Month', ['July, 2026'], ['Segment', 'Geo']]);

    evaluate(ctx, `
      const group = { key: 'g', valueMap: { 'August, 2026': 'FY27 Aug' }, sides: {
        A: { table: 'Date', column: 'Fiscal Month Short', current: [] }, B: { table: 'Date', column: 'Fiscal Month', current: [] } } };
      const known = { A: ['FY27 Jul', 'FY27 Aug'], B: ['July, 2026', 'August, 2026'] };
    `);
    const planned = (input, members) => json(ctx, `planMonthUpdates(group, ${JSON.stringify(input)}, ${members ? 'known' : '{}'})`);
    assert.deepStrictEqual(planned({ both: 'fy27 aug' }, true).map((u) => [u.side, u.values]), [['A', ['FY27 Aug']], ['B', ['August, 2026']]]);
    assert.deepStrictEqual(planned({ both: 'August, 2026' }, true).map((u) => [u.side, u.values]), [['A', ['FY27 Aug']], ['B', ['August, 2026']]]);
    assert.deepStrictEqual(planned({ both: 'FY27 Aug' }, false).map((u) => [u.side, u.values]), [['A', ['FY27 Aug']], ['B', ['August, 2026']]]);
    assert.deepStrictEqual(planned({ separate: true, A: 'FY27 Jul', B: 'July, 2026' }, true).map((u) => [u.side, u.values]), [['A', ['FY27 Jul']], ['B', ['July, 2026']]]);
    assert.throws(() => evaluate(ctx, "planMonthUpdates(group, { both: 'FY27 Sep' }, known)"), (e) => /no “FY27 Sep”/.test(e.message) && e.side === 'A');
    assert.throws(() => evaluate(ctx, "planMonthUpdates(group, { both: '' }, known)"), /Enter a Fiscal Month/);

    assert.strictEqual(evaluate(ctx, 'sectionMonthText(state.sections[0].layout)'), 'PAF Reporting (demo) - Source FY27 Jul · GPSHUB (demo) - Target July, 2026');
    evaluate(ctx, "state.sections[0].layout.filters[0].valueMap = { 'July, 2026': 'FY27 Jul', 'August, 2026': 'FY27 Aug' }");
    assert.strictEqual(evaluate(ctx, 'sectionMonthText(state.sections[0].layout)'), 'FY27 Jul');
    evaluate(ctx, "state.sections[1].layout.filters[0].filter.B.values = ['August, 2026']; state.sections[1].layout.filters[0].valueMap = { 'August, 2026': 'FY27 Aug', 'July, 2026': 'FY27 Jul' }");
    assert.strictEqual(evaluate(ctx, 'sectionMonthText(state.sections[1].layout)'), 'PAF Reporting (demo) - Source FY27 Jul · GPSHUB (demo) - Target August, 2026');
    evaluate(ctx, "state.sections[1].layout.filters[0].filter.B.values = ['July, 2026']");
    assert.strictEqual(evaluate(ctx, 'sectionMonthText(state.sections[1].layout)'), 'FY27 Jul');
    assert.strictEqual(evaluate(ctx, 'sectionMonthText(emptyLayout())'), '');

    // Generating one section applies the month to that section only and leaves the others untouched.
    evaluate(ctx, 'const secondId = state.sections[1].id; const firstId = state.sections[0].id');
    const single = await evaluate(ctx, `generateSections({ ids: [secondId],
      updates: [{ side: 'A', table: 'Date', column: 'Fiscal Month Short', values: ['FY27 Aug'] }, { side: 'B', table: 'Date', column: 'Fiscal Month', values: ['August, 2026'] }] })`);
    assert.strictEqual(single.ok, 1);
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => !!s.result)'), [false, true]);
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => s.layout.filters[0].filter.A.values)'), [['FY27 Jul'], ['FY27 Aug']]);
    assert.strictEqual(evaluate(ctx, 'sectionSheets().length'), 1);
    assert.strictEqual(evaluate(ctx, 'sectionSheets(firstId).length'), 0);
    assert.strictEqual(evaluate(ctx, "$('#btnExportAll').textContent"), 'Export All (1)');
    await assert.rejects(evaluate(ctx, "generateSections({ ids: ['missing'] })"), /no validation sections/);
    evaluate(ctx, 'state.running = false');
    evaluate(ctx, "state.layout.filters[0].filter.A.values = ['FY27 Jul']");

    evaluate(ctx, 'const events = []');
    const summary = await evaluate(ctx, `generateAllSections({
      updates: [{ side: 'A', table: 'Date', column: 'Fiscal Month Short', values: ['FY27 Aug'] },
                { side: 'B', table: 'Date', column: 'Fiscal Month', values: ['August, 2026'] }],
      onProgress: (section, status) => events.push(section.name + ':' + status) })`);
    assert.strictEqual(summary.ok, 2);
    assert.strictEqual(summary.failed.length, 0);
    assert.deepStrictEqual(json(ctx, 'events'), ['Segment:running', 'Segment:done', 'Geo:running', 'Geo:done']);
    assert.strictEqual(evaluate(ctx, 'state.running'), false);
    assert.strictEqual(evaluate(ctx, 'sectionSheets().length'), 2);
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => s.name)'), ['Segment', 'Geo']);
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => s.layout.rows[0].label)'), ['Segment', 'Geo']);
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => s.layout.filters[0].filter.A.values)'), [['FY27 Aug'], ['FY27 Aug']]);
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => s.layout.filters[0].filter.B.values)'), [['August, 2026'], ['August, 2026']]);
    assert.ok(evaluate(ctx, 'state.sections[0].result.raw.A.main.dax').includes('FY27 Aug'));
    assert.ok(evaluate(ctx, 'state.sections[1].result.raw.B.main.dax').includes('August, 2026'));
    assert.deepStrictEqual(json(ctx, 'state.layout.filters[0].filter.A.values'), ['FY27 Aug']);
    assert.deepStrictEqual(json(ctx, 'snapshot().sections.map((s) => s.layout.filters[0].filter.A.values)'), [['FY27 Aug'], ['FY27 Aug']]);

    evaluate(ctx, `
      api = async (url, body) => {
        if (body.queries?.[0].spec.rows[0]?.column === 'Field Accountability Unit') throw new Error('Auth failed');
        return demoApi(url, body);
      };
    `);
    const mixed = await evaluate(ctx, 'generateAllSections()');
    assert.strictEqual(mixed.ok, 1);
    assert.strictEqual(mixed.failed.length, 1);
    assert.strictEqual(mixed.failed[0].name, 'Geo');
    assert.match(mixed.failed[0].message, /Auth failed/);
    assert.strictEqual(evaluate(ctx, 'state.running'), false);

    evaluate(ctx, 'state.sections[0].layout.values = []');
    const invalid = await evaluate(ctx, 'generateAllSections()');
    assert.ok(invalid.failed.some((f) => f.name === 'Segment' && /Add at least one measure/.test(f.message)));
    evaluate(ctx, 'state.running = true');
    await assert.rejects(evaluate(ctx, 'generateAllSections()'), /already running/);
    evaluate(ctx, 'state.running = false; state.sections = []');
    await assert.rejects(evaluate(ctx, 'generateAllSections()'), /no validation sections/);
  });

  await test('connections: Model B is named after its database (GPSHUBAS server stays GPSHUBAS) and databases can be listed and chosen', async () => {
    const ctx = context();
    evaluate(ctx, `
      const calls = [];
      api = async (url, body) => {
        calls.push(url);
        if (url === '/api/connect') return { auth: 'test', catalogs: ['CAIP FY27', 'CAIP FY27 AICT'] };
        return demoApi(url, body);
      };
      state.sides.B.label = 'GPSHUBAS';
      state.sides.B.server = 'powerbi://api.powerbi.com/v1.0/myorg/Prod'; state.sides.B.catalog = '';
    `);
    assert.strictEqual(evaluate(ctx, "label('B')"), 'GPSHUBAS - Target');
    evaluate(ctx, "changeConnection('B', 'catalog', 'CAIP FY27 AICT')");
    assert.strictEqual(evaluate(ctx, "label('B')"), 'CAIP FY27 AICT - Target');
    assert.strictEqual(evaluate(ctx, "derivedLabel(state.sides.B)"), 'CAIP FY27 AICT');
    evaluate(ctx, "changeConnection('B', 'catalog', ''); changeConnection('B', 'server', 'GPSHUBAS'); changeConnection('B', 'catalog', 'GPSHUB')");
    assert.strictEqual(evaluate(ctx, "label('B')"), 'GPSHUBAS - Target');
    evaluate(ctx, "changeConnection('B', 'server', 'powerbi://x/Prod'); changeConnection('B', 'catalog', '')");
    assert.strictEqual(evaluate(ctx, "derivedLabel(state.sides.B)"), '');
    evaluate(ctx, "applyConnectionState('B')");
    assert.strictEqual(evaluate(ctx, "$('#ctl-find-B').disabled"), false);
    evaluate(ctx, "changeConnection('B', 'server', ''); ");
    assert.strictEqual(evaluate(ctx, "$('#ctl-find-B').disabled"), true);
    evaluate(ctx, "changeConnection('B', 'server', 'powerbi://x/Prod')");
    await evaluate(ctx, "findDatabases('B')");
    assert.deepStrictEqual(json(ctx, 'state.sides.B.catalogs'), ['CAIP FY27', 'CAIP FY27 AICT']);
    assert.strictEqual(evaluate(ctx, "connectionMode('B')"), 'none');
    assert.strictEqual(evaluate(ctx, 'calls.filter((c) => c === "/api/schema").length'), 0);
    evaluate(ctx, "state.sides.B.connected = true");
    await evaluate(ctx, "findDatabases('B')");
    assert.match(evaluate(ctx, 'messages.at(-1)'), /Disconnect first/);
  });

  await test('months: Apr-2026 and April 2026 map automatically in filters, month bar, header filters and sort scores', async () => {
    const ctx = context();
    // A "copy A -> B" of the month filter finds the other spelling without a value map.
    evaluate(ctx, `
      const month = pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]);
      month.filter.A = { values: ['Apr-2026', 'May-2026'], type: 'string' };
      state.layout.filters = [month];
      api = async (url, body) => url === '/api/values'
        ? { type: 'string', truncated: false, values: body.table === 'Date' && body.conn.server === 'demo:gpshub' ? ['April 2026', 'May 2026', 'June 2026'] : ['Apr-2026'] }
        : demoApi(url, body);
    `);
    await evaluate(ctx, "mirrorSelection(month, 'A', 'B')");
    assert.deepStrictEqual(json(ctx, 'month.filter.B.values'), ['April 2026', 'May 2026']);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /Matched 2 of 2/);

    // The month bar resolves one typed month to each model's own spelling.
    evaluate(ctx, `const group = { key: 'g', valueMap: {}, sides: {
      A: { table: 'Date', column: 'Fiscal Month Short', current: [] }, B: { table: 'Date', column: 'Fiscal Month', current: [] } } };
      const known = { A: ['Aug-2026', 'Sep-2026'], B: ['August 2026', 'September 2026'] };`);
    const planned = (typed) => json(ctx, `planMonthUpdates(group, ${JSON.stringify({ both: typed })}, known)`).map((u) => [u.side, u.values]);
    assert.deepStrictEqual(planned('Sep-2026'), [['A', ['Sep-2026']], ['B', ['September 2026']]]);
    assert.deepStrictEqual(planned('september 2026'), [['A', ['Sep-2026']], ['B', ['September 2026']]]);
    assert.deepStrictEqual(planned('2026-08'), [['A', ['Aug-2026']], ['B', ['August 2026']]]);
    assert.throws(() => evaluate(ctx, "planMonthUpdates(group, { both: 'Oct-2026' }, known)"), /no “Oct-2026”/);
    // The heading does not report "different months" for the same month spelled differently.
    evaluate(ctx, `
      month.filter = { A: { values: ['Apr-2026'], type: 'string' }, B: { values: ['April 2026'], type: 'string' } };
      const layout = state.layout;
    `);
    assert.strictEqual(evaluate(ctx, 'sectionMonthText(layout)'), 'Apr-2026');
    evaluate(ctx, "month.filter.B.values = ['May 2026']");
    assert.match(evaluate(ctx, 'sectionMonthText(layout)'), /Apr-2026.*May 2026/);

    // A header filter on a month row reaches model B's own spelling through generated month spellings.
    evaluate(ctx, `
      state.layout = emptyLayout();
      const row = pair('Month', [col('Date', 'Fiscal Month Short')], [col('Date', 'Fiscal Month')]);
      state.layout.rows = [row]; state.layout.values = [pair('ACR', [measure('ACR')], [measure('Azure Consumed Revenue Actual')])];
      state.layout.pivotFilters = [{ view: 'cmp', side: 'both', area: 'rows', pairId: row.id, canonical: true, members: ['Apr-2026'], excluded: ['May-2026'] }];
    `);
    const rules = json(ctx, "SIDES.map((s) => resolvedPivotFilters(state.layout, s)[0].valueMap)");
    assert.deepStrictEqual(rules[0], {});
    assert.strictEqual(rules[1]['april 2026'], 'Apr-2026');
    assert.strictEqual(rules[1]['may, 2026'], 'May-2026');
    assert.strictEqual(rules[1]['2026-04'], 'Apr-2026');
    const dax = evaluate(ctx, "buildPivotDax(specFor('B', true))");
    assert.ok(dax.includes('"april 2026", "apr-2026"'));
    // A user-written mapping for the same spelling wins and is never overwritten.
    evaluate(ctx, "row.valueMap = { 'April 2026': 'Apr-2026 (mapped)' }");
    assert.strictEqual(json(ctx, "resolvedPivotFilters(state.layout, 'B')[0].valueMap")['April 2026'], 'Apr-2026 (mapped)');
    assert.strictEqual(json(ctx, "resolvedPivotFilters(state.layout, 'B')[0].valueMap")['april 2026'], undefined);
    evaluate(ctx, "Compare.normMap(resolvedPivotFilters(state.layout, 'B')[0].valueMap)");
  });

  await test('connections: live connect needs both server and database, and only counts as connected once fields load', async () => {
    const ctx = context();
    evaluate(ctx, `
      const calls = [];
      let schemaFails = false;
      api = async (url, body) => {
        calls.push(url);
        if (url === '/api/connect') return { auth: 'test', catalogs: [] };
        if (url === '/api/schema') { if (schemaFails) throw new Error('Database not found'); return demo.schema('demo:ours'); }
        return demoApi(url, body);
      };
      state.sides.B.server = 'powerbi://api.powerbi.com/v1.0/myorg/Prod'; state.sides.B.catalog = '';
      applyConnectionState('B');
    `);
    assert.strictEqual(evaluate(ctx, "connectionReady('B')"), false);
    assert.strictEqual(evaluate(ctx, "$('#ctl-connect-B').disabled"), true);
    assert.strictEqual(evaluate(ctx, "$('#ctl-load-B').disabled"), true);
    await evaluate(ctx, "connectSide('B')");
    assert.strictEqual(evaluate(ctx, 'calls.length'), 0);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /both the server and the database/);
    evaluate(ctx, "state.sides.B.server = ''; state.sides.B.catalog = 'GPSHUB'; applyConnectionState('B')");
    assert.strictEqual(evaluate(ctx, "connectionReady('B')"), false);
    evaluate(ctx, "state.sides.B.server = 'GPSHUBAS'; applyConnectionState('B')");
    assert.strictEqual(evaluate(ctx, "$('#ctl-connect-B').disabled"), false);
    evaluate(ctx, 'schemaFails = true');
    await evaluate(ctx, "connectSide('B')");
    assert.strictEqual(evaluate(ctx, "connectionMode('B')"), 'none');
    assert.strictEqual(evaluate(ctx, 'state.sides.B.status'), 'fail');
    assert.strictEqual(evaluate(ctx, 'savedConnections().length'), 0);
    evaluate(ctx, 'schemaFails = false');
    await evaluate(ctx, "connectSide('B')");
    assert.strictEqual(evaluate(ctx, "connectionMode('B')"), 'live');
    assert.strictEqual(evaluate(ctx, 'savedConnections().length'), 1);
    evaluate(ctx, "state.sides.A.server = 'demo:ours'; state.sides.A.catalog = ''");
    assert.strictEqual(evaluate(ctx, "connectionReady('A')"), true);
  });

  await test('connections: previously used servers are remembered (no tokens/demo), reusable per model, and forgettable', async () => {
    const ctx = context();
    evaluate(ctx, `
      const calls = [];
      api = async (url, body) => {
        calls.push(url);
        if (url === '/api/connect') return { auth: 'test', catalogs: [] };
        if (url === '/api/schema') return demo.schema('demo:ours');
        return demoApi(url, body);
      };
      state.sides.A.token = 'secret-token';
      state.sides.A.server = 'powerbi://api.powerbi.com/v1.0/myorg/Prod'; state.sides.A.catalog = 'CAIP FY27';
    `);
    await evaluate(ctx, "connectSide('A')");
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'live');
    evaluate(ctx, "state.sides.B.server = 'GPSHUBAS'; state.sides.B.catalog = 'GPSHUB'; rememberConnection('B')");
    evaluate(ctx, "state.sides.B.server = 'demo:gpshub'; rememberConnection('B')");
    assert.deepStrictEqual(json(ctx, 'savedConnections().map((c) => [c.server, c.catalog])'),
      [['GPSHUBAS', 'GPSHUB'], ['powerbi://api.powerbi.com/v1.0/myorg/Prod', 'CAIP FY27']]);
    assert.ok(!evaluate(ctx, 'localStorage.getItem(SAVED_KEY)').includes('secret-token'));
    evaluate(ctx, "state.sides.A.server = 'GPSHUBAS'; state.sides.A.catalog = 'GPSHUB'; rememberConnection('A')");
    assert.strictEqual(evaluate(ctx, 'savedConnections().length'), 2);
    for (let i = 0; i < 25; i++) evaluate(ctx, `state.sides.A.server = 'srv${i}'; state.sides.A.catalog = 'db'; rememberConnection('A')`);
    assert.strictEqual(evaluate(ctx, 'savedConnections().length'), 20);
    assert.strictEqual(evaluate(ctx, 'savedConnections()[0].server'), 'srv24');

    evaluate(ctx, `
      state.sides.A.server = ''; state.sides.A.catalog = ''; state.sides.A.connected = false; state.sides.A.schema = null;
      calls.length = 0;
    `);
    await evaluate(ctx, "useSavedConnection('A', 0)");
    assert.strictEqual(evaluate(ctx, 'state.sides.A.server'), 'srv24');
    assert.strictEqual(evaluate(ctx, 'state.sides.A.catalog'), 'db');
    assert.ok(evaluate(ctx, "calls.includes('/api/connect')"));
    assert.strictEqual(evaluate(ctx, "connectionMode('A')"), 'live');
    evaluate(ctx, "useSavedConnection('A', 1)");
    assert.strictEqual(evaluate(ctx, 'state.sides.A.server'), 'srv24');
    assert.match(evaluate(ctx, 'messages.at(-1)'), /Disconnect first/);
    evaluate(ctx, 'forgetConnection(0)');
    assert.strictEqual(evaluate(ctx, 'savedConnections().length'), 19);
    evaluate(ctx, "localStorage.setItem(SAVED_KEY, '{broken')");
    assert.strictEqual(evaluate(ctx, 'savedConnections().length'), 0);
  });

  await test('connections: control states follow the connection state, so buttons never stay disabled after a status change', async () => {
    const ctx = context();
    evaluate(ctx, "state.sides.B.status = 'busy'; applyConnectionState('B')");
    assert.strictEqual(evaluate(ctx, "$('#ctl-connect-B').disabled"), true);
    assert.strictEqual(evaluate(ctx, "$('#ctl-bim-B').disabled"), true);
    evaluate(ctx, "changeConnection('B', 'server', 'demo:elsewhere')");
    assert.strictEqual(evaluate(ctx, "connectionMode('B')"), 'none');
    assert.strictEqual(evaluate(ctx, "$('#ctl-connect-B').disabled"), false);
    assert.strictEqual(evaluate(ctx, "$('#ctl-load-B').disabled"), false);
    assert.strictEqual(evaluate(ctx, "$('#ctl-bim-B').disabled"), false);
    evaluate(ctx, "state.sides.B.connected = true; applyConnectionState('B')");
    assert.strictEqual(evaluate(ctx, "$('#ctl-bim-B').disabled"), true);
    assert.strictEqual(evaluate(ctx, "$('#ctl-server-B').disabled"), true);
    evaluate(ctx, "disconnectSide('B')");
    assert.strictEqual(evaluate(ctx, "$('#ctl-server-B').disabled"), false);
    assert.strictEqual(evaluate(ctx, "$('#ctl-connect-B').disabled"), false);
  });

  await test('sections: auto-save keeps the working pivot but not result-less sections; Export JSON still carries them', async () => {
    const ctx = context();
    await evaluate(ctx, 'run()');
    evaluate(ctx, "saveResultAsSection('Segment')");
    const stored = JSON.parse(evaluate(ctx, 'localStorage.getItem(STORE_KEY)'));
    assert.strictEqual(stored.sections.length, 0);
    assert.strictEqual(stored.sourceId, null);
    assert.strictEqual(stored.layout.rows.length, 1);
    assert.strictEqual(evaluate(ctx, 'snapshot().sections.length'), 1);
    evaluate(ctx, "const keep = JSON.stringify(snapshot(false)); applySnapshot(JSON.parse(keep), { restoreSections: false })");
    assert.strictEqual(evaluate(ctx, 'state.sections.length'), 0);
    assert.strictEqual(evaluate(ctx, 'state.layout.rows.length'), 1);
    evaluate(ctx, "applySnapshot({ ...snapshot(), sections: [{ id: 'x', name: 'Imported', layout: state.layout, opts: state.opts }], sourceId: 'x' })");
    assert.deepStrictEqual(json(ctx, 'state.sections.map((s) => s.name)'), ['Imported']);
  });

  await test('name matches: manual pairings are remembered (once), orphans pair by alias first, and RoB/GPSHUB measure names resolve automatically', async () => {
    const ctx = context();
    evaluate(ctx, `
      state.aliases = [['ACR', 'Azure Consumed Revenue Actual']];
      state.layout.values = [pair('ACR', [measure('ACR')], [])];
      const half = state.layout.values[0];
    `);
    // A field in a model whose measure is "…Actual MTD" has no alias yet, so nothing pairs it automatically.
    evaluate(ctx, `
      state.sides.B.index.measure.push({ kind: 'measure', table: 'Measures', name: 'Azure Consumed Revenue Actual MTD' });
      state.sides.A.index.measure.push({ kind: 'measure', table: 'Measures', name: 'Azure Consumed Revenue Actual MTD' });
    `);
    assert.strictEqual(evaluate(ctx, "suggest('A', { kind: 'measure', table: 'Measures', name: 'ACR' }).name"), 'Azure Consumed Revenue Actual');
    // Pairing ACR with the MTD measure by hand teaches the alias group.
    evaluate(ctx, `
      const mtd = { kind: 'measure', table: 'Measures', name: 'Azure Consumed Revenue Actual MTD' };
      half.B = [mtd]; half.auto.B = false; learnFromPair(half);
    `);
    await evaluate(ctx, 'aliasWrites');
    assert.deepStrictEqual(json(ctx, 'state.aliases'), [['ACR', 'Azure Consumed Revenue Actual', 'Azure Consumed Revenue Actual MTD']]);
    assert.deepStrictEqual(json(ctx, 'savedAliasLists.at(-1)'), [['ACR', 'Azure Consumed Revenue Actual', 'Azure Consumed Revenue Actual MTD']]);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /Remembered “ACR” = “Azure Consumed Revenue Actual MTD”/);
    // Already known pairs, equal names, one-sided and compound pairs are not re-learned.
    const writes = evaluate(ctx, 'savedAliasLists.length');
    for (const source of ['learnFromPair(half)', "learnFromPair(pair('x', [col('T', 'Same')], [col('U', 'same')]))", "learnFromPair(pair('x', [col('T', 'Only A')], []))",
      "learnFromPair(pair('x', [col('T', 'A1'), col('T', 'A2')], [col('U', 'B1')]))", "learnFromPair(pair('x', [col('T', 'Name')], [measure('Other')]))"])
      assert.strictEqual(evaluate(ctx, source), false);
    assert.strictEqual(evaluate(ctx, 'savedAliasLists.length'), writes);

    // Orphans pair by alias before similarity or order.
    evaluate(ctx, `
      state.layout.values = [pair('Plan', [measure('Zeta')], []), pair('ACR', [measure('ACR')], []),
        pair('X', [], [measure('Unrelated')]), pair('Y', [], [mtd])];
    `);
    assert.deepStrictEqual(json(ctx, 'orphanPlan().map((p) => [p.a.A[0].name, p.b.B[0].name])'),
      [['ACR', 'Azure Consumed Revenue Actual MTD'], ['Zeta', 'Unrelated']]);
    assert.strictEqual(evaluate(ctx, 'applyOrphanPlan()'), 2);

    // Every drag route that completes a pair teaches the alias: tree field dropped on an item, and tree field dropped on a pane row.
    evaluate(ctx, `
      state.aliases = [];
      const dragged = { kind: 'measure', table: 'Measures', name: 'Azure Consumed Revenue Actual MTD' };
      const target = pair('ACR', [measure('ACR')], []); state.layout.values = [target];
      addField('B', dragged, 'values', target);
    `);
    await evaluate(ctx, 'aliasWrites');
    assert.deepStrictEqual(json(ctx, 'state.aliases'), [['ACR', 'Azure Consumed Revenue Actual MTD']]);
    evaluate(ctx, `
      const target2 = pair('Plan', [measure('ACR Plan')], []); state.layout.values = [target2];
      rowDrop('values', target2).ondrop({ currentTarget: { classList: { remove() {} } }, preventDefault() {}, stopPropagation() {},
        dataTransfer: { getData: () => JSON.stringify({ side: 'B', field: measure('Azure Consumed Revenue Budget') }) } });
    `);
    await evaluate(ctx, 'aliasWrites');
    assert.ok(evaluate(ctx, "state.aliases.some((g) => g.includes('ACR Plan') && g.includes('Azure Consumed Revenue Budget'))"));

    // A failed save keeps the match for this session and says so.
    evaluate(ctx, `api = async (url) => { throw new Error('disk full'); }; learnFromPair(pair('n', [col('T', 'Alpha')], [col('U', 'Beta')]))`);
    await evaluate(ctx, 'aliasWrites');
    assert.ok(evaluate(ctx, "state.aliases.some((g) => g.includes('Alpha') && g.includes('Beta'))"));
    assert.match(evaluate(ctx, 'messages.at(-1)'), /Could not save the name match.*disk full/);
  });

  await test('pairing: dragging a half-filled item onto another pairs them, and Pair these merges orphans by name similarity then order', async () => {
    const ctx = context();
    evaluate(ctx, `
      const aSeg = col('Partner', 'Custom Summary Sub Segment'), bSeg = col('Reporting PartnerOne', 'Super Summary Segment');
      const aName = col('Partner', 'PartnerOne Name'), bName = col('Reporting PartnerOne', 'PartnerOne Name');
      state.layout.rows = [Object.assign(pair('Sub Segment', [aSeg], []), { selections: { A: { [fkey(aSeg)]: { values: ['Enterprise'], type: 'string' } }, B: {} } }),
        Object.assign(pair('Super Segment', [], [bSeg]), { selections: { A: {}, B: { [fkey(bSeg)]: { values: ['SMB'], type: 'string' } } } }),
        pair('Partner', [aName], [bName])];
      state.layout.values = [pair('ACR', [measure('ACR')], []), pair('MTD', [], [measure('Azure Consumed Revenue Actual')])];
      const rowA = state.layout.rows[0], rowB = state.layout.rows[1];
    `);
    assert.ok(evaluate(ctx, 'preflight().length') >= 4);
    // 1. Drag B's field onto the A-only item: it moves, its selection travels with it, the emptied item disappears.
    assert.strictEqual(evaluate(ctx, "attachField({ area: 'rows', pairId: rowB.id, side: 'B', fieldKey: fkey(bSeg) }, rowA, 'rows')"), true);
    assert.strictEqual(evaluate(ctx, 'state.layout.rows.length'), 2);
    assert.strictEqual(evaluate(ctx, 'rowA.A[0].name + "/" + rowA.B[0].name'), 'Custom Summary Sub Segment/Super Summary Segment');
    assert.deepStrictEqual(json(ctx, 'Object.values(rowA.selections.B)[0].values'), ['SMB']);
    assert.deepStrictEqual(json(ctx, 'Object.values(rowA.selections.A)[0].values'), ['Enterprise']);
    assert.strictEqual(evaluate(ctx, 'rowA.auto.B'), false);
    // already filled side, same pair, wrong kind and duplicate all refuse without changing anything
    evaluate(ctx, 'const before = JSON.stringify(state.layout)');
    assert.strictEqual(evaluate(ctx, "attachField({ area: 'rows', pairId: state.layout.rows[1].id, side: 'B', fieldKey: fkey(bName) }, rowA, 'rows')"), false);
    assert.strictEqual(evaluate(ctx, 'JSON.stringify(state.layout) === before'), true);
    assert.strictEqual(evaluate(ctx, "attachField({ area: 'values', pairId: state.layout.values[1].id, side: 'B', fieldKey: fkey(state.layout.values[1].B[0]) }, rowA, 'rows')"), false);
    assert.match(evaluate(ctx, 'messages.at(-1)'), /Measures can only/);

    // 2. Pair these: the A-only measure meets the B-only measure.
    const plan = json(ctx, 'orphanPlan().map((p) => [p.area, p.a.A[0].name, p.b.B[0].name])');
    assert.deepStrictEqual(plan, [['values', 'ACR', 'Azure Consumed Revenue Actual']]);
    assert.strictEqual(evaluate(ctx, 'applyOrphanPlan()'), 1);
    assert.strictEqual(evaluate(ctx, 'state.layout.values.length + "/" + state.layout.values[0].A.length + "/" + state.layout.values[0].B.length'), '1/1/1');
    assert.deepStrictEqual(json(ctx, 'preflight()'), []);
    assert.deepStrictEqual(json(ctx, 'orphanPlan()'), []);

    // 3. Best similarity wins over order.
    evaluate(ctx, `
      state.layout.rows = [pair('x1', [col('P', 'Region Name')], []), pair('x2', [col('P', 'Segment Name')], []),
        pair('y1', [], [col('Q', 'Segment Name Big')]), pair('y2', [], [col('Q', 'Region Name Big')])];
    `);
    assert.deepStrictEqual(json(ctx, 'orphanPlan().map((p) => [p.a.A[0].name, p.b.B[0].name])').sort(),
      [['Region Name', 'Region Name Big'], ['Segment Name', 'Segment Name Big']]);
    assert.strictEqual(evaluate(ctx, 'applyOrphanPlan()'), 2);
    assert.strictEqual(evaluate(ctx, 'state.layout.rows.length'), 2);
    // nothing to pair when only one model has orphans
    evaluate(ctx, "state.layout.rows = [pair('z', [col('P', 'Only A')], [])]");
    assert.deepStrictEqual(json(ctx, 'orphanPlan()'), []);
  });

  await test('BIM: disconnecting a BIM file removes its metadata but keeps the pivot configuration', async () => {
    const ctx = context();
    evaluate(ctx, `
      const bim = { name: 'x', model: { tables: [{ name: 'Partner', columns: [{ name: 'PartnerOne Name' }], measures: [{ name: 'ACR', expression: '1' }] }] } };
    `);
    assert.strictEqual(await evaluate(ctx, "loadBimFile('A', { name: 'm.bim', text: async () => JSON.stringify(bim) })"), true);
    evaluate(ctx, 'disconnectSide("A")');
    assert.strictEqual(evaluate(ctx, 'state.sides.A.bim'), null);
    assert.strictEqual(evaluate(ctx, 'state.sides.A.schema'), null);
    assert.strictEqual(evaluate(ctx, 'state.layout.values.length'), 1);
    assert.strictEqual(evaluate(ctx, 'snapshot().sides.A.bim'), undefined);
  });

  console.log(`\n${passed} workflow test(s) passed${process.exitCode ? ' - with failures' : ''}`);
})().catch((error) => { console.error(error); process.exitCode = 1; });
