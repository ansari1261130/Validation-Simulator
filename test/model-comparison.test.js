'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const Model = require('../public/model-compare');
const Metadata = require('../lib/model-metadata');
const { buildXlsx } = require('../lib/xlsx');
const measure = (name, overrides = {}) => ({ name, table: 'Measures', expression: 'SUM ( Sales[Revenue] )',
  description: 'Revenue earned', folder: 'Revenue', formatString: '$#,0', dataType: 'Double', ...overrides });

test('metadata comparison distinguishes every requested category, formatting and metadata-only changes', () => {
  const a = { name: 'Private', measures: ['Same', 'DAX', 'Description', 'Both', 'Formatting', 'Metadata', 'Removed'].map((name) => measure(name)) };
  const b = { name: 'Prod', measures: [
    measure('Same'), measure('DAX', { expression: 'SUM ( Sales[Revenue] ) * 2' }),
    measure('Description', { description: 'Updated definition' }),
    measure('Both', { expression: 'COUNTROWS(Sales)', description: 'Count of sales' }),
    measure('Formatting', { expression: '// comment\nSUM(\n Sales[Revenue]\n)' }),
    measure('Metadata', { folder: 'Updated', formatString: '0.00', dataType: 'Decimal' }), measure('Added'),
  ] };
  const r = Model.compare(a, b);
  assert.deepEqual(Object.fromEntries(r.records.map((v) => [v.name, v.status])), {
    Added: 'missingA', Both: 'both', DAX: 'dax', Description: 'definition',
    Formatting: 'formatting', Metadata: 'metadata', Removed: 'missingB', Same: 'identical',
  });
  assert.equal(r.summary.totalA, 7); assert.equal(r.summary.totalB, 7);
  assert.equal(r.summary.daxChanged, 2); assert.equal(r.summary.descriptionChanged, 2);
  assert.deepEqual(r.records.find((v) => v.name === 'Metadata').changedMetadata, ['folder', 'formatString', 'dataType']);
  assert.equal(a.measures[0].expression, 'SUM ( Sales[Revenue] )');
  assert.equal(Model.compare({ measures: [measure('Name')] }, { measures: [measure('name')] }).summary.missingA, 1);
});

test('DAX whitespace and comment normalization never erases changes inside literals, identifiers or token boundaries', () => {
  const same = (a, b) => Model.daxTokens(a) === Model.daxTokens(b);
  assert.equal(same('SUM ( \'Sales Table\'[Amount] )', 'SUM(\n\'Sales Table\'[Amount]) // explanation'), true);
  assert.equal(same('"a b"', '"ab"'), false);
  assert.equal(same("'a b'[x]", "'ab'[x]"), false);
  assert.equal(same('[a b]', '[ab]'), false);
  assert.equal(same('1 2', '12'), false);
  assert.equal(same('1 < = 2', '1 <= 2'), false);
  assert.equal(same('"//value/*x*/"', '""'), false);
  assert.equal(same('"say ""hello"""', '"say ""bye"""'), false);
  assert.equal(same('[a]]b] /*note*/ + 1', '[a]]b]+1'), true);
  assert.throws(() => Model.daxTokens('1 /* unclosed'), /Unclosed/);
});

test('BIM extraction includes hidden measures and retains metadata but no source connections or partitions', () => {
  const model = Model.parseBim({ name: 'My model', model: { dataSources: [{ secret: 'not retained' }], tables: [
    { name: 'Hidden', isHidden: true, partitions: [{ source: 'not retained' }], measures: [
      { name: 'Hidden Measure', isHidden: true, expression: ['VAR a = 1', 'RETURN a'], description: ['Line 1', 'Line 2'],
        displayFolder: 'Hidden folder', formatString: '0.00', dataType: 'decimal' },
    ] },
  ] } });
  assert.equal(model.measures.length, 1);
  assert.equal(model.measures[0].expression, 'VAR a = 1\nRETURN a');
  assert.equal(model.measures[0].description, 'Line 1\nLine 2');
  assert.equal(JSON.stringify(model).includes('not retained'), false);
  assert.throws(() => Model.model({ measures: [measure('X'), measure('X')] }), /duplicate measure/);
  assert.throws(() => Model.model({ measures: [measure('X', { expression: null })] }), /unavailable/);
});

test('live metadata uses read-only providers and rejects inaccessible, truncated or failed query results', async () => {
  const calls = [];
  const pbiResponses = {
    'INFO.VIEW.MEASURES()': { columns: ['Name', 'Table', 'Expression', 'Description', 'DisplayFolder', 'FormatString', 'DataType', 'IsHidden'].map((v) => ({ name: `[${v}]` })),
      rows: [['ACR', 'Measures', '1 + 2', 'Business description', 'Folder', '$0', 'Double', true]] },
    'INFO.VIEW.TABLES()': { columns: [{ name: '[Name]' }, { name: '[IsHidden]' }], rows: [['Measures', false], ['Sales', false], ['Customer', false]] },
    'INFO.VIEW.COLUMNS()': { columns: ['Table', 'Name', 'Data Type', 'Is Key', 'Is Hidden', 'Type'].map((v) => ({ name: `[${v}]` })),
      rows: [['Sales', 'CustomerID', 'Int64', false, false, 'Data'], ['Customer', 'CustomerID', 'Int64', true, false, 'Data'], ['Sales', 'RowNumber', null, false, false, 'RowNumber']] },
    'INFO.VIEW.RELATIONSHIPS()': { columns: ['From Table', 'From Column', 'To Table', 'To Column', 'Is Active', 'Cross Filter Behavior', 'From Cardinality', 'To Cardinality'].map((v) => ({ name: `[${v}]` })),
      rows: [['Sales', 'CustomerID', 'Customer', 'CustomerID', true, 'Single', 'many', 'one']] },
  };
  const call = async (conn, action, extra) => {
    calls.push({ conn, action, extra });
    const key = Object.keys(pbiResponses).find((k) => extra.query.includes(k));
    return { ...pbiResponses[key], truncated: false };
  };
  const conn = { server: 'powerbi://api.powerbi.com/v1.0/myorg/Test', catalog: 'Test Model' };
  const result = await Metadata.load(conn, call);
  assert.equal(result.name, 'Test Model');
  assert.equal(result.measures[0].expression, '1 + 2');
  assert.equal(result.measures[0].description, 'Business description');
  assert.deepEqual(calls.map((c) => c.extra.query).sort(), ['EVALUATE INFO.VIEW.COLUMNS()', 'EVALUATE INFO.VIEW.MEASURES()', 'EVALUATE INFO.VIEW.RELATIONSHIPS()', 'EVALUATE INFO.VIEW.TABLES()']);
  assert.deepEqual(result.tables.find((t) => t.name === 'Sales').columns.map((c) => c.name), ['CustomerID']);
  assert.equal(result.relationships[0].fromCardinality, 'many');
  assert.equal(result.relationships[0].to.column, 'CustomerID');
  await assert.rejects(Metadata.load(conn, async () => ({ columns: [], rows: [], truncated: true })), /truncated/);
  await assert.rejects(Metadata.load(conn, async () => ({ columns: [{ name: '[Name]' }], rows: [['Hidden expression']] })), /unavailable/);
  const queries = [];
  const ssas = await Metadata.load({ server: 'TestServer', catalog: 'TestDB' }, async (c, action, extra) => {
    queries.push(extra.query);
    const q = extra.query;
    if (q.includes('TMSCHEMA_MEASURES')) return { columns: ['Name', 'TableID', 'Expression', 'Description', 'DisplayFolder', 'FormatString', 'DataType'].map((name) => ({ name })),
      rows: [['ACR', 1, '2', 'Description', 'Folder', '0', 8]] };
    if (q.includes('TMSCHEMA_TABLES')) return { columns: ['ID', 'Name', 'IsHidden'].map((name) => ({ name })), rows: [[1, 'Measures', false], [2, 'Sales', false], [3, 'Customer', false]] };
    if (q.includes('TMSCHEMA_COLUMNS')) return { columns: ['ID', 'TableID', 'ExplicitName', 'DataType', 'IsKey', 'IsHidden', 'Expression'].map((name) => ({ name })),
      rows: [[10, 2, 'CustomerID', 6, false, false, null], [11, 3, 'CustomerID', 6, true, false, null]] };
    return { columns: ['Name', 'FromTableID', 'FromColumnID', 'ToTableID', 'ToColumnID', 'IsActive', 'CrossFilteringBehavior', 'FromCardinality', 'ToCardinality'].map((name) => ({ name })),
      rows: [['Sales-Customer', 2, 10, 3, 11, true, 1, 2, 1]] };
  });
  assert.equal(ssas.measures[0].table, 'Measures');
  assert.equal(ssas.tables.find((t) => t.name === 'Customer').columns[0].isKey, true);
  assert.equal(ssas.relationships[0].from.table, 'Sales');
  assert.equal(ssas.relationships[0].to.column, 'CustomerID');
  assert.equal(ssas.tables.find((t) => t.name === 'Sales').columns[0].dataType, 'int64');
  assert.ok(queries.every((q) => q.startsWith('SELECT ') && !/ALTER|CREATE|UPDATE|DELETE/.test(q)));
  const pbi = require('../lib/pbirest');
  const originalFetch = global.fetch;
  let response;
  global.fetch = async (url) => new Response(JSON.stringify(String(url).includes('executeQueries') ? response :
    String(url).endsWith('/datasets') ? { value: [{ id: 'test-model', name: 'Test Model' }] } :
      { value: [{ id: 'test-workspace', name: 'Test' }] }), { status: 200 });
  try {
    const query = () => pbi.call(conn, 'synthetic-token', 'query', { query: 'EVALUATE INFO.VIEW.MEASURES()' });
    for (response of [{ error: { message: 'denied' } }, { results: [{ error: { message: 'denied' } }] },
      { results: [{ tables: [{ rows: [{ Name: 'Partial' }], error: { message: 'partial' } }] }] },
      { results: [{ tables: [] }] }, {}]) {
      await assert.rejects(query(), /DAX.*error|single query table/);
    }
    response = { results: [{ tables: [{ rows: [{ Name: 'ACR', Expression: '1' }] }] }] };
    assert.deepEqual((await query()).rows, [['ACR', '1']]);
  } finally { global.fetch = originalFetch; }
});

test('word diffs reconstruct originals exactly and highlight only changed fragments', () => {
  const a = 'VAR Revenue = SUM(Sales[Revenue])\nRETURN Revenue * 1.1';
  const b = 'VAR Revenue = SUM(Sales[Revenue])\nRETURN Revenue * 1.2';
  const result = Metadata.diff(a, b);
  assert.equal(result.A.map((r) => r.text).join(''), a);
  assert.equal(result.B.map((r) => r.text).join(''), b);
  assert.equal(result.A.filter((r) => r.change).map((r) => r.text).join(''), '1');
  assert.equal(result.B.filter((r) => r.change).map((r) => r.text).join(''), '2');
  assert.ok(result.A.some((r) => !r.change && r.text.includes('VAR Revenue')));
  const description = Metadata.diff('Gross revenue earned', 'Net revenue earned');
  assert.equal(description.A.filter((r) => r.change).map((r) => r.text).join(''), 'Gross');
  assert.equal(description.B.filter((r) => r.change).map((r) => r.text).join(''), 'Net');
});

test('unavailable Power BI expressions retry XMLA definitions without treating missing DAX as empty', async () => {
  const result = (names, rows) => ({ columns: names.map((name) => ({ name })), rows });
  const conn = { server: 'powerbi://api.powerbi.com/v1.0/myorg/Fallback', catalog: 'Same Model' };
  const actions = [];
  const call = async (_, action, { query }) => {
    actions.push(action);
    if (action === 'query') return query.includes('MEASURES') ?
      result(['Name', 'Expression'], [['Restricted measure', null]]) : result([], []);
    if (query.includes('TMSCHEMA_MEASURES')) return result(['Name', 'Expression', 'TableID'], [['Restricted measure', 'SUM(Sales[Amount])', 1]]);
    if (query.includes('TMSCHEMA_TABLES')) return result(['ID', 'Name'], [[1, 'Measures']]);
    return result([], []);
  };
  const loaded = await Metadata.load(conn, call);
  assert.equal(loaded.measures[0].expression, 'SUM(Sales[Amount])');
  assert.equal(loaded.measures[0].table, 'Measures');
  assert.equal(actions.filter((action) => action === 'modelQuery').length, 4);
  await assert.rejects(Metadata.load(conn, async (c, action, extra) => {
    if (action === 'modelQuery') throw new Error('XMLA access denied');
    return call(c, action, extra);
  }), /unavailable DAX.*XMLA.*denied.*BIM/);
});

test('identical model names stay distinct in export headings, missing statuses and summary', () => {
  const result = Model.compare({ name: 'MarketingRoB', measures: [measure('Removed')] },
    { name: 'MarketingRoB', measures: [measure('Added')] });
  const sheets = Metadata.sheets(result);
  const missing = sheets.find((sheet) => sheet.name === 'Missing Measures').cells;
  assert.equal(missing[0][4].v, 'MarketingRoB - Source DAX');
  assert.equal(missing[0][5].v, 'MarketingRoB - Target DAX');
  assert.equal(missing[1][1].v, 'Missing in MarketingRoB - Source');
  assert.equal(missing[2][1].v, 'Missing in MarketingRoB - Target');
  assert.equal(sheets[0].cells[0][1].v, 'MarketingRoB - Source');
  assert.equal(sheets[0].cells[1][1].v, 'MarketingRoB - Target');
});

test('workspace discovery reads every dataset page and refreshes on reconnect', async () => {
  const pbi = require('../lib/pbirest'), original = global.fetch;
  const server = 'powerbi://api.powerbi.com/v1.0/myorg/PaginatedDiscovery';
  let datasetCalls = 0;
  global.fetch = async (url) => {
    const value = String(url).includes('/groups?') ? { value: [{ id: 'paged-workspace', name: 'PaginatedDiscovery' }] } :
      String(url).includes('page=2') ? { value: [{ id: 'b', name: 'Second model' }] } :
        { value: [{ id: 'a', name: 'First model' }], '@odata.nextLink': 'https://api.powerbi.com/v1.0/myorg/groups/paged-workspace/datasets?page=2' };
    if (String(url).includes('/datasets')) datasetCalls++;
    return new Response(JSON.stringify(value), { status: 200 });
  };
  try {
    for (let i = 0; i < 2; i++) assert.deepEqual((await pbi.call({ server }, 'test', 'catalogs', {})).catalogs, ['First model', 'Second model']);
    assert.equal(datasetCalls, 4);
  } finally { global.fetch = original; }
});

test('parallel model loads share discovery, retain query results and retry failed discovery', async (t) => {
  const pbi = require('../lib/pbirest'), original = global.fetch;
  const conn = { server: 'powerbi://api.powerbi.com/v1.0/myorg/ParallelDiscovery', catalog: 'Model' };
  const counts = { workspace: 0, datasets: 0, queries: 0 };
  let fail = true;
  global.fetch = async (url, options) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (String(url).includes('/groups?')) {
      counts.workspace++;
      if (fail) return new Response('Discovery unavailable', { status: 503 });
      return Response.json({ value: [{ id: 'parallel-workspace', name: 'ParallelDiscovery' }] });
    }
    if (String(url).endsWith('/datasets')) {
      counts.datasets++;
      return Response.json({ value: [{ id: 'parallel-model', name: 'Model' }] });
    }
    counts.queries++;
    return Response.json({ results: [{ tables: [{ rows: [{ Query: JSON.parse(options.body).queries[0].query }] }] }] });
  };
  const load = () => Promise.all(['Measures', 'Tables', 'Columns', 'Relationships'].map((query) =>
    pbi.call(conn, 'parallel-token', 'query', { query })));
  try {
    await assert.rejects(load(), /503/);
    assert.equal(counts.workspace, 1);
    fail = false;
    const start = performance.now(), results = await load();
    t.diagnostic(`Controlled 20ms-per-request load: ${Math.round(performance.now() - start)}ms; one workspace and one dataset discovery for four queries.`);
    assert.deepEqual(results.map((result) => result.rows[0][0]), ['Measures', 'Tables', 'Columns', 'Relationships']);
    assert.deepEqual(counts, { workspace: 2, datasets: 1, queries: 4 });
    await Promise.all(['parallel-token', 'different-token'].map((token) => pbi.call(conn, token, 'catalogs', {})));
    assert.equal(counts.datasets, 3, 'different tokens must not share in-flight discovery');
    await pbi.call(conn, 'parallel-token', 'catalogs', {});
    assert.equal(counts.datasets, 4, 'reconnect must still refresh model discovery');
  } finally { global.fetch = original; }
});

test('four-sheet Excel export preserves original definitions and rich-text change colors', async () => {
  const result = Model.compare({ name: 'Private', measures: [measure('Same'), measure('Changed'), measure('Removed')] },
    { name: 'Prod', measures: [measure('Same'), measure('Changed', { expression: 'SUM ( Sales[Revenue] ) * 2', description: 'New description' }), measure('Added')] });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buildXlsx({ sheets: Metadata.sheets(result) }));
  assert.deepEqual(workbook.worksheets.map((s) => s.name), ['Summary', 'Identical Measures', 'Updated Measures', 'Missing Measures']);
  assert.equal(workbook.getWorksheet('Updated Measures').getCell('E2').text, 'SUM ( Sales[Revenue] )');
  const value = workbook.getWorksheet('Updated Measures').getCell('F2').value;
  assert.ok(value.richText.some((run) => run.font?.color?.argb === 'FF006100'));
  assert.equal(workbook.getWorksheet('Missing Measures').rowCount, 3);
});

test('large model comparison indexes names and does not compute per-measure diffs eagerly', () => {
  const model = { name: 'Large', measures: Array.from({ length: 10000 }, (_, i) => measure(`Measure ${i}`)) };
  const start = performance.now();
  const result = Model.compare(model, model);
  assert.equal(result.summary.identical, 10000);
  assert.ok(performance.now() - start < 5000, '10,000-measure comparison should finish within 5 seconds.');
});

test('BIM tables, columns and relationships are parsed without connection strings or partitions', () => {
  const bim = { name: 'Structure', model: {
    tables: [
      { name: 'Sales', columns: [
        { name: 'CustomerID', dataType: 'int64', isKey: false },
        { name: 'Amount', dataType: 'decimal', expression: 'Sales[Qty] * 2', type: 'calculated' },
        { name: 'RowNumber', type: 'rowNumber' },
      ], partitions: [{ source: 'not retained' }] },
      { name: 'Customer', isHidden: true, columns: [{ name: 'CustomerID', dataType: 'int64', isKey: true, isHidden: true }] },
    ],
    relationships: [{ fromTable: 'Sales', fromColumn: 'CustomerID', toTable: 'Customer', toColumn: 'CustomerID',
      isActive: false, crossFilteringBehavior: 'bothDirections', fromCardinality: 'many', toCardinality: 'one' }],
  } };
  const model = Model.parseBim(bim);
  const sales = model.tables.find((t) => t.name === 'Sales');
  assert.deepEqual(sales.columns.map((c) => c.name), ['CustomerID', 'Amount']);
  assert.equal(sales.columns[1].calculated, true);
  assert.equal(model.tables.find((t) => t.name === 'Customer').hidden, true);
  assert.equal(model.relationships[0].active, false);
  assert.equal(model.relationships[0].crossFilter, 'bothdirections');
  assert.equal(JSON.stringify(model).includes('not retained'), false);
});

test('structure comparison classifies tables, columns and relationships exactly like measures', () => {
  const table = (name, columns, hidden = false) => ({ name, hidden, columns });
  const col = (name, extra = {}) => ({ name, dataType: 'string', isKey: false, hidden: false, calculated: false, ...extra });
  const relation = (from, to, extra = {}) => ({ from, to, active: true, crossFilter: 'single', fromCardinality: 'many', toCardinality: 'one', ...extra });
  const a = { name: 'Private', measures: [], tables: [
    table('Sales', [col('CustomerID'), col('Amount', { dataType: 'decimal' }), col('Legacy')]),
    table('Customer', [col('CustomerID', { isKey: true })]),
    table('OnlyPrivate', []),
  ], relationships: [relation({ table: 'Sales', column: 'CustomerID' }, { table: 'Customer', column: 'CustomerID' })] };
  const b = { name: 'Prod', measures: [], tables: [
    table('Sales', [col('CustomerID'), col('Amount', { dataType: 'double' }), col('NewCol')]),
    table('Customer', [col('CustomerID', { isKey: true })], true),
  ], relationships: [relation({ table: 'Sales', column: 'CustomerID' }, { table: 'Customer', column: 'CustomerID' }, { active: false })] };
  const result = Model.compareStructure(a, b);
  const statusOf = (list, key) => list.find((r) => (r.key || r.name) === key).status;
  assert.equal(statusOf(result.tables, 'Sales'), 'identical');
  assert.equal(statusOf(result.tables, 'Customer'), 'changed');
  assert.equal(statusOf(result.tables, 'OnlyPrivate'), 'missingB');
  assert.equal(statusOf(result.columns, 'Sales[Amount]'), 'changed');
  assert.deepEqual(result.columns.find((c) => c.key === 'Sales[Amount]').changed, ['dataType']);
  assert.equal(statusOf(result.columns, 'Sales[Legacy]'), 'missingB');
  assert.equal(statusOf(result.columns, 'Sales[NewCol]'), 'missingA');
  assert.equal(statusOf(result.relationships, 'Sales[CustomerID] -> Customer[CustomerID]'), 'changed');
  assert.deepEqual(result.relationships[0].changed, ['active']);
  assert.equal(result.summary.columns.changed, 1);
  assert.equal(result.summary.relationships.changed, 1);
});

test('unknown or unavailable structure values are not reported as changes', () => {
  const base = (cardinality) => ({ name: 'M', measures: [], tables: [{ name: 'Sales', hidden: false, columns: [{ name: 'CustomerID', dataType: null }] }],
    relationships: [{ from: { table: 'Sales', column: 'CustomerID' }, to: { table: 'Sales', column: 'CustomerID' }, active: true,
      crossFilter: null, fromCardinality: cardinality, toCardinality: 'one' }] });
  const result = Model.compareStructure(base('many'), base(null));
  assert.equal(result.relationships[0].status, 'identical');
  assert.equal(result.columns[0].status, 'identical');
});

test('structure input rejects relationships that reference unknown tables or columns', () => {
  assert.throws(() => Model.model({ measures: [], tables: [{ name: 'Sales', columns: [{ name: 'A' }] }],
    relationships: [{ from: { table: 'Sales', column: 'Missing' }, to: { table: 'Sales', column: 'A' } }] }), /unknown column/);
  assert.throws(() => Model.model({ measures: [], tables: [{ name: 'Sales' }],
    relationships: [{ from: { table: 'Ghost', column: 'A' }, to: { table: 'Sales', column: 'A' } }] }), /unknown column/);
});

test('graph elements mark tables present only in one model and label key or relationship columns', () => {
  const m = Model.model({ name: 'Private', measures: [], tables: [
    { name: 'Sales', columns: [{ name: 'CustomerID', isKey: false }, { name: 'Amount' }] },
    { name: 'Customer', columns: [{ name: 'CustomerID', isKey: true }] },
  ], relationships: [{ from: { table: 'Sales', column: 'CustomerID' }, to: { table: 'Customer', column: 'CustomerID' }, active: false,
    fromCardinality: 'many', toCardinality: 'one' }] });
  const graph = Model.graphElements(m, new Map([['Sales', 'changed']]), new Map([['Sales[CustomerID] -> Customer[CustomerID]', 'changed']]));
  const sales = graph.nodes.find((n) => n.data.id === 'Sales').data;
  assert.equal(sales.status, 'changed');
  assert.equal(sales.label, 'Sales\n1 key / relationship column');
  assert.equal(graph.nodes.find((n) => n.data.id === 'Customer').data.label, 'Customer\n1 key / relationship column');
  assert.equal(graph.edges[0].data.label, '* : 1');
  assert.equal(graph.edges[0].data.inactive, true);
  assert.equal(graph.edges[0].data.status, 'changed');
  assert.deepEqual(Model.tableDetail(m, 'Customer'), [{ column: 'CustomerID', roles: ['key', 'relationship'],
    relations: ['Sales[CustomerID] -> Customer[CustomerID] (inactive)'] }]);
});

test('tables without relationships are hidden from graphs unless requested', () => {
  const m = Model.model({ name: 'M', measures: [], tables: [
    { name: 'Sales', columns: [{ name: 'CustomerID' }] }, { name: 'Customer', columns: [{ name: 'CustomerID' }] },
    { name: 'Measures Only', columns: [] },
  ], relationships: [{ from: { table: 'Sales', column: 'CustomerID' }, to: { table: 'Customer', column: 'CustomerID' } }] });
  assert.deepEqual(Model.graphElements(m).nodes.map((n) => n.data.id), ['Sales', 'Customer']);
  assert.equal(Model.graphElements(m, new Map(), new Map(), { includeIsolated: true }).nodes.length, 3);
});
