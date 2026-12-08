'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const Notebooks = require('../lib/notebooks');
const Fabric = require('../lib/fabric');
const Pipelines = require('../lib/pipelines');
const compareBatch = require('../lib/definition-batch');

test('definition batches bound size and concurrency, retain order and report individual failures', async () => {
  let active = 0, peak = 0;
  const provider = {
    async read(source, id) {
      active++; peak = Math.max(peak, active);
      try {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (id === 'A3') throw new Error('Definition denied');
        return { text: id.slice(1) };
      } finally { active--; }
    },
    compare(a, b) { return { status: a.text === b.text ? 'identical' : 'changed' }; },
  };
  const pairs = Array.from({ length: 10 }, (_, i) => ({ A: `A${i}`, B: `B${i}` }));
  const response = await compareBatch({ A: {}, B: {}, pairs }, provider);
  assert.ok(peak <= 4, `Too many definition requests: ${peak}`);
  assert.equal(peak, 4);
  assert.deepEqual(response.results.map((row) => row.A), pairs.map((pair) => pair.A));
  assert.equal(response.results[3].status, 'error');
  assert.equal(response.results[3].error, 'Definition denied');
  assert.ok(response.results.filter((_, i) => i !== 3).every((row) => row.status === 'identical'));
  await assert.rejects(compareBatch({ pairs: [...pairs, pairs[0]] }, provider), /1 and 10/);
  await assert.rejects(compareBatch({ pairs: [{ A: '', B: 'B' }] }, provider), /valid Source/);
});

test('definition batches report each started and finished pair before the entire batch returns', async () => {
  const releases = new Map(), events = [];
  const provider = {
    read(source, id) { return new Promise((resolve, reject) => releases.set(id, { resolve, reject })); },
    compare(a, b) { return { status: a === b ? 'identical' : 'changed' }; },
  };
  const pending = compareBatch({ A: {}, B: {}, pairs: [{ A: 'A1', B: 'B1' }, { A: 'A2', B: 'B2' }] }, provider,
    (event) => events.push(event));
  assert.deepEqual(events.map((event) => event.type), ['started', 'started']);
  releases.get('A2').resolve('same'); releases.get('B2').resolve('same');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events[2].A, 'A2'); assert.equal(events[2].status, 'identical');
  releases.get('A1').reject(new Error('Fabric API 401: Unauthorized'));
  releases.get('B1').resolve('text');
  const result = await pending;
  assert.deepEqual(result.results.map((row) => row.A), ['A1', 'A2']);
  assert.equal(result.results[0].status, 'error');
  assert.equal(events[3].status, 'error');
});
test('notebook inventory matches names across differing folders and exposes duplicates for manual pairing', () => {
  const item = (name) => ({ id: name, name });
  const result = Notebooks.inventory(['ACR', 'Reports\\Sales', 'OnlyPrivate'].map(item), ['ACR', 'Reports\\Sales', 'OnlyProd'].map(item));
  assert.deepEqual(result.summary, { totalA: 3, totalB: 3, present: 2, missingA: 1, missingB: 1, ambiguous: 0 });
  assert.equal(result.records.find((row) => row.name === 'OnlyPrivate').status, 'missingB');
  assert.equal(result.records.find((row) => row.name === 'OnlyProd').status, 'missingA');
  const matched = Notebooks.inventory([item('Dimension\\ACR')], [item('Dimensions\\ACR')]);
  assert.equal(matched.records[0].status, 'present');
  const duplicate = Notebooks.inventory([{ id: 'one', name: 'ACR' }, { id: 'two', name: 'ACR' }], [item('ACR')]);
  assert.equal(duplicate.records[0].status, 'ambiguous');
  assert.equal(duplicate.records[0].choices.A.length, 2);
  assert.equal(duplicate.records[0].A, null);
});

test('notebook source ignores execution output but preserves code, markdown, cell type and order', () => {
  const notebook = { cells: [
    { cell_type: 'code', source: ['x = 1\r\n', 'print(x)'], execution_count: 1, outputs: [{ text: 'old output' }] },
    { cell_type: 'markdown', source: '## Revenue' },
  ] };
  const source = Notebooks.content(JSON.stringify(notebook), '.ipynb');
  notebook.cells[0].outputs = [{ text: 'new output' }]; notebook.cells[0].execution_count = 20;
  assert.equal(Notebooks.content(JSON.stringify(notebook), '.ipynb'), source);
  notebook.cells[0].source[0] = 'x = 2\n';
  assert.notEqual(Notebooks.content(JSON.stringify(notebook), '.ipynb'), source);
  assert.ok(source.includes('## Revenue'));
  assert.ok(!source.includes('old output'));
  assert.throws(() => Notebooks.content('{"cells":[{"cell_type":"code","source":[1]}]}', '.ipynb'), /source text/);
  assert.throws(() => Notebooks.content('x'.repeat(2 * 1024 * 1024 + 1), '.py'), /2 MB/);
});

test('offline uploads parse notebooks without outputs, retain lakehouse metadata and reject invalid files', async () => {
  const text = JSON.stringify({ cells: [{ cell_type: 'code', source: 'x = 1\n', outputs: [{ text: 'discard me' }] }],
    metadata: { dependencies: { lakehouse: { default_lakehouse: 'lakehouse-id', default_lakehouse_name: 'Private Lakehouse',
      default_lakehouse_workspace_id: 'workspace-id', known_lakehouses: [{ id: 'lakehouse-id' }, { id: 'other-id' }] } } } });
  const result = Notebooks.importNotebooks([{ name: 'ACR.ipynb', text }, { name: 'ACR.py', text: 'x = 1\n' }]);
  assert.equal(result.items[0].name, 'ACR');
  assert.notEqual(result.items[0].id, result.items[1].id);
  assert.equal(Notebooks.inventory(result.items, []).records[0].status, 'ambiguous');
  const doc = await Notebooks.read({ kind: 'upload', documents: result.documents }, result.items[0].id);
  assert.equal(doc.cells[0].text, 'x = 1\n');
  assert.equal(JSON.stringify(doc).includes('discard me'), false);
  assert.deepEqual(doc.lakehouses, [
    { id: 'lakehouse-id', name: 'Private Lakehouse', workspaceId: 'workspace-id', isDefault: true },
    { id: 'other-id', name: '', workspaceId: '', isDefault: false },
  ]);
  const target = structuredClone(doc); target.lakehouses[0].name = 'Production Lakehouse';
  assert.equal(Notebooks.compare(doc, target).status, 'identical', 'lakehouse labels must not change code sync status');
  assert.equal(Notebooks.compare(doc, target).lakehouses.B[0].name, 'Production Lakehouse');
  await assert.rejects(Notebooks.read({ kind: 'upload', documents: result.documents }, 'missing'), /Upload the files again/);
  assert.throws(() => Notebooks.importNotebooks([{ name: 'broken.ipynb', text: '{}' }]), /broken.ipynb.*cells array/);
  assert.throws(() => Notebooks.importNotebooks([{ name: 'unsafe.txt', text: 'text' }]), /\.ipynb or \.py/);
  assert.throws(() => Notebooks.importNotebooks([{ name: 'large.py', text: 'x'.repeat(2 * 1024 * 1024 + 1) }]), /2 MB/);
  assert.throws(() => Notebooks.importNotebooks([]), /1 and 10/);
});

test('Fabric Python exports expose header lakehouses without changing their source or interpreting ordinary Python comments', () => {
  const text = '# Fabric notebook source\n# METADATA ********************\n# META {\n# META "dependencies": {"lakehouse": {"default_lakehouse": "id", "default_lakehouse_name": "Lakehouse"}}\n# META }\n# CELL ********************\nprint(1)\n';
  const doc = Notebooks.document(text, '.py');
  assert.equal(doc.text, text);
  assert.equal(doc.lakehouses[0].name, 'Lakehouse');
  assert.deepEqual(Notebooks.document('# META not json\nprint(1)', '.py').lakehouses, []);
});

test('lakehouse names are resolved only on requested notebook reads and lookup failures remain visible', async () => {
  const original = global.fetch, calls = [];
  const workspace = 'aaaaaaaa-0000-1111-2222-bbbbbbbbbbbb', lakehouseWorkspace = 'eeeeeeee-0000-1111-2222-bbbbbbbbbbbb';
  const id = 'cccccccc-0000-1111-2222-bbbbbbbbbbbb', lakehouse = 'dddddddd-0000-1111-2222-bbbbbbbbbbbb';
  let denied = false;
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    if (String(url).includes('/lakehouses/')) return denied ? new Response('Lakehouse denied', { status: 403 }) :
      Response.json({ displayName: 'Resolved Lakehouse', id: lakehouse });
    const payload = Buffer.from(JSON.stringify({ cells: [{ cell_type: 'code', source: 'print(1)' }],
      metadata: { dependencies: { lakehouse: { default_lakehouse: lakehouse, default_lakehouse_workspace_id: lakehouseWorkspace } } } })).toString('base64');
    return Response.json({ definition: { parts: [{ path: 'notebook-content.ipynb', payloadType: 'InlineBase64', payload }] } });
  };
  try {
    const source = { kind: 'fabric', workspace, token: 'test' };
    const bulk = await Notebooks.read(source, id);
    assert.equal(calls.length, 1);
    assert.equal(bulk.lakehouses[0].name, '');
    const shown = await Notebooks.read(source, id, { resolveLakehouses: true });
    assert.equal(shown.lakehouses[0].name, 'Resolved Lakehouse');
    assert.ok(calls.some((call) => call.method === 'GET' && call.url.endsWith(`/workspaces/${lakehouseWorkspace}/lakehouses/${lakehouse}`)));
    denied = true;
    const failed = await Notebooks.read(source, id, { resolveLakehouses: true });
    assert.match(failed.lakehouses[0].nameError, /403.*Lakehouse denied/);
    assert.equal(Notebooks.compare(bulk, failed).status, 'identical');
  } finally { global.fetch = original; }
});

test('line comparison reconstructs both sources and highlights only changed lines, including one-sided notebooks', () => {
  const a = 'same\namount = 1\nremoved\n', b = 'same\namount = 2\nadded\n';
  const result = Notebooks.lineDiff(a, b);
  assert.equal(result.A.map((line) => line.text).join(''), a);
  assert.equal(result.B.map((line) => line.text).join(''), b);
  assert.equal(result.A[0].change, ''); assert.equal(result.B[0].change, '');
  assert.equal(result.removed, 2); assert.equal(result.added, 2);
  assert.deepEqual(result.B.map((line) => line.number), [1, 2, 3]);
  assert.equal(Notebooks.lineDiff(a, a).identical, true);
  assert.equal(Notebooks.lineDiff(a, '').removed, 3);
  assert.equal(Notebooks.lineDiff('', 'no final newline').B[0].text, 'no final newline');
});

test('local folders list subfolders, read notebook source and reject files outside the selected root', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'validation-notebooks-'));
  try {
    const folder = path.join(root, 'private');
    await fs.mkdir(path.join(folder, 'Reports'), { recursive: true });
    await fs.writeFile(path.join(folder, 'ACR.py'), 'print(1)\n');
    await fs.writeFile(path.join(folder, 'Reports', 'Sales.ipynb'), JSON.stringify({ cells: [{ cell_type: 'code', source: 'sales = 1' }] }));
    await fs.writeFile(path.join(folder, 'ignore.txt'), 'not a notebook');
    await fs.writeFile(path.join(root, 'outside.py'), 'outside');
    const source = { kind: 'local', folder };
    const items = (await Notebooks.list(source)).items;
    assert.deepEqual(items.map((item) => item.name).sort(), ['ACR', 'Sales']);
    assert.equal(items.find((item) => item.name === 'Sales').folder, 'Reports');
    assert.equal((await Notebooks.read(source, 'ACR.py')).text, 'print(1)\n');
    assert.ok((await Notebooks.read(source, 'Reports\\Sales.ipynb')).text.includes('sales = 1'));
    await assert.rejects(Notebooks.read(source, '..\\outside.py'), /inside the selected folder/);
    await assert.rejects(Notebooks.read(source, 'ignore.txt'), /notebook file/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Fabric inventory follows pagination and scopes nested folder paths relative to the selection', async () => {
  const original = global.fetch, urls = [];
  const workspace = 'aaaaaaaa-0000-1111-2222-bbbbbbbbbbbb';
  global.fetch = async (url) => {
    urls.push(String(url));
    const body = String(url).includes('/folders') ? { value: [
      { id: 'reports', displayName: 'Reports' }, { id: 'sales', displayName: 'Sales', parentFolderId: 'reports' },
    ] } : String(url).includes('continuationToken=next') ?
      { value: [{ id: 'second', displayName: 'SalesAnalysis', folderId: 'sales' }] } :
      { value: [{ id: 'first', displayName: 'ACR', folderId: 'reports' }], continuationToken: 'next' };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  try {
    const result = await Notebooks.list({ kind: 'fabric', workspace, folder: 'Reports', token: 'test-token' });
    assert.deepEqual(result.items.map((item) => item.name), ['ACR', 'SalesAnalysis']);
    assert.equal(result.items[1].folder, 'Reports\\Sales');
    assert.ok(urls.some((url) => url.includes('recursive=true') && url.includes('rootFolderId=reports') && url.includes('continuationToken=next')));
  } finally { global.fetch = original; }
});

test('Fabric overlaps whole-workspace folders and items, sharing only in-flight discovery', async () => {
  const original = global.fetch, counts = { workspaces: 0, folders: 0, items: 0 };
  const workspace = 'aaaaaaaa-0000-1111-2222-bbbbbbbbbbbb';
  let releaseFolders;
  const itemsStarted = new Promise((resolve) => { releaseFolders = resolve; });
  global.fetch = async (url) => {
    if (String(url).endsWith('/workspaces')) {
      counts.workspaces++;
      await new Promise((resolve) => setImmediate(resolve));
      return Response.json({ value: [{ id: workspace, displayName: 'Parallel' }] });
    }
    if (String(url).includes('/folders')) {
      counts.folders++;
      await itemsStarted;
      return Response.json({ value: [{ id: 'folder', displayName: 'Reports' }] });
    }
    counts.items++;
    releaseFolders();
    await new Promise((resolve) => setImmediate(resolve));
    return Response.json({ value: [{ id: 'item', displayName: 'ACR', folderId: 'folder' }] });
  };
  const source = { kind: 'fabric', workspace: 'Parallel', token: 'test-token' };
  try {
    const result = await Promise.all([Notebooks.list(source), Pipelines.list(source)]);
    assert.deepEqual(counts, { workspaces: 1, folders: 1, items: 2 });
    assert.ok(result.every((inventory) => inventory.items[0].path === 'Reports\\ACR'));
    await Notebooks.list(source);
    assert.deepEqual(counts, { workspaces: 2, folders: 2, items: 3 }, 'completed inventories must not be cached');
  } finally { global.fetch = original; }
});

test('Fabric shared discovery propagates failures and is cleared for retries', async () => {
  const original = global.fetch;
  const workspace = 'aaaaaaaa-0000-1111-2222-bbbbbbbbbbbb';
  let fail = true, calls = 0;
  global.fetch = async (url) => {
    if (String(url).endsWith('/workspaces')) {
      calls++;
      await new Promise((resolve) => setImmediate(resolve));
      if (fail) return new Response('Access denied', { status: 403 });
      return Response.json({ value: [{ id: workspace, displayName: 'Retry' }] });
    }
    return Response.json({ value: [] });
  };
  const source = { kind: 'fabric', workspace: 'Retry', token: 'test-token' };
  try {
    const failed = await Promise.allSettled([Notebooks.list(source), Pipelines.list(source)]);
    assert.ok(failed.every((result) => result.status === 'rejected' && /403.*denied/.test(result.reason.message)));
    assert.equal(calls, 1);
    fail = false;
    assert.deepEqual((await Notebooks.list(source)).items, []);
    assert.equal(calls, 2);
  } finally { global.fetch = original; }
});

test('Fabric retrieves notebook definitions through async operations and surfaces permission failures', async () => {
  const original = global.fetch;
  const workspace = 'aaaaaaaa-0000-1111-2222-bbbbbbbbbbbb', id = 'cccccccc-0000-1111-2222-bbbbbbbbbbbb';
  const operation = 'dddddddd-0000-1111-2222-bbbbbbbbbbbb';
  const source = { kind: 'fabric', workspace, token: 'test-token' };
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    if (String(url).includes('/getDefinition')) return new Response(null, { status: 202, headers: { 'x-ms-operation-id': operation, 'Retry-After': '1' } });
    if (String(url).endsWith('/result')) return new Response(JSON.stringify({ definition: { parts: [{
      path: 'notebook-content.ipynb', payloadType: 'InlineBase64',
      payload: Buffer.from(JSON.stringify({ cells: [{ cell_type: 'code', source: 'print("ACR")' }] })).toString('base64'),
    }] } }), { status: 200 });
    return new Response('{"status":"Succeeded"}', { status: 200 });
  };
  try {
    assert.ok((await Notebooks.read(source, id)).text.includes('print("ACR")'));
    assert.equal(calls[0].method, 'POST');
    assert.ok(calls[0].url.endsWith('getDefinition?format=ipynb'));
    assert.ok(calls.slice(1).every((call) => call.method === 'GET'));
    global.fetch = async () => new Response('Notebook access denied', { status: 403 });
    await assert.rejects(Notebooks.read(source, id), /403.*denied/);
  } finally { global.fetch = original; }
});

test('cell-aware comparison aligns inserted cells and reports real cell and line numbers', () => {
  const doc = (sources) => Notebooks.document(JSON.stringify({ cells: sources.map((source) => ({ cell_type: 'code', source })) }), '.ipynb');
  const a = doc(['same first\n', 'x = 1\nprint(x)\n', 'same last\n']);
  const b = doc(['inserted\n', 'same first\n', 'x = 2\nprint(x)\n', 'same last\n']);
  const result = Notebooks.compare(a, b);
  assert.equal(result.status, 'changed');
  assert.equal(result.changedCells, 2);
  assert.equal(result.cells[0].sourceCell, null);
  assert.equal(result.cells[0].targetCell.number, 1);
  const updated = result.cells.find((cell) => cell.sourceCell?.number === 2);
  assert.equal(updated.targetCell.number, 3);
  assert.equal(updated.rows[0].A.number, 1);
  assert.equal(updated.rows[0].B.number, 1);
  assert.equal(updated.rows[0].A.change, 'removed');
  assert.equal(updated.rows[1].A.change, '');
  assert.equal(Notebooks.compare(a, a).status, 'identical');
  assert.equal(Notebooks.compare(null, doc([''])).status, 'missingA');
  const typeChange = structuredClone(a);
  typeChange.cells[0].type = 'markdown';
  assert.equal(Notebooks.compare(a, typeChange).status, 'changed');
});

test('Fabric folder links resolve to listed IDs and expose the full folder hierarchy', async () => {
  const original = global.fetch, urls = [];
  const workspace = 'aaaaaaaa-0000-1111-2222-bbbbbbbbbbbb';
  global.fetch = async (url) => {
    urls.push(String(url));
    return new Response(JSON.stringify(String(url).includes('/folders') ? { value: [
      { id: 'reports', displayName: 'PAF Reporting' }, { id: '237678', displayName: 'Dimensions', parentFolderId: 'reports' },
    ] } : { value: [] }), { status: 200 });
  };
  const source = { kind: 'fabric', workspace: 'Named workspace', token: 'test',
    folder: `https://msit.powerbi.com/groups/${workspace}/list?subfolderId=237678` };
  try {
    const hierarchy = await Fabric.folders(source);
    assert.equal(hierarchy.folders.find((folder) => folder.id === '237678').path, 'PAF Reporting\\Dimensions');
    const result = await Notebooks.list(source);
    assert.equal(result.folderPath, 'PAF Reporting\\Dimensions');
    assert.ok(urls.some((url) => url.includes('rootFolderId=237678')));
    await assert.rejects(Notebooks.list({ ...source, folder: source.folder.replace('237678', '999') }), /legacy Power BI.*Browse folders/);
    assert.throws(() => Fabric.workspaceLink(`https://untrusted.example/groups/${workspace}`), /Microsoft Fabric or Power BI/);
  } finally { global.fetch = original; }
});

test('pipeline comparison preserves all settings but ignores JSON object-key ordering', () => {
  const definition = { properties: { activities: [{ name: 'Copy', type: 'Copy', policy: { timeout: '00:10:00' } }],
    parameters: { Year: { type: 'int', defaultValue: 2026 } } } };
  const a = Pipelines.document(JSON.stringify(definition));
  const same = Pipelines.document(JSON.stringify({ properties: { parameters: definition.properties.parameters, activities: definition.properties.activities } }));
  assert.equal(Pipelines.compare(a, same).status, 'identical');
  const updated = structuredClone(definition);
  updated.properties.activities[0].policy.timeout = '00:20:00';
  updated.properties.activities.push({ name: 'NewActivity', type: 'Wait' });
  updated.properties.parameters.Year.defaultValue = 2027;
  const result = Pipelines.compare(a, Pipelines.document(JSON.stringify(updated)));
  assert.equal(result.status, 'identical');
  assert.equal(result.definitionStatus, 'changed');
  assert.deepEqual(result.notebooks, []);
  assert.deepEqual(result.notebookSummary, { totalA: 0, totalB: 0, identical: 0, missingA: 0, missingB: 0 });
  assert.equal(result.notebookStatus, 'identical');
  assert.deepEqual(result.activities.map(({ name, status }) => ({ name, status })),
    [{ name: 'Copy', status: 'changed' }, { name: 'NewActivity', status: 'missingA' }]);
  assert.deepEqual(result.activities[0].differences, [{ path: '/policy/timeout', sourceExists: true, targetExists: true,
    sourceValue: '00:10:00', targetValue: '00:20:00' }]);
  assert.equal(Pipelines.compare(null, a).status, 'missingA');
  assert.throws(() => Pipelines.document('{"properties":{}}'), /activities/);
});

test('pipeline activity sync is independent of pipeline settings and top-level activity order', () => {
  const definition = { properties: { activities: [{ name: 'First', type: 'Wait' }, { name: 'Second', type: 'Wait' }],
    parameters: { Year: { type: 'int', defaultValue: 2026 } } } };
  const updated = structuredClone(definition);
  updated.properties.activities.reverse();
  updated.properties.parameters.Year.defaultValue++;
  const result = Pipelines.compare(Pipelines.document(JSON.stringify(definition)), Pipelines.document(JSON.stringify(updated)));
  assert.equal(result.status, 'identical');
  assert.equal(result.definitionStatus, 'changed');
  assert.equal(result.activityStatus, 'identical');
  assert.deepEqual(result.activitySummary, { totalA: 2, totalB: 2, identical: 2, changed: 0, missingA: 0, missingB: 0 });
});

test('pipeline activities include nested loops, condition branches and Switch branches with scoped names', () => {
  const wait = () => ({ name: 'Repeated', type: 'Wait', typeProperties: { waitTimeInSeconds: 5 } });
  const definition = { properties: { activities: [
    { name: 'Loop', type: 'ForEach', typeProperties: { activities: [
      { name: 'Condition', type: 'IfCondition', typeProperties: { ifTrueActivities: [wait()], ifFalseActivities: [wait()] } },
    ] } },
    { name: 'Switch', type: 'Switch', typeProperties: { cases: [{ value: 'A', activities: [wait()] }], defaultActivities: [wait()] } },
    { name: 'Until', type: 'Until', typeProperties: { activities: [wait()] } },
  ] } };
  const updated = structuredClone(definition);
  const condition = updated.properties.activities[0].typeProperties.activities[0].typeProperties;
  condition.ifTrueActivities[0].typeProperties.waitTimeInSeconds = 10;
  condition.ifFalseActivities = [];
  updated.properties.activities[1].typeProperties.defaultActivities.push({ name: 'Added', type: 'Wait' });
  updated.properties.activities[1].typeProperties.cases[0].activities[0].type = 'Fail';
  const result = Pipelines.compare(Pipelines.document(JSON.stringify(definition)), Pipelines.document(JSON.stringify(updated)));
  const rows = new Map(result.activities.map((activity) => [activity.path, activity]));
  assert.equal(result.activityStatus, 'changed');
  assert.equal(result.activitySummary.totalA, 9);
  assert.equal(result.activitySummary.totalB, 9);
  assert.equal(rows.get('/activities/Loop/typeProperties/activities/Condition/typeProperties/ifTrueActivities/Repeated').status, 'changed');
  assert.equal(rows.get('/activities/Loop/typeProperties/activities/Condition/typeProperties/ifFalseActivities/Repeated').status, 'missingB');
  assert.equal(rows.get('/activities/Switch/typeProperties/defaultActivities/Added').status, 'missingA');
  const changedType = rows.get('/activities/Switch/typeProperties/cases/0/activities/Repeated');
  assert.equal(changedType.sourceType, 'Wait');
  assert.equal(changedType.targetType, 'Fail');
  assert.deepEqual(changedType.differences.map((difference) => difference.path), ['/type']);
  assert.equal(rows.get('/activities/Switch/typeProperties/defaultActivities/Repeated').status, 'identical');
  assert.equal(rows.get('/activities/Until/typeProperties/activities/Repeated').status, 'identical');
  assert.equal(rows.get('/activities/Loop').status, 'changed');
});

test('pipeline activity field differences retain dependencies, references, expressions and missing versus null', () => {
  const definition = { properties: { activities: [{ name: 'A/B~C', type: 'Copy',
    dependsOn: [{ activity: 'Start', dependencyConditions: ['Succeeded'] }],
    typeProperties: { referenceId: 'source-id', expression: { type: 'Expression', value: '@pipeline().parameters.Name' }, optional: null },
  }] } };
  const updated = structuredClone(definition);
  const activity = updated.properties.activities[0];
  activity.dependsOn[0].dependencyConditions = ['Completed'];
  activity.typeProperties.referenceId = 'target-id';
  activity.typeProperties.expression.value = '@pipeline().parameters.Other';
  delete activity.typeProperties.optional;
  const result = Pipelines.compare(Pipelines.document(JSON.stringify(definition)), Pipelines.document(JSON.stringify(updated)));
  assert.equal(result.activities[0].path, '/activities/A~1B~0C');
  assert.deepEqual(result.activities[0].differences.map((difference) => difference.path),
    ['/dependsOn', '/typeProperties/expression/value', '/typeProperties/optional', '/typeProperties/referenceId']);
  const optional = result.activities[0].differences[2];
  assert.equal(optional.sourceExists, true);
  assert.equal(optional.sourceValue, null);
  assert.equal(optional.targetExists, false);
});

test('pipeline activity validation rejects duplicate nested names and malformed activity collections', () => {
  const doc = (activities) => Pipelines.document(JSON.stringify({ properties: { activities } }));
  const duplicate = { name: 'Loop', type: 'ForEach', typeProperties: { activities: [{ name: 'Child' }, { name: 'Child' }] } };
  assert.throws(() => Pipelines.compare(doc([duplicate]), doc([])), /unique non-empty names/);
  assert.throws(() => Pipelines.compare(doc([{ name: ' ' }]), doc([])), /unique non-empty names/);
  assert.throws(() => Pipelines.compare(doc([{ ...duplicate, typeProperties: { activities: {} } }]), doc([])), /must be an array/);
  const empty = Pipelines.compare(doc([]), doc([]));
  assert.equal(empty.activityStatus, 'identical');
  assert.equal(empty.activitySummary.totalA, 0);
  assert.equal(Pipelines.compare(null, doc([])).activityStatus, 'missingA');
  assert.equal(Pipelines.compare(doc([]), null).activityStatus, 'missingB');
});

test('pipeline notebook sync matches exact activity names and ignores notebook settings and IDs', () => {
  const source = { properties: { activities: [
    { name: 'Dim Geography', type: 'TridentNotebook', policy: { timeout: '0.00:20:00' },
      typeProperties: { notebookId: 'source-notebook-id', workspaceId: 'source-workspace-id' } },
    { name: 'Dim Time', type: 'SynapseNotebook', policy: { timeout: '0.00:25:00' },
      typeProperties: { notebook: { referenceName: 'source-name', type: 'NotebookReference' } } },
  ] } };
  const target = { properties: { activities: [
    { name: 'Dim Geography', type: 'TridentNotebook', policy: { timeout: '1.00:00:00', retry: 4 },
      typeProperties: { notebookId: 'target-notebook-id', workspaceId: 'target-workspace-id' } },
    { name: 'Dim Time', type: 'SynapseNotebook',
      typeProperties: { notebook: { referenceName: 'target-name', type: 'NotebookReference' } } },
    { name: 'Dim Tranche', type: 'TridentNotebook',
      typeProperties: { notebookId: 'target-only-id', workspaceId: 'target-workspace-id' } },
  ] } };
  const result = Pipelines.compare(Pipelines.document(JSON.stringify(source)), Pipelines.document(JSON.stringify(target)));
  assert.equal(result.status, 'changed');
  assert.equal(result.notebookStatus, 'changed');
  assert.equal(result.definitionStatus, 'changed');
  assert.deepEqual(result.notebookSummary, { totalA: 2, totalB: 3, identical: 2, missingA: 1, missingB: 0 });
  assert.deepEqual(result.notebooks, [
    { name: 'Dim Geography', status: 'identical' },
    { name: 'Dim Time', status: 'identical' },
    { name: 'Dim Tranche', status: 'missingA' },
  ]);
});

test('pipeline notebook sync includes nested notebook activities', () => {
  const source = {
    properties: {
      activities: [
        { name: 'Loop', type: 'ForEach', typeProperties: { activities: [
          { name: 'Nested Dim', type: 'TridentNotebook', typeProperties: { notebookId: 'source-id' } },
        ] } },
        { name: 'If', type: 'IfCondition', typeProperties: {
          ifTrueActivities: [{ name: 'True Dim', type: 'TridentNotebook' }],
          ifFalseActivities: [{ name: 'False Dim', type: 'Notebook' }],
        } },
      ],
    },
  };
  const target = {
    properties: {
      activities: [
        { name: 'Loop', type: 'ForEach', typeProperties: { activities: [
          { name: 'Nested Dim', type: 'TridentNotebook', typeProperties: { notebookId: 'different-id' } },
        ] } },
        { name: 'If', type: 'IfCondition', typeProperties: {
          ifTrueActivities: [{ name: 'True Dim', type: 'TridentNotebook' }],
        } },
      ],
    },
  };
  const result = Pipelines.compare(Pipelines.document(JSON.stringify(source)), Pipelines.document(JSON.stringify(target)));
  assert.equal(result.status, 'changed');
  assert.deepEqual(result.notebookSummary, { totalA: 3, totalB: 2, identical: 2, missingA: 0, missingB: 1 });
  assert.deepEqual(result.notebooks, [
    { name: 'False Dim', status: 'missingB' },
    { name: 'Nested Dim', status: 'identical' },
    { name: 'True Dim', status: 'identical' },
  ]);
});

test('pipeline without notebook activities has synchronized notebook names', () => {
  const source = { properties: { activities: [{ name: 'Copy', type: 'Copy' }], parameters: { A: { type: 'int' } } } };
  const target = { properties: { activities: [{ name: 'Wait', type: 'Wait' }], parameters: { B: { type: 'string' } } } };
  const result = Pipelines.compare(Pipelines.document(JSON.stringify(source)), Pipelines.document(JSON.stringify(target)));
  assert.equal(result.status, 'identical');
  assert.equal(result.notebookStatus, 'identical');
  assert.deepEqual(result.notebooks, []);
});

test('Fabric pipelines use definition-only endpoints and preserve activity configuration', async () => {
  const original = global.fetch, calls = [];
  const workspace = 'aaaaaaaa-0000-1111-2222-bbbbbbbbbbbb', id = 'cccccccc-0000-1111-2222-bbbbbbbbbbbb';
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    const payload = Buffer.from('{"properties":{"activities":[{"name":"Wait","type":"Wait","typeProperties":{"waitTimeInSeconds":5}}]}}').toString('base64');
    return new Response(JSON.stringify({ definition: { parts: [{ path: 'pipeline-content.json', payloadType: 'InlineBase64', payload }] } }), { status: 200 });
  };
  try {
    const result = await Pipelines.read({ kind: 'fabric', workspace, token: 'test' }, id);
    assert.ok(result.text.includes('waitTimeInSeconds'));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'POST');
    assert.ok(calls[0].url.endsWith(`/dataPipelines/${id}/getDefinition`));
  } finally { global.fetch = original; }
});
