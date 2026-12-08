'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildPivotDax, buildValuesDax, literal } = require('../lib/dax');
const { buildXlsx } = require('../lib/xlsx');
const demo = require('../lib/demo');
const Compare = require('../public/compare');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`FAIL  ${name}\n      ${e.message}`); process.exitCode = 1; }
}

test('aliases: groups merge transitively, validate strictly, parse and format round-trip, and the store writes atomically', () => {
  const Aliases = require('../public/aliases');
  const store = require('../lib/aliasstore');
  assert.deepStrictEqual(Aliases.clean([['ACR', 'Azure Consumed Revenue Actual'], ['azure consumed revenue actual', 'Azure Consumed Revenue Actual MTD'], ['Plan', 'Budget']]),
    [['ACR', 'Azure Consumed Revenue Actual', 'Azure Consumed Revenue Actual MTD'], ['Plan', 'Budget']]);
  assert.deepStrictEqual(Aliases.clean([['A  B', 'a-b', 'C']]), [['A B', 'C']]);
  assert.deepStrictEqual(Aliases.learn([['ACR', 'Actual']], 'Actual', 'Actual MTD'), [['ACR', 'Actual', 'Actual MTD']]);
  assert.strictEqual(Aliases.sameGroup([['ACR', 'Actual']], 'acr', ' ACTUAL '), true);
  assert.strictEqual(Aliases.sameGroup([['ACR', 'Actual'], ['X', 'Y']], 'acr', 'Y'), false);
  for (const bad of ['nope', [['one']], [['a', 5]], [['a', '!!!']], [[['a'], 'b']], [['a', 'x'.repeat(201)]]]) assert.throws(() => Aliases.clean(bad));
  assert.throws(() => Aliases.clean(Array.from({ length: 2001 }, (_, i) => [`a${i}`, `b${i}`])), /At most/);
  const text = 'ACR = Azure Consumed Revenue Actual = Azure Consumed Revenue Actual MTD\n# note\n\nPlan=Budget';
  assert.deepStrictEqual(Aliases.parse(text), [['ACR', 'Azure Consumed Revenue Actual', 'Azure Consumed Revenue Actual MTD'], ['Plan', 'Budget']]);
  assert.deepStrictEqual(Aliases.parse(Aliases.format(Aliases.parse(text))), Aliases.parse(text));
  assert.throws(() => Aliases.parse('ACR = A\nlonely'), /Line 2/);
  const file = path.join(os.tmpdir(), `vsim-aliases-${process.pid}.json`);
  try {
    assert.deepStrictEqual(store.save(file, [['ACR', 'Actual'], ['Actual', 'Actual MTD']]), [['ACR', 'Actual', 'Actual MTD']]);
    assert.deepStrictEqual(store.read(file), [['ACR', 'Actual', 'Actual MTD']]);
    assert.throws(() => store.save(file, [['only']]), /at least two/);
    assert.deepStrictEqual(store.read(file), [['ACR', 'Actual', 'Actual MTD']]);
    assert.strictEqual(fs.readdirSync(os.tmpdir()).some((f) => f.startsWith(`vsim-aliases-${process.pid}.json.`)), false);
    fs.writeFileSync(file, '{broken');
    assert.deepStrictEqual(store.read(file), []);
  } finally { fs.rmSync(file, { force: true }); }
  const shipped = store.read(path.join(__dirname, '..', 'config', 'aliases.json'));
  assert.ok(Aliases.sameGroup(shipped, 'ACR', 'Azure Consumed Revenue Actual MTD'));
  assert.ok(Aliases.sameGroup(shipped, 'Azure Consumed Revenue Actual', 'Azure Consumed Revenue Actual MTD'));
});

test('setup help: the real sign-in and SqlServer errors become actionable steps, and unknown errors are left alone', () => {
  const Help = require('../public/setup-help');
  const prereqs = require('../lib/prereqs');
  const tokenError = "Could not obtain a token. Az.Accounts: The specified module 'Az.Accounts' was not loaded because no valid module file was found in any module directory. || az cli: The term 'az' is not recognized as the name of a cmdlet, function, script file, or operable program. Check the spelling of the name, or if a path was included, verify that the path is correct and try again.. Sign in once from a PowerShell window with \"Connect-AzAccount\" (or \"az login\"), then press Connect again — or paste an access token under \"Advanced: sign-in / token\".";
  const missing = Help.explain(tokenError);
  assert.strictEqual(missing.kind, 'signin-tools-missing');
  assert.ok(missing.steps.some((s) => s.command === Help.INSTALL_AZ));
  assert.ok(missing.steps.some((s) => s.command === 'az login'));
  assert.ok(missing.steps.some((s) => /paste an access token/.test(s.text)));
  const sqlError = "Analysis Services worker stopped: SqlServer PowerShell module not found. Install it with: Install-Module SqlServer -Scope CurrentUser At C:\\Users\\x\\asworker.ps1:14";
  const sql = Help.explain(sqlError);
  assert.strictEqual(sql.kind, 'sqlserver-missing');
  assert.ok(sql.steps.some((s) => s.command === Help.INSTALL_SQL));
  assert.strictEqual(Help.explain('Could not obtain a token. No cached Az sign-in. Sign in once').kind, 'signin');
  assert.strictEqual(Help.explain('Sign-in timed out after 5 minutes. Sign in once').kind, 'signin-timeout');
  for (const other of ['Workspace "X" was not found', 'Cannot reach "GPSHUBAS". Check the server name', '', null, undefined]) assert.strictEqual(Help.explain(other), null);
  const list = Help.checklist({ node: 'v22', powershell: '5.1', azAccounts: false, azCli: false, sqlServer: false });
  assert.deepStrictEqual(list.map((i) => i.ok), [true, true, false, false]);
  assert.strictEqual(Help.checklist({ node: 'v22', powershell: '5.1', azAccounts: false, azCli: true, sqlServer: true }).every((i) => i.ok), true);
  assert.strictEqual(Help.checklist({ node: 'v22', powershell: '', azAccounts: true, azCli: false, sqlServer: true })[1].ok, false);
  assert.deepStrictEqual(prereqs.parse('noise\n{"powershell":"5.1.1","azAccounts":true,"azCli":false,"sqlServer":"yes"}\n'),
    { node: process.version, powershell: '5.1.1', azAccounts: true, azCli: false, sqlServer: false });
  assert.throws(() => prereqs.parse('nothing'), /no result/);
});

test('dax: pivot with rows, filters and measure', () => {
  const dax = buildPivotDax({
    rows: [{ table: 'Partner', column: 'PartnerOne Name' }],
    cols: [],
    filters: [{ table: "Date", column: "Fiscal Month", type: 'string', values: ['Jul "26', null] }, { table: 'T', column: 'N', type: 'number', values: [1, 2.5] }],
    values: [{ measure: 'ACR' }],
  });
  assert.match(dax, /SUMMARIZECOLUMNS\(\n {2}'Partner'\[PartnerOne Name\],/);
  assert.match(dax, /TREATAS\(\{"Jul ""26", BLANK\(\)\}, 'Date'\[Fiscal Month\]\)/);
  assert.match(dax, /TREATAS\(\{1, 2\.5\}, 'T'\[N\]\)/);
  assert.match(dax, /"V1", \[ACR\]/);
  assert.match(dax, /ORDER BY 'Partner'\[PartnerOne Name\]$/);
});

test('dax: quoting and escaping', () => {
  assert.strictEqual(buildPivotDax({ rows: [], cols: [], filters: [], values: [{ measure: 'A]B' }] }).includes('[A]]B]'), true);
  assert.match(buildPivotDax({ rows: [{ table: "O'Neil", column: 'x]y' }], values: [{ measure: 'm' }] }), /'O''Neil'\[x\]\]y\]/);
  assert.strictEqual(literal('2026-07-01T00:00:00', 'date'), 'DATE(2026, 7, 1)');
  assert.strictEqual(literal('2026-07-01T05:06:07', 'date'), 'DATE(2026, 7, 1) + TIME(5, 6, 7)');
  assert.strictEqual(literal(true, 'boolean'), 'TRUE()');
});

test('dax: rejects duplicates and empty values', () => {
  assert.throws(() => buildPivotDax({ rows: [{ table: 'A', column: 'b' }], cols: [{ table: 'a', column: 'B' }], values: [{ measure: 'm' }] }), /more than once/);
  assert.throws(() => buildPivotDax({ rows: [], cols: [], values: [] }), /at least one value/);
});

test('dax: values query with search', () => {
  const d = buildValuesDax('T', 'C', 'x"y', 500);
  assert.match(d, /TOPN\(501, FILTER\(VALUES\('T'\[C\]\), CONTAINSSTRING\('T'\[C\] & "", "x""y"\)\)/);
});

const layout = (extra = {}) => ({
  rows: [{ label: 'Unit', A: [{}], B: [{}, {}], valueMap: { 'UK | SMB': 'UK - SMB', 'UK | ENT': 'UK - ENT' } }],
  cols: [],
  values: [{ label: 'ACR', A: [{}], B: [{}] }],
  ...extra,
});

test('compare: join, diff, variance, status, key mapping, onlyA/onlyB', () => {
  const resA = { rows: [['UK - SMB', 100], ['UK - ENT', 200], ['FR - SMB', 50]] };
  const resB = { rows: [['UK', 'smb ', 100.05], ['UK', 'ENT', 210], ['DE', 'SMB', 7]] };
  const totA = { rows: [[350]] };
  const totB = { rows: [[317.05]] };
  const c = Compare.compare(layout(), resA, resB, totA, totB);
  const by = Object.fromEntries(c.rows.map((r) => [r.display[0], r]));
  assert.strictEqual(Object.keys(by).length, 4);
  const smb = by['UK - SMB'].cells[0][0];
  assert.strictEqual(smb.status, 'ok');
  assert.ok(Math.abs(smb.diff - -0.05) < 1e-9);
  assert.ok(Math.abs(smb.pct - (-0.05 / 100.05) * 100) < 1e-9);
  assert.strictEqual(by['UK - ENT'].cells[0][0].status, 'fail');
  assert.ok(Math.abs(by['UK - ENT'].cells[0][0].pct - -4.7619047619) < 1e-6);
  assert.strictEqual(by['FR - SMB'].status, 'onlyA');
  assert.strictEqual(by['DE | SMB'].status, 'onlyB');
  assert.strictEqual(c.summary.ok, 1);
  assert.strictEqual(c.summary.fail, 1);
  assert.strictEqual(c.summary.onlyA, 1);
  assert.strictEqual(c.summary.onlyB, 1);
  assert.strictEqual(by['UK - SMB'].inA, true);
  assert.strictEqual(by['UK - SMB'].inB, true);
  assert.strictEqual(by['UK - ENT'].inA, true);
  assert.strictEqual(by['UK - ENT'].inB, true);
  assert.strictEqual(by['FR - SMB'].inA, true);
  assert.strictEqual(by['FR - SMB'].inB, false);
  assert.strictEqual(by['DE | SMB'].inA, false);
  assert.strictEqual(by['DE | SMB'].inB, true);
  assert.strictEqual(c.totals[0][0].a, 350);
  assert.ok(Math.abs(c.totals[0][0].diff - 32.95) < 1e-9);
});

test('compare: calendar months join across spellings (Apr-2026 = April 2026) and sort chronologically, without a value map', () => {
  const same = [['Apr-2026', 'April 2026'], ['Apr 2026', 'April, 2026'], ['apr-2026', 'APRIL  2026'], ['Sep-2026', 'September 2026'], ['Sept 2026', 'Sep-2026'],
    ['2026 Apr', 'April-2026'], ['2026-04', 'Apr-2026'], ['04/2026', 'April 2026'], ['4/2026', 'Apr 2026'], ['Apr. 2026', 'April 2026']];
  for (const [a, b] of same) assert.strictEqual(Compare.canon(a), Compare.canon(b), `${a} = ${b}`);
  for (const [a, b] of [['Apr-2026', 'May-2026'], ['Apr-2026', 'Apr-2027'], ['Mar-2026', 'Mar-2025']]) assert.notStrictEqual(Compare.canon(a), Compare.canon(b), `${a} != ${b}`);
  // Only whole month+year labels are recognised; anything else keeps its normalised text.
  for (const text of ['FY27 Apr', 'Apr-26', 'April', 'May', 'Apr 2026 Plan', 'Marketing 2026', 'Mon 2026', '13/2026', 'Sep 15 2026', 'Q1 2026', '2026']) {
    assert.strictEqual(Compare.monthKey(text), null, text);
    assert.strictEqual(Compare.canon(text), Compare.norm(text), text);
  }
  assert.strictEqual(Compare.canon('Area | April 2026'), Compare.canon('area | Apr-2026'));
  assert.strictEqual(Compare.monthKey('April, 2026'), 'month:2026-04');

  const L = { rows: [{ label: 'M', A: [{}], B: [{}], valueMap: {} }], cols: [], values: [{ label: 'ACR', A: [{}], B: [{}] }] };
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const full = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const a = { rows: [...months].reverse().map((m, i) => [`${m}-2026`, 100 + i]) };
  const b = { rows: full.map((m, i) => [`${m} 2026`, 111 - i]) };
  const c = Compare.compare(L, a, b, { rows: [[1]] }, { rows: [[1]] });
  assert.strictEqual(c.rows.length, 12);
  assert.ok(c.rows.every((r) => r.inA && r.inB), 'every month is in both models');
  assert.strictEqual(c.summary.onlyA + c.summary.onlyB, 0);
  assert.deepStrictEqual(c.rows.map((r) => r.display[0]), months.map((m) => `${m}-2026`));
  // a December in an earlier year sorts first; mixed month and plain labels keep working
  const mixed = Compare.compare(L, { rows: [['Jan-2026', 1], ['Dec-2025', 2], ['Total plan', 3]] }, { rows: [['January 2026', 1], ['December 2025', 2], ['Total plan', 3]] }, null, null);
  assert.deepStrictEqual(mixed.rows.map((r) => r.display[0]).slice(0, 2), ['Dec-2025', 'Jan-2026']);
  assert.strictEqual(mixed.summary.onlyA + mixed.summary.onlyB, 0);
  // an explicit value map still wins, and columns / totals join the same way
  const C = { rows: [], cols: [{ label: 'M', A: [{}], B: [{}], valueMap: {} }], values: [{ label: 'v', A: [{}], B: [{}] }] };
  const cc = Compare.compare(C, { rows: [['Apr-2026', 5], ['May-2026', 6]] }, { rows: [['April 2026', 5], ['May 2026', 6]] }, { rows: [['Apr-2026', 5], ['May-2026', 6]] }, { rows: [['April 2026', 5], ['May 2026', 6]] });
  assert.strictEqual(cc.cols.length, 2);
  assert.ok(cc.totals.every((t) => t[0].status === 'ok'));
  const spellings = Compare.monthSpellings('Apr-2026');
  for (const s of ['april 2026', 'apr 2026', 'april, 2026', 'apr-2026', '2026-04', '04/2026', '4/2026', '2026 april']) assert.ok(spellings.includes(s), s);
  assert.ok(Compare.monthSpellings('Sep-2026').includes('sept 2026'));
  assert.deepStrictEqual(Compare.monthSpellings('FY27 Apr'), []);
  for (const s of Compare.monthSpellings('Apr-2026')) assert.strictEqual(Compare.canon(s), 'month:2026-04', s);
});

test('compare: thresholds, zero baseline and column pivot', () => {
  const o = { okPct: 0.1, failPct: 1, absTol: 0.005 };
  assert.strictEqual(Compare.cellStatus(100.5, 100, o), 'warn');
  assert.strictEqual(Compare.cellStatus(103, 100, o), 'fail');
  assert.strictEqual(Compare.cellStatus(5, 0, o), 'fail');
  assert.strictEqual(Compare.cellStatus(0, 0, o), 'ok');
  assert.strictEqual(Compare.makeCell(5, 0, o).pct, null);
  assert.strictEqual(Compare.makeCell(0, 0, o).pct, 0);
  const L = {
    rows: [{ label: 'P', A: [{}], B: [{}], valueMap: {} }],
    cols: [{ label: 'M', A: [{}], B: [{}], valueMap: { 'July, 2026': 'FY27 Jul' } }],
    values: [{ label: 'v1', A: [{}], B: [{}] }, { label: 'v2', A: [{}], B: [{}] }],
  };
  const a = { rows: [['X', 'FY27 Jul', 1, 10], ['X', 'FY27 Aug', 2, 20]] };
  const b = { rows: [['x', 'July, 2026', 1, 11], ['X', 'FY27 Aug', 2, 20]] };
  const c = Compare.compare(L, a, b, { rows: [['FY27 Jul', 1, 10], ['FY27 Aug', 2, 20]] }, { rows: [['July, 2026', 1, 11], ['FY27 Aug', 2, 20]] });
  assert.strictEqual(c.cols.length, 2);
  assert.strictEqual(c.rows.length, 1);
  assert.strictEqual(c.rows[0].cells[1][1].status, 'fail');
  assert.strictEqual(c.rows[0].cells[0][1].status, 'ok');
  assert.strictEqual(c.rows[0].cells[1][0].status, 'ok');
  // grand totals must honour the column value map on side B (key "July, 2026" -> "FY27 Jul")
  assert.strictEqual(c.totals[1][0].b, 1);
  assert.strictEqual(c.totals[1][1].b, 11);
  assert.strictEqual(c.totals[1][1].status, 'fail');
  assert.strictEqual(c.totals[0][1].status, 'ok');
});

test('compare: no rows / no columns layout yields one total row', () => {
  const L = { rows: [], cols: [], values: [{ label: 'v', A: [{}], B: [{}] }] };
  const c = Compare.compare(L, { rows: [[100]] }, { rows: [[100]] }, { rows: [[100]] }, { rows: [[100]] });
  assert.strictEqual(c.rows.length, 1);
  assert.strictEqual(c.rows[0].status, 'ok');
});

test('demo provider: pivot respects filters and returns positional columns', () => {
  const r = demo.pivot('demo:ours', {
    rows: [{ table: 'Partner', column: 'PartnerOne Name' }], cols: [],
    filters: [{ table: 'Date', column: 'Fiscal Month Short', type: 'string', values: ['FY27 Jul'] }],
    values: [{ measure: 'ACR' }],
  });
  assert.strictEqual(r.columns.length, 2);
  assert.ok(r.rows.length > 0 && typeof r.rows[0][1] === 'number');
  const total = demo.pivot('demo:ours', { rows: [], cols: [], filters: [], values: [{ measure: 'ACR' }] });
  const allRows = demo.pivot('demo:ours', { rows: [{ table: 'Partner', column: 'PartnerOne Name' }], cols: [], filters: [], values: [{ measure: 'ACR' }] });
  const sum = allRows.rows.reduce((s, x) => s + x[1], 0);
  assert.ok(Math.abs(sum - total.rows[0][0]) < 1e-6);
});

test('xlsx: produces a valid zip with expected parts', () => {
  const buf = buildXlsx({
    sheets: [{
      name: 'Comparison',
      cells: [[{ v: 'Hdr', fill: 'hdr' }, { v: 1234.5, f: 'num', fill: 'ok' }, { formula: 'N(B1)*2', v: 2469, f: 'num' }, { v: 0.0123, f: 'pct' }, { v: 'a<b&c', b: true }]],
      merges: [[0, 0, 0, 1]], widths: [20, 12], freeze: { row: 1, col: 1 }, autofilter: 'A1:E1',
    }, { name: 'Bad:/Name?*[x]', cells: [] }],
  });
  assert.strictEqual(buf.readUInt32LE(0), 0x04034b50);
  assert.strictEqual(buf.readUInt32LE(buf.length - 22), 0x06054b50);
  assert.strictEqual(buf.readUInt16LE(buf.length - 22 + 10), 7);
  const out = path.join(os.tmpdir(), 'vsim-test.xlsx');
  fs.writeFileSync(out, buf);
  console.log(`      wrote ${out} (${buf.length} bytes)`);
});

console.log(`\n${passed} test(s) passed${process.exitCode ? ' — with failures' : ''}`);
