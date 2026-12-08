'use strict';

const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const workspace = id(1);
const folder = id(2);
const notebook = id(3);
const pipeline = id(4);
const lakehouse = id(5);
const source = { kind: 'fabric', workspace: 'Fixture Workspace' };
const localSource = { kind: 'local', folder: '<fixture-notebook-directory>' };
const conn = { server: 'demo:ours', catalog: 'PAF Reporting (demo)' };
const spec = {
  rows: [{ table: 'Date', column: 'Fiscal Month Short' }],
  filters: [{ table: 'Date', column: 'Fiscal Month Short', type: 'string', values: ['FY27 Jul', 'FY27 Aug'] }],
  values: [{ measure: 'ACR' }],
};
const modelA = { name: 'Fixture model', measures: [{ name: 'Amount', table: 'T', expression: 'SUM(T[Amount])' }] };
const modelB = { name: 'Fixture model', measures: [{ name: 'Amount', table: 'T', expression: 'SUM(T[Amount]) + 1' }] };
const cell = (text, type = 'code') => ({ type, text });
const pipelineDoc = (notebookId, timeout) => ({
  properties: { activities: [{ name: 'Nested', type: 'ForEach', typeProperties: { activities: [
    { name: 'Run example', type: 'TridentNotebook', typeProperties: { notebookId }, policy: { timeout } },
  ] } }] },
});
const itemA = { id: notebook, name: 'Fixture Notebook', folder: 'Fixtures' };
const itemB = { id: id(6), name: 'Fixture Notebook', folder: 'Other' };
const pair = (A, B) => ({ A, B });
const textFile = (value) => Buffer.from(value).toString('base64');
const get = (name, path) => ({ name, method: 'GET', path });
const post = (name, path, body, extra = {}) => ({ name, method: 'POST', path, body, ...extra });

const cases = [
  get('health', '/api/health'),
  get('config', '/api/config'),
  post('prerequisites', '/api/prereqs', {}),
  post('demo-connect', '/api/connect', { conn }),
  post('demo-schema', '/api/schema', { conn, refresh: true }),
  post('demo-members', '/api/values', { conn, table: 'Date', column: 'Fiscal Month Short', search: 'FY27', limit: 2 }),
  post('pivot-main-and-total', '/api/pivot', { conn, maxRows: 1, queries: [
    { name: 'main', spec }, { name: 'total', spec: { ...spec, rows: [] } },
  ] }),
  post('csv-import', '/api/files/import', {
    name: 'fixture.csv', delimiter: ';', content: textFile('ID;Value;Notes\r\n001;10.50;"a;b"\r\n002;;"line 1\nline 2"\r\n'),
  }),
  post('xlsx-import', '/api/files/import', { name: 'fixture.xlsx' }, { workbookInput: { sheets: [
    { name: 'Numbers', cells: [['ID', 'Value', 'Flag'], ['001', { formula: '1+2', v: 3 }, true]] },
    { name: 'Text', cells: [['Label', 'Optional'], ['café', null]] },
  ] } }),
  post('alias-write', '/api/aliases', { groups: [['Fixture A', 'Fixture B'], ['Fixture B', 'Fixture C']] }),
  get('config-after-alias-write', '/api/config'),
  post('model-metadata', '/api/models/metadata', { conn: { server: 'powerbi://api.powerbi.com/v1.0/myorg/Fixture', catalog: 'Fixture model' } }),
  post('model-word-diff', '/api/models/diff', { a: 'SUM(T[Amount])', b: 'SUM(T[Amount]) + 1' }),
  post('model-export', '/api/models/export', { A: modelA, B: modelB }),
  post('notebook-list', '/api/notebooks/list', { source }),
  post('local-notebook-list', '/api/notebooks/list', { source: localSource }),
  post('local-notebook-read', '/api/notebooks/read', { source: localSource, id: 'Example.py' }),
  post('notebook-upload', '/api/notebooks/import', { files: [{ name: 'Example.py', text: 'print("café")\r\n' }] }),
  post('notebook-read', '/api/notebooks/read', { source, id: notebook, resolveLakehouses: true }),
  post('inventory-ambiguity', '/api/notebooks/inventory', { A: [itemA, itemB], B: [itemA, { id: id(7), name: 'Target only' }] }),
  post('notebook-line-diff', '/api/notebooks/diff', { a: 'one\ncafé\nend\n', b: 'one\nnew\nend\n' }),
  post('notebook-cell-compare', '/api/notebooks/compare', { a: { cells: [cell('x = 1\r\n')] }, b: { cells: [cell('# intro', 'markdown'), cell('x = 1\n')] } }),
  post('notebook-batch-json', '/api/notebooks/compare-batch', { ...pair(source, source), pairs: [pair(notebook, notebook), pair(notebook, 'invalid')] }),
  post('notebook-batch-stream', '/api/notebooks/compare-batch', { ...pair(source, source), pairs: [pair(notebook, notebook)], stream: true }),
  post('notebook-batch-stream-pair-error', '/api/notebooks/compare-batch', {
    ...pair(source, source), pairs: [pair(notebook, 'invalid')], stream: true,
  }),
  post('fabric-folder-tree', '/api/fabric/folders', { source }),
  post('pipeline-list', '/api/pipelines/list', { source }),
  post('pipeline-read', '/api/pipelines/read', { source, id: pipeline }),
  post('pipeline-inventory', '/api/pipelines/inventory', { A: [{ id: pipeline, name: 'Fixture Pipeline' }], B: [] }),
  post('pipeline-compare', '/api/pipelines/compare', {
    a: { text: JSON.stringify(pipelineDoc(notebook, '01:00:00')) },
    b: { text: JSON.stringify(pipelineDoc(id(6), '02:00:00')) },
  }),
  post('pipeline-truncated-embedded-json', '/api/pipelines/compare', {
    a: { text: '{"properties":' }, b: null,
  }, { expectedStatus: 500 }),
  post('pipeline-rejects-missing-activities', '/api/pipelines/compare', {
    a: { text: '{"properties":{}}' }, b: null,
  }, { expectedStatus: 500 }),
  post('pipeline-batch-stream', '/api/pipelines/compare-batch', { ...pair(source, source), pairs: [pair(pipeline, pipeline)], stream: true }),
  post('workbook', '/api/export', { filename: 'Fixture: export?', sheets: [
    { name: 'Audit/summary', widths: [20, 18, 14], freeze: { row: 1, col: 1 }, hideGrid: true,
      autofilter: 'A1:C3', merges: [[3, 0, 3, 2]], cells: [
        [{ v: 'Label', fill: 'hdr' }, 'Number', 'Variance'],
        ['001', 12, { formula: 'B2-10', v: 2 }],
        [{ v: 'café', runs: [{ text: 'ca' }, { text: 'fé', color: '006100' }] }, false, null],
        ['Merged'],
      ] },
    { name: 'Audit:summary', cells: [['second sheet']] },
  ] }),
  post('connect-validation-error', '/api/connect', { conn: {} }, { expectedStatus: 400 }),
  post('pivot-validation-error', '/api/pivot', { conn, queries: [] }, { expectedStatus: 400 }),
  post('invalid-file', '/api/files/import', { name: 'fixture.csv', content: '!' }, { expectedStatus: 400 }),
  post('invalid-json', '/api/pivot', undefined, { rawBody: '{', expectedStatus: 400 }),
  post('empty-export', '/api/export', {}, { expectedStatus: 400 }),
  post('invalid-batch-before-stream', '/api/notebooks/compare-batch', { pairs: [], stream: true }, { expectedStatus: 400 }),
  post('forbidden-origin', '/api/connect', { conn }, { origin: 'https://example.invalid', expectedStatus: 403 }),
  { ...get('unknown-endpoint', '/api/phase0-absent'), expectedStatus: 404 },
  post('pipeline-stream-with-query', '/api/pipelines/compare-batch?fixture=1',
    { ...pair(source, source), pairs: [pair(pipeline, pipeline)], stream: true }),
];

function fabricResponse(url, options) {
  const list = (value) => Response.json({ value });
  const route = url.pathname.replace(/^\/v1/, '');
  if (route === '/workspaces') return list([{ id: workspace, displayName: source.workspace }]);
  const prefix = `/workspaces/${workspace}`;
  if (route === `${prefix}/folders`) return list([{ id: folder, displayName: 'Fixtures' }]);
  if (route === `${prefix}/items`) {
    const items = {
      Notebook: [{ id: notebook, displayName: 'Fixture Notebook', folderId: folder }],
      DataPipeline: [{ id: pipeline, displayName: 'Fixture Pipeline', folderId: folder }],
    };
    return list(items[url.searchParams.get('type')]);
  }
  if (route === `${prefix}/lakehouses/${lakehouse}`) return Response.json({ displayName: 'Fixture Lakehouse' });
  if (options.method !== 'POST') throw new Error(`Unexpected fixture request: ${route}`);
  const definitions = {
    [`${prefix}/notebooks/${notebook}/getDefinition`]: ['notebook-content.ipynb', {
      cells: [{ cell_type: 'code', source: ['print("café")\n'] }],
      metadata: { dependencies: { lakehouse: { default_lakehouse: lakehouse } } },
    }],
    [`${prefix}/dataPipelines/${pipeline}/getDefinition`]: ['pipeline-content.json', pipelineDoc(notebook, '01:00:00')],
  };
  const definition = definitions[route];
  if (!definition) throw new Error(`Unexpected fixture request: ${route}`);
  return Response.json({ definition: { parts: [
    { path: definition[0], payloadType: 'InlineBase64', payload: textFile(JSON.stringify(definition[1])) },
  ] } });
}

const metadataRows = {
  MEASURES: [{ Name: 'Amount', Table: 'T', Expression: 'SUM(T[Amount])', DataType: 'Decimal' }],
  TABLES: [{ Name: 'T', IsHidden: false }],
  COLUMNS: [{ Table: 'T', Name: 'Amount', DataType: 'Decimal', IsKey: false }],
  RELATIONSHIPS: [],
};

module.exports = { cases, fabricResponse, metadataRows, spec, modelA, modelB };
