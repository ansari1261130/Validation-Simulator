'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const ExcelJS = require('exceljs');
const { buildXlsx } = require('../../lib/xlsx');
const { cases, fabricResponse, metadataRows, spec, modelA, modelB } = require('./cases.cjs');

const root = path.resolve(__dirname, '..', '..');
const goldenPath = path.join(__dirname, 'golden.json');
const reference = 'db49548f8488c464d2fbe9e0466dd03ab635666a';

async function startLegacy(stage, verifyHostPrerequisites = false) {
  for (const entry of ['server.js', 'lib', 'public']) {
    await fs.cp(path.join(root, entry), path.join(stage, entry), { recursive: true });
  }
  await fs.mkdir(path.join(stage, 'config'));
  await fs.writeFile(path.join(stage, 'config', 'connections.json'), '{"A":{"server":"demo:ours"}}');
  await fs.writeFile(path.join(stage, 'config', 'aliases.json'), '[]');
  await fs.mkdir(path.join(stage, 'notebook-input'));
  await fs.writeFile(path.join(stage, 'notebook-input', 'Example.py'), 'print("café")\r\n');
  const live = require(path.join(stage, 'lib/live.js'));
  live.getToken = async () => ({ source: 'synthetic fixture' });
  live.call = async (_connection, action, { query }) => {
    assert.equal(action, 'query');
    const name = /^EVALUATE INFO\.VIEW\.([A-Z]+)\(\)$/.exec(query)?.[1];
    assert.ok(name && Object.hasOwn(metadataRows, name), `Unexpected metadata query: ${query}`);
    const records = metadataRows[name];
    const fields = Object.keys(records[0] || {});
    return { columns: fields.map((name) => ({ name })), rows: records.map((row) => fields.map((field) => row[field])) };
  };
  if (!verifyHostPrerequisites) require(path.join(stage, 'lib/prereqs.js')).check = async () => ({
    node: process.version, powershell: '5.1.fixture', azAccounts: false, azCli: true, sqlServer: false,
  });

  // Bind only the isolated legacy instance to an OS-assigned port.
  const createServer = http.createServer;
  http.createServer = (...args) => {
    const server = createServer(...args);
    const listen = server.listen.bind(server);
    server.listen = (_port, host) => listen(0, host);
    return server;
  };
  let server;
  try {
    ({ server } = require(path.join(stage, 'server.js')));
  } finally {
    http.createServer = createServer;
  }
  if (!server.listening) await once(server, 'listening');
  return server;
}

async function workbookStructure(bytes) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  return workbook.worksheets.map((sheet) => {
    const cells = {};
    sheet.eachRow((row) => row.eachCell((cell) => {
      if (cell.type === ExcelJS.ValueType.Merge) return;
      cells[cell.address] = {
        value: cell.value,
        ...(Object.keys(cell.style).length ? { style: cell.style } : {}),
      };
    }));
    return {
      name: sheet.name,
      columns: sheet.columns.map(({ width, hidden }) => ({ width, hidden })),
      views: sheet.views,
      merges: sheet.model.merges,
      autofilter: sheet.autoFilter,
      cells,
    };
  });
}

async function capture(origin, spec, fetchHttp, stage) {
  const headers = {};
  if (spec.body !== undefined || spec.rawBody !== undefined) headers['Content-Type'] = 'application/json';
  if (spec.origin) headers.Origin = spec.origin;
  let request = spec.body;
  if (request?.source?.folder === '<fixture-notebook-directory>') {
    request = { ...request, source: { ...request.source, folder: path.join(stage, 'notebook-input') } };
  }
  if (spec.workbookInput) {
    request = { ...request, content: buildXlsx(spec.workbookInput).toString('base64') };
  }
  const response = await fetchHttp(origin + spec.path, {
    method: spec.method, headers, body: spec.rawBody ?? JSON.stringify(request),
    signal: AbortSignal.timeout(15000), redirect: 'manual',
  });
  const contentType = response.headers.get('content-type');
  const disposition = response.headers.get('content-disposition');
  let body;
  let bodyType = 'json';
  if (disposition?.endsWith('.xlsx"')) {
    bodyType = 'xlsx';
    body = await workbookStructure(Buffer.from(await response.arrayBuffer()));
  } else if (contentType?.startsWith('application/x-ndjson')) {
    bodyType = 'ndjson';
    const text = await response.text();
    assert.ok(text.endsWith('\n'), 'Every NDJSON event must end with a newline');
    body = text.trimEnd().split('\n').map(JSON.parse);
  } else {
    const raw = await response.text();
    try { body = JSON.parse(raw); }
    catch { bodyType = 'text'; body = raw; }
  }
  if (spec.name === 'health' || spec.name === 'prerequisites') {
    assert.match(body.node, /^v\d+\.\d+\.\d+/);
    body.node = '<node-version>';
  }
  if (spec.name === 'pivot-main-and-total') {
    for (const result of body.results) {
      assert.ok(Number.isInteger(result.ms) && result.ms >= 0);
      result.ms = '<elapsed-ms>';
    }
  }
  if (spec.name === 'notebook-upload') {
    const id = body.items[0].id;
    assert.match(id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
    assert.equal(id, body.documents[0].id);
    body.items[0].id = body.documents[0].id = '<generated-notebook-id>';
  }
  return {
    ...spec, response: {
      status: response.status, contentType, disposition, cacheControl: response.headers.get('cache-control'),
      bodyType, body,
    },
  };
}

function algorithmSnapshots() {
  const dax = require('../../lib/dax');
  const pivot = require('../../public/compare');
  const file = require('../../public/file-compare');
  const models = require('../../public/model-compare');
  const layout = { rows: [{ label: 'Month', A: [{}], B: [{}] }], cols: [], values: [{ label: 'Amount', A: [{}], B: [{}] }] };
  const options = { absTol: 0.25, okPct: 1, failPct: 5 };
  const dataA = { columns: ['ID', 'Amount'], rows: [['001', '9007199254740992'], ['002', null], ['003', 10]] };
  const dataB = { columns: ['ID', 'Amount'], rows: [['001', '9007199254740993'], ['002', 0], ['003', 10.25]] };
  const fileOptions = { keys: ['ID'], columns: ['Amount'], absolute: 0.25, percentage: 0 };
  return {
    dax: {
      pivot: { input: spec, output: dax.buildPivotDax(spec) },
      values: { input: ['Fixture', 'Code', 'a"b', 4], output: dax.buildValuesDax('Fixture', 'Code', 'a"b', 4) },
    },
    pivotCells: {
      options,
      cases: [[10.25, 10], [10.5, 10], [10.51, 10], [10, 0], [0, 0], [null, 0], [null, null]]
        .map(([a, b]) => ({ input: [a, b], output: pivot.makeCell(a, b, options) })),
    },
    fileComparison: { dataA, dataB, options: fileOptions, output: file.compare(dataA, dataB, fileOptions) },
    modelComparison: { A: modelA, B: modelB, output: models.compare(modelA, modelB) },
    monthJoin: {
      layout, options,
      A: { rows: [['Apr-2026', 10]] }, B: { rows: [['April 2026', 10]] },
      output: pivot.compare(layout, { rows: [['Apr-2026', 10]] }, { rows: [['April 2026', 10]] }, null, null, options),
    },
  };
}

async function verifyCoverage() {
  const source = await fs.readFile(path.join(root, 'server.js'), 'utf8');
  const operations = [...source.matchAll(/case '((?:GET|POST) \/api\/[\w/-]+)'/g)].map(([, operation]) => operation);
  operations.push('POST /api/export', 'POST /api/models/export');
  assert.equal(new Set(operations).size, 26);
  for (const operation of operations) {
    assert.ok(cases.some(({ method, path }) => `${method} ${path}` === operation), `Missing fixture: ${operation}`);
  }
  return operations.sort();
}

async function startSpring(jar, stage, upstreamPort) {
  const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
  const child = spawn(java, [
    '-jar', path.resolve(jar),
    '--spring.profiles.active=local',
    '--server.port=0',
    '--server.address=127.0.0.1',
    `--vsim.legacy.upstream-port=${upstreamPort}`,
    `--vsim.legacy.config-directory=${path.join(stage, 'config')}`,
  ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const lines = createInterface({ input: child.stdout });
  let port;
  let startupLog = '';
  const append = (line) => { startupLog = (startupLog + line + '\n').slice(-8000); };
  child.stderr.on('data', append);
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Spring startup timed out')), 60000);
      const finish = (error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      child.once('error', finish);
      child.once('exit', (code) => finish(new Error(`Spring exited with code ${code}`)));
      lines.on('line', (line) => {
        append(line);
        const match = /Tomcat started on port (\d+)/.exec(line);
        if (match) port = Number(match[1]);
        if (port && /Started ValidationSimulatorApplication in /.test(line)) finish();
      });
    });
    return { child, origin: `http://127.0.0.1:${port}` };
  } catch (error) {
    await stopSpring(child);
    throw new Error(`${error.message}\n${startupLog}`, { cause: error });
  }
}

async function stopSpring(child) {
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
}

async function main() {
  const [mode, jar] = process.argv.slice(2);
  const record = mode === '--record';
  assert.ok(process.argv.length === 2 || (record && process.argv.length === 3)
    || (mode === '--spring-jar' && jar && process.argv.length === 4),
    'Usage: node test/phase0/baseline.cjs [--record | --spring-jar path]');
  if (record) {
    execFileSync('git', ['diff', '--quiet', reference, '--', 'server.js', 'lib', 'public', 'package-lock.json'], { cwd: root });
  }
  const operations = await verifyCoverage();
  const dependencyRoot = path.join(await fs.realpath(root), 'node_modules');
  assert.equal(await fs.realpath(dependencyRoot), dependencyRoot, 'Expected repository-local dependencies');
  const stage = await fs.mkdtemp(path.join(dependencyRoot, '.phase0-'));
  const fetchHttp = global.fetch;
  let server;
  let spring;
  try {
    global.fetch = async (input, options) => {
      const url = new URL(input);
      assert.equal(url.origin, 'https://api.fabric.microsoft.com', 'Only synthetic Fabric calls are permitted');
      return fabricResponse(url, options);
    };
    server = await startLegacy(stage, Boolean(jar));
    const upstreamPort = server.address().port;
    if (jar) spring = await startSpring(jar, stage, upstreamPort);
    const origin = spring?.origin ?? `http://127.0.0.1:${upstreamPort}`;
    const exchanges = [];
    for (const spec of cases) {
      const exchange = await capture(origin, spec, fetchHttp, stage);
      assert.equal(exchange.response.status, spec.expectedStatus ?? 200, `${spec.name}: ${JSON.stringify(exchange.response.body)}`);
      if (spring && spec.name === 'prerequisites') {
        const host = await capture(`http://127.0.0.1:${upstreamPort}`, spec, fetchHttp, stage);
        assert.deepStrictEqual(exchange.response, host.response, 'Prerequisite scan must match Node on this host');
      }
      exchanges.push(exchange);
    }
    const actual = JSON.stringify({ reference, operations, exchanges, algorithms: algorithmSnapshots() }, null, 2) + '\n';
    if (record) {
      await fs.writeFile(goldenPath, actual);
    } else {
      const observed = JSON.parse(actual);
      const expected = JSON.parse(await fs.readFile(goldenPath, 'utf8'));
      if (spring) {
        // The real host prerequisite response was compared to Node above.
        observed.exchanges.find((exchange) => exchange.name === 'prerequisites').response.body =
          expected.exchanges.find((exchange) => exchange.name === 'prerequisites').response.body;
        // Tomcat removes optional whitespace before the charset parameter.
        for (const snapshot of [observed, expected]) {
          for (const { response } of snapshot.exchanges) {
            if (response.bodyType === 'ndjson') {
              response.contentType = response.contentType.replace(/;[ \t]+charset=/, ';charset=');
            }
          }
        }
      }
      assert.deepStrictEqual(observed, expected);
    }
    console.log(`${spring ? 'Spring bridge: ' : ''}${exchanges.length} HTTP exchanges across ${operations.length} legacy operations and 5 algorithm fixture groups`);
  } finally {
    global.fetch = fetchHttp;
    if (spring) await stopSpring(spring.child);
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    const resolved = await fs.realpath(stage);
    assert.equal(path.dirname(resolved), dependencyRoot);
    assert.match(path.basename(resolved), /^\.phase0-[a-z0-9]+$/i);
    await fs.rm(resolved, { recursive: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
