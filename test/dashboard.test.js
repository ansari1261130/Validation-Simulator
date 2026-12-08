'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

function comparisonContext() {
  const elements = new Map();
  const element = (props = {}, children = []) => ({ value: props.tag === 'select' ? children.find((child) => child?.tag === 'option')?.value || '' : '', ...props, children,
    replaceChildren(...items) { this.children = items.flat(Infinity).filter((item) => item != null && item !== false); },
    append(...items) { this.children.push(...items); },
    addEventListener(name, handler) { this[name] = handler; }, setAttribute(name, value) { this[name] = value; },
    scrollIntoView() {}, focus() {} });
  const context = vm.createContext({ structuredClone, TextDecoder, setInterval, clearInterval, savedConnections: () => [], rememberConnection: () => {},
    SetupHelp: require('../public/setup-help'), ModelCompare: require('../public/model-compare'),
    document: { querySelector: (selector) => {
      if (!elements.has(selector)) elements.set(selector, element());
      return elements.get(selector);
    } } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'core.js'), 'utf8'), context);
  context.h = (tag, props, ...children) => element({ tag, ...props }, children.flat(Infinity).filter((item) => item != null && item !== false));
  context.ConnectionCards = { element: (...args) => context.h(...args), mount: (props, ...children) => context.h('div', props, ...children),
    clear() {}, help: (help, technical) => context.h('div', {}, help.title, technical),
    updateControls: (updates) => updates.forEach(({ element, attributes }) => Object.assign(element, attributes)) };
  const streamApi = context.apiStream;
  context.apiStream = async (url, body, onEvent) => {
    const result = await context.api(url, body);
    for (const entry of result.results) onEvent({ type: 'result', ...entry });
    return result;
  };
  const walk = (node) => node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(walk)] : [];
  return { context, elements, streamApi, button: (text) => walk(elements.get('#semanticConnections')).find((node) =>
    node.tag === 'button' && node.children.includes(text)) };
}

test('shared Pivot and model server discovery deduplicates requests without caching errors or reconnects', async () => {
  const { context } = comparisonContext();
  let calls = 0, release, fail = false;
  context.api = async () => {
    calls++;
    await new Promise((resolve) => { release = resolve; });
    if (fail) throw new Error('Access denied');
    return { catalogs: ['Model'], auth: 'test' };
  };
  const conn = { server: 'powerbi://api.powerbi.com/v1.0/myorg/Shared', catalog: 'Model', token: 'token' };
  const first = context.connectServer(conn), second = context.connectServer({ ...conn, catalog: 'Other' });
  assert.equal(calls, 1);
  release();
  const [a, b] = await Promise.all([first, second]);
  a.catalogs.push('Local edit');
  assert.equal(b.catalogs.length, 1);
  fail = true;
  const denied = context.connectServer(conn);
  const rejection = assert.rejects(denied, /Access denied/);
  release(); await rejection;
  fail = false;
  const retry = context.connectServer(conn);
  assert.equal(calls, 3);
  release(); await retry;
  let separateCalls = 0;
  context.api = async () => { separateCalls++; return { catalogs: [] }; };
  await Promise.all([context.connectServer(conn), context.connectServer({ ...conn, token: 'other-token' })]);
  assert.equal(separateCalls, 2);
});

test('live comparison transport handles split UTF-8 events and rejects interrupted progress', async () => {
  const { context, streamApi } = comparisonContext();
  const events = [];
  const payload = new TextEncoder().encode('{"type":"started","A":"A","B":"B"}\n{"type":"result","A":"A","B":"B","status":"error","error":"Acc\u00e8s denied"}\n{"type":"complete","results":[{"A":"A","B":"B","status":"error"}]}\n');
  context.fetch = async () => new Response(new ReadableStream({ start(controller) {
    for (let offset = 0; offset < payload.length; offset += 3) controller.enqueue(payload.slice(offset, offset + 3));
    controller.close();
  } }), { headers: { 'Content-Type': 'application/x-ndjson' } });
  const result = await streamApi('/batch', {}, (event) => events.push(event));
  assert.equal(events[1].error, 'Acc\u00e8s denied');
  assert.equal(result.results.length, 1);
  context.fetch = async () => new Response('{"type":"started","A":"A","B":"B"}\n', { headers: { 'Content-Type': 'application/x-ndjson' } });
  await assert.rejects(streamApi('/batch', {}, () => {}), /ended before completion/);
});

test('matching live Pivot authentication is reused without overriding explicit tokens or other connections', () => {
  const { context } = comparisonContext();
  vm.runInContext(`Object.assign(state.sides.A, { server: 'powerbi://example/Private', catalog: 'Model',
    token: 'pivot-token', connected: true, schema: {} });`, context);
  const conn = { server: 'powerbi://example/Private', catalog: 'Model' };
  assert.equal(context.serverConnection(conn).token, 'pivot-token');
  assert.equal(context.serverConnection({ ...conn, token: 'explicit-token' }).token, 'explicit-token');
  assert.equal(context.serverConnection({ ...conn, server: 'powerbi://example/Prod' }).token, undefined);
  assert.equal(context.serverConnection({ ...conn, catalog: 'Other' }).token, undefined);
  vm.runInContext('state.sides.A.connected = false', context);
  assert.equal(context.serverConnection(conn).token, undefined);
});

test('model comparison reuses active Pivot settings but still reads definitions and reports XMLA errors', async () => {
  const { context, elements, button } = comparisonContext();
  vm.runInContext(`Object.assign(state.sides.A, { server: 'powerbi://api.powerbi.com/v1.0/myorg/Private',
    catalog: 'Model', token: 'test-token', connected: true, schema: { tables: [], measures: [] }, catalogs: ['Model', 'Other'] });`, context);
  const calls = [];
  context.api = async (url, body) => {
    calls.push({ url, conn: body.conn });
    throw new Error('XMLA definition access denied');
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'semantic-ui.js'), 'utf8'), context);
  await button('Use Pivot Validation A settings').onclick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/models/metadata');
  assert.equal(calls[0].conn.catalog, 'Model');
  assert.equal(calls[0].conn.token, 'test-token');
  const walk = (node) => node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(walk)] : [];
  assert.ok(walk(elements.get('#semanticConnections')).some((node) => node.children?.includes('XMLA definition access denied')));
  assert.equal(elements.get('#btnCompareModels').disabled, true);
  context.api = async (url) => {
    assert.equal(url, '/api/models/metadata');
    return { name: 'Model', measures: [{ name: 'ACR', expression: '1', table: 'Measures' }], tables: [], relationships: [] };
  };
  await button('Use Pivot Validation A settings').onclick();
  assert.ok(walk(elements.get('#semanticConnections')).some((node) => node.children?.some((text) =>
    typeof text === 'string' && text.includes('Connected - Model - Source'))));
});

test('disconnected, stale, BIM and demo Pivot settings still discover models instead of assuming definition access', async () => {
  for (const overrides of [
    { connected: false }, { schema: null }, { bim: { name: 'Local BIM' } }, { server: 'demo:ours' },
  ]) {
    const { context, button } = comparisonContext();
    context.overrides = overrides;
    vm.runInContext(`Object.assign(state.sides.A, { server: 'powerbi://api.powerbi.com/v1.0/myorg/Private',
      catalog: 'Model', connected: true, schema: { tables: [], measures: [] } }, overrides);`, context);
    const calls = [];
    context.api = async (url) => { calls.push(url); return { catalogs: ['Model'] }; };
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'semantic-ui.js'), 'utf8'), context);
    await button('Use Pivot Validation A settings').onclick();
    assert.deepEqual(calls, ['/api/connect']);
  }
});

test('notebook UI submits ten-item batches, checks the remainder and cancels before the next batch', async () => {
  const { context, elements } = comparisonContext();
  const items = Array.from({ length: 19 }, (_, i) => ({ id: `n${i}`, name: `Notebook ${i}`, folder: '' }));
  const batchSizes = [];
  let release = null;
  context.api = async (url, body) => {
    if (url.endsWith('/list')) return { items: structuredClone(items) };
    if (url.endsWith('/inventory')) return require('../lib/notebooks').inventory(body.A, body.B);
    if (url.endsWith('/compare-batch')) {
      batchSizes.push(body.pairs.length);
      if (release !== null) await new Promise((resolve) => { release = resolve; });
      return { results: body.pairs.map((pair) => ({ ...pair, status: 'identical' })) };
    }
    throw new Error(`Unexpected request ${url}`);
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'notebook-ui.js'), 'utf8'), context);
  const walk = (node) => node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(walk)] : [];
  const buttons = (selector, text) => walk(elements.get(selector)).filter((node) => node.tag === 'button' && node.children.includes(text));
  await buttons('#notebookConnections', 'Connect and list notebooks')[0].onclick();
  await buttons('#notebookConnections', 'Connect and list notebooks')[0].onclick();
  await elements.get('#btnCompareNotebooks').click();
  await buttons('#notebookResults', 'Compare next 10')[0].onclick();
  await buttons('#notebookResults', 'Compare next 10')[0].onclick();
  assert.deepEqual(batchSizes, [10, 9]);
  release = () => {};
  const running = buttons('#notebookResults', 'Compare all matched content')[0].onclick();
  assert.deepEqual(batchSizes, [10, 9, 10]);
  buttons('#notebookResults', 'Cancel content comparisons')[0].onclick();
  release(); await running;
  assert.deepEqual(batchSizes, [10, 9, 10]);
  assert.ok(walk(elements.get('#notebookResults')).some((node) =>
    node.textContent === 'Cancelled. 10 of 19 matched definitions compared; 0 failed.'));
});

test('live notebook UI reports partial completion, locks conflicting actions, and drains cancellation with explicit authorization help', async () => {
  const { context, elements } = comparisonContext(), items = Array.from({ length: 15 }, (_, i) => ({ id: String(i), name: `Notebook ${i}` }));
  let report, finish, batchCalls = 0;
  context.api = async (url, body) => url.endsWith('/list') ? { items } : require('../lib/notebooks').inventory(body.A, body.B);
  context.apiStream = async (url, body, onEvent) => {
    batchCalls++; report = onEvent;
    onEvent({ type: 'started', ...body.pairs[0] }); onEvent({ type: 'started', ...body.pairs[1] });
    await new Promise((resolve) => { finish = () => {
      for (const pair of body.pairs.slice(2)) onEvent({ type: 'result', ...pair, status: 'identical' });
      resolve();
    }; });
    return { results: body.pairs.map((pair) => ({ ...pair })) };
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'notebook-ui.js'), 'utf8'), context);
  const walk = (node) => node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(walk)] : [];
  const find = (selector, predicate) => walk(elements.get(selector)).find(predicate);
  const button = (text) => find('#notebookResults', (node) => node.tag === 'button' && node.children.includes(text));
  for (let side = 0; side < 2; side++) await find('#notebookConnections', (node) =>
    node.tag === 'button' && node.children.includes('Connect and list notebooks')).onclick();
  await elements.get('#btnCompareNotebooks').click();
  const running = button('Compare all matched content').onclick();
  report({ type: 'result', A: '1', B: '1', status: 'error', error: 'Fabric API 401: User is not authorized' });
  report({ type: 'result', A: '0', B: '0', status: 'identical' });
  const meter = find('#notebookResults', (node) => node.tag === 'progress');
  assert.equal(meter.max, 15); assert.equal(meter.value, 2);
  assert.ok(walk(elements.get('#notebookResults')).some((node) => node.textContent === '13%'));
  assert.equal(button('Compare next 10').disabled, true);
  assert.equal(button('Compare all matched content').disabled, true);
  assert.equal(button('Show Notebooks').disabled, true);
  assert.equal(button('Cancel content comparisons').disabled, false);
  button('Cancel content comparisons').onclick(); finish(); await running;
  assert.equal(batchCalls, 1);
  assert.equal(meter.value, 10);
  assert.equal(elements.get('#notebookResults')['aria-busy'], 'false');
  assert.equal(button('Cancel content comparisons').disabled, true);
  assert.equal(button('Compare next 10').disabled, false);
  assert.ok(walk(elements.get('#notebookError')).some((node) => node.children?.includes('Fabric rejected the sign-in (401)')));
  assert.ok(walk(elements.get('#notebookError')).some((node) => node.tag === 'code' && node.children.includes(' az login')));
});

test('interrupted live progress retains confirmed results and never starts another batch or claims unconfirmed completion', async () => {
  const { context, elements } = comparisonContext(), items = Array.from({ length: 15 }, (_, i) => ({ id: String(i), name: `Notebook ${i}` }));
  let batches = 0;
  context.api = async (url, body) => url.endsWith('/list') ? { items } : require('../lib/notebooks').inventory(body.A, body.B);
  context.apiStream = async (url, body, report) => {
    batches++; report({ type: 'result', ...body.pairs[0], status: 'identical' });
    throw new Error('Live progress connection ended before completion.');
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'notebook-ui.js'), 'utf8'), context);
  const walk = (node) => node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(walk)] : [];
  const find = (selector, predicate) => walk(elements.get(selector)).find(predicate);
  for (let side = 0; side < 2; side++) await find('#notebookConnections', (node) =>
    node.tag === 'button' && node.children.includes('Connect and list notebooks')).onclick();
  await elements.get('#btnCompareNotebooks').click();
  await find('#notebookResults', (node) => node.tag === 'button' && node.children.includes('Compare all matched content')).onclick();
  const meter = find('#notebookResults', (node) => node.tag === 'progress');
  assert.equal(batches, 1); assert.equal(meter.value, 1); assert.equal(meter.max, 15);
  assert.ok(walk(elements.get('#notebookResults')).some((node) => node.textContent?.startsWith('Progress connection failed. 1 of 15')));
  assert.ok(walk(elements.get('#notebookResults')).some((node) => node.children?.includes('In sync (definition)')));
});

test('offline notebook UI batches uploads and comparisons, shows lakehouses and opens the entire colored notebook', async () => {
  const { context, elements } = comparisonContext();
  const Notebooks = require('../lib/notebooks'), importSizes = [], sentDocuments = [], requests = [];
  const notebook = (amount) => ({ cells: [
    { cell_type: 'markdown', source: '# Unchanged heading' },
    { cell_type: 'code', source: `amount = ${amount}\n` },
    { cell_type: 'code', source: 'unchanged_tail = True\n' },
  ], metadata: { dependencies: { lakehouse: { default_lakehouse: 'lakehouse-id', default_lakehouse_name: 'Offline Lakehouse' } } } });
  const online = Notebooks.document(JSON.stringify(notebook(2)), '.ipynb');
  context.api = async (url, body) => {
    requests.push(url);
    if (url.endsWith('/import')) { importSizes.push(body.files.length); return Notebooks.importNotebooks(body.files); }
    if (url.endsWith('/list')) return { items: Array.from({ length: 19 }, (_, i) => ({ id: `target-${i}`, name: `Notebook ${i}` })) };
    if (url.endsWith('/inventory')) return Notebooks.inventory(body.A, body.B);
    if (url.endsWith('/compare-batch')) {
      sentDocuments.push(body.A.documents.length);
      return require('../lib/definition-batch')(body, {
        read: (source, id) => source.kind === 'upload' ? Notebooks.read(source, id) : Promise.resolve(online),
        compare: Notebooks.compare,
      });
    }
    if (url.endsWith('/read')) { assert.equal(body.resolveLakehouses, true); return online; }
    if (url.endsWith('/compare')) return Notebooks.compare(body.a, body.b);
    throw new Error(`Unexpected request ${url}`);
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'notebook-ui.js'), 'utf8'), context);
  const walk = (node) => node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(walk)] : [];
  const find = (selector, predicate) => walk(elements.get(selector)).find(predicate);
  const button = (selector, text) => find(selector, (node) => node.tag === 'button' && node.children.includes(text));
  const type = find('#notebookConnections', (node) => node['aria-label'] === 'Source connection type');
  type.onchange({ target: { value: 'upload' } });
  const files = Array.from({ length: 19 }, (_, i) => ({ name: `Notebook ${i}.ipynb`, size: 100, text: async () => JSON.stringify(notebook(1)) }));
  await find('#notebookConnections', (node) => node['aria-label'] === 'Source offline notebooks').onchange({ target: { files, value: 'files' } });
  assert.deepEqual(importSizes, [10, 9]);
  await button('#notebookConnections', 'Connect and list notebooks').onclick();
  await elements.get('#btnCompareNotebooks').click();
  await button('#notebookResults', 'Compare next 10').onclick();
  await button('#notebookResults', 'Compare next 10').onclick();
  assert.deepEqual(sentDocuments, [10, 9], 'only the active batch documents should be sent');
  const open = button('#notebookResults', 'Show Notebooks');
  const actions = find('#notebookResults', (node) => node.class === 'artifact-actions');
  assert.equal(actions.children.filter((node) => node.tag === 'button').length, 2);
  await open.onclick();
  assert.equal(open.textContent, 'Hide Notebooks');
  assert.equal(requests.filter((url) => url.endsWith('/read')).length, 1, 'offline notebook reads must stay in memory');
  const textPresent = (text) => walk(elements.get('#notebookResults')).some((node) => node.children?.includes(text));
  assert.equal(textPresent('Offline Lakehouse'), true);
  assert.equal(textPresent('lakehouse-id'), true);
  assert.equal(textPresent('unchanged_tail = True'), false);
  const view = find('#notebookResults', (node) => node['aria-label'] === 'Notebook view');
  view.value = 'whole'; view.change();
  assert.equal(textPresent('unchanged_tail = True'), true);
  assert.ok(walk(elements.get('#notebookResults')).some((node) => node.class === 'diff-code-line diff-removed'));
  assert.ok(walk(elements.get('#notebookResults')).some((node) => node.class === 'diff-code-line diff-added'));
  assert.ok(walk(elements.get('#notebookResults')).filter((node) => node.class?.startsWith('diff-cell')).every((node) => !node.hidden && node.open));
  await open.onclick();
  assert.equal(open.textContent, 'Show Notebooks');
});

test('sidebar tracks embedded module changes and switches existing utility without reloading its state', async () => {
  class Emitter {
    listeners = new Set();
    event = (listener) => { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; };
    fire(value) { for (const listener of this.listeners) listener(value); }
    dispose() { this.listeners.clear(); }
  }
  const panels = [];
  const makeView = () => {
    const messages = new Emitter(), disposed = new Emitter();
    return { webview: { html: '', options: {}, sent: [], onDidReceiveMessage: messages.event,
      postMessage: async function (message) { this.sent.push(message); return true; } },
    onDidDispose: disposed.event, reveal() {}, async receive(message) { for (const listener of messages.listeners) await listener(message); } };
  };
  const vscode = { EventEmitter: Emitter, ViewColumn: { Two: 2, One: 1, Beside: -2 },
    window: { createWebviewPanel: () => { const panel = makeView(); panels.push(panel); return panel; } } };
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'dashboard.ts'), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: (id) => { assert.equal(id, 'vscode'); return vscode; }, URL });
  const server = { start: async () => true, isRunning: () => true, getUrl: () => 'http://127.0.0.1:5187' };
  const dashboard = new exports.Dashboard({ subscriptions: [] }, server);
  const sidebar = makeView(), provider = new exports.DashboardViewProvider(server, dashboard);
  await provider.resolveWebviewView(sidebar);
  await dashboard.openUtility('pivot');
  const panel = panels[0], html = panel.webview.html;
  assert.match(html, /validationSimulator\.moduleChanged/);
  assert.match(html, /validationSimulator\.selectModule/);
  await panel.receive({ type: 'moduleChanged', module: 'notebooks' });
  assert.match(sidebar.webview.html, /id="notebooks"[^>]*aria-pressed="true"/);
  assert.match(sidebar.webview.html, /id="pivot"[^>]*aria-pressed="false"/);
  await sidebar.receive({ command: 'pipelines' });
  assert.equal(panels.length, 1);
  assert.equal(panel.webview.html, html);
  assert.equal(panel.webview.sent[0].module, 'pipelines');
  assert.match(sidebar.webview.html, /id="pipelines"[^>]*aria-pressed="true"/);
  await panel.receive({ type: 'moduleChanged', module: 'unknown-module' });
  assert.equal(dashboard.activeModule, 'pipelines');
});
