'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const BulkFilter = require('../public/bulk-filter');
const Compare = require('../public/file-compare');
const { parseCsv, importFile } = require('../lib/file-import');
const { buildXlsx } = require('../lib/xlsx');
const data = (columns, rows, name = 'test.csv') => ({ columns, rows, name });
const options = { keys: ['ID'], columns: ['ID', 'Revenue'], absolute: 0, percentage: 0 };

test('bulk parser accepts all separators, quotes, deduplication, blanks and typed values', () => {
  assert.deepEqual(BulkFilter.parse('12001,12002 12003\r\n12001'), ['12001', '12002', '12003']);
  assert.deepEqual(BulkFilter.parse('"UK & Ireland", "A ""quoted"" name" (blank)'), ['UK & Ireland', 'A "quoted" name', null]);
  assert.deepEqual(BulkFilter.parse('1, 2 3', 'number'), [1, 2, 3]);
  assert.deepEqual(BulkFilter.parse('TRUE false', 'boolean'), [true, false]);
  assert.throws(() => BulkFilter.parse('1no', 'number'), /Invalid numeric/);
  assert.throws(() => BulkFilter.parse('9007199254740993', 'number'), /precision/);
  assert.throws(() => BulkFilter.parse('yes', 'boolean'), /Invalid boolean/);
  assert.throws(() => BulkFilter.parse('"not closed'), /Close the quoted/);
});

test('CSV parses quoted commas, escaped quotes, CRLF, embedded newlines and custom delimiters', async () => {
  assert.deepEqual(parseCsv('\uFEFFID,Name\r\n001,"A, B"\r\n2,"C ""D""\nE"\r\n'),
    [['ID', 'Name'], ['001', 'A, B'], ['2', 'C "D"\nE']]);
  assert.deepEqual(parseCsv('ID;Name\n1;Test', ';'), [['ID', 'Name'], ['1', 'Test']]);
  assert.throws(() => parseCsv('ID\n"unclosed'), /unclosed/);
  assert.throws(() => parseCsv('ID\n"closed"wrong'), /Malformed/);
  const csv = async (text) => importFile({ name: 'data.csv', content: Buffer.from(text).toString('base64') });
  await assert.rejects(csv('ID,ID\n1,2'), /duplicate column/);
  await assert.rejects(csv('ID,\n1,2'), /headers cannot be blank/);
  await assert.rejects(csv('ID\n1,2'), /more cells/);
  const result = await csv('ID,Revenue\n001,\n2,0\n');
  assert.deepEqual(result.sheets[0].rows, [['001', null], ['2', '0']]);
});

test('file comparison aligns composite keys independent of order and reports column and record differences', () => {
  const a = data(['ID', 'Month', 'Revenue', 'OnlyA'], [['1', 'Jul', '10', 'a'], ['2', 'Jul', '20', 'b'], ['3', 'Jul', 30, null]]);
  const b = data(['Revenue', 'Month', 'ID', 'OnlyB'], [[21, 'Jul', 2, 'b'], [10, 'Jul', 1, 'a'], [40, 'Jul', 4, null]]);
  const result = Compare.compare(a, b, { ...options, keys: ['ID', 'Month'] });
  assert.equal(result.summary.matched, 1);
  assert.equal(result.summary.mismatched, 1);
  assert.equal(result.summary.missingA, 1);
  assert.equal(result.summary.missingB, 1);
  assert.deepEqual(result.records.find((r) => r.status === 'mismatched').differences, ['Revenue']);
  assert.deepEqual(result.schema.onlyA, ['OnlyA']);
  assert.deepEqual(result.schema.onlyB, ['OnlyB']);
  assert.equal(Compare.compare(a, b, { ...options, columns: ['ID'] }).summary.matched, 2);
  assert.throws(() => Compare.compare(a, b, { ...options, keys: [] }), /key column/);
  assert.throws(() => Compare.compare(a, b, { ...options, columns: ['OnlyA'] }), /both files/);
  assert.equal(Compare.columns(data(['ID'], []), data(['id'], [])).common.length, 0);
});

test('duplicates, null keys, null versus zero and numeric tolerances have explicit semantics', () => {
  const a = data(['ID', 'Revenue'], [['1', 10], ['1', 11], [null, 1], ['2', null], ['3', '001'], ['4', 100]]);
  const b = data(['ID', 'Revenue'], [[1, 10], [2, 0], [3, 1], [4, 101]]);
  const result = Compare.compare(a, b, options);
  assert.equal(result.summary.duplicateGroups, 1);
  assert.equal(result.summary.duplicateRowsA, 2);
  assert.equal(result.summary.duplicateRowsB, 1);
  assert.equal(result.summary.nullKeyA, 1);
  assert.equal(result.summary.mismatched, 3);
  assert.equal(result.records.filter((r) => r.status === 'duplicate').length, 3);
  assert.equal(Compare.equal(null, 0, 0, 0), false);
  assert.equal(Compare.equal(null, '', 0, 0), true);
  assert.equal(Compare.equal(100, 101, 0, 1), true);
  assert.equal(Compare.equal(100, 101, 1, 0), true);
  assert.equal(Compare.equal(1, 0, 0, 100), false);
  assert.equal(Compare.equal('test', 'Test', 0, 0), false);
  assert.throws(() => Compare.compare(a, b, { ...options, absolute: -1 }), /non-negative/);
});

test('bulk file filters combine across columns and sides without losing leading-zero IDs', () => {
  const a = data(['ID', 'Month', 'Revenue'], [['001', 'Jul', 1], ['2', 'Aug', 2], ['3', 'Jul', 3]]);
  const rule = { column: 'ID', mode: 'exclude', values: ['001'] };
  const result = Compare.compare(a, a, { ...options, filtersA: [rule, { column: 'Month', mode: 'include', values: ['Jul'] }] });
  assert.equal(result.summary.comparedA, 1);
  assert.equal(result.summary.matched, 1);
  assert.equal(result.summary.missingA, 2);
  assert.throws(() => Compare.compare(a, a, { ...options, filtersA: [{ ...rule, column: 'Missing' }] }), /missing/);
  assert.equal(a.rows.length, 3);
});

test('XLSX imports multiple sheets, cached formulas, dates, literal strings, booleans and blanks', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Data');
  sheet.addRow(['ID', 'Revenue', 'Date', 'Flag', 'Note']);
  sheet.addRow(['001', { formula: '1+2', result: 3 }, new Date('2026-07-01T00:00:00Z'), false, '=literal']);
  workbook.addWorksheet('Second').addRows([['ID', 'Revenue'], ['2', null]]);
  const content = Buffer.from(await workbook.xlsx.writeBuffer()).toString('base64');
  const parsed = await importFile({ name: 'test.xlsx', content });
  assert.deepEqual(parsed.sheets.map((s) => s.sheet), ['Data', 'Second']);
  assert.deepEqual(parsed.sheets[0].rows, [['001', 3, '2026-07-01T00:00:00.000Z', false, '=literal']]);
  assert.equal(parsed.formulaCount, 1);
  sheet.getCell('B2').value = { formula: '1+2' };
  await assert.rejects(importFile({ name: 'bad.xlsx', content: Buffer.from(await workbook.xlsx.writeBuffer()).toString('base64') }), /no cached result/);
  await assert.rejects(importFile({ name: 'bad.xls', content }), /\.xls is not supported/);
  await assert.rejects(importFile({ name: 'bad.xlsx', content: Buffer.from('not a workbook').toString('base64') }), /ZIP/);
});

test('Excel export preserves all comparison details, source names, schema gaps and bulk filter metadata', async () => {
  const a = data(['ID', 'Revenue', 'A only'], [['1', 10, 'x'], ['2', null, 'y']], 'first.csv');
  const b = data(['ID', 'Revenue'], [['1', 11], ['3', '=not a formula']], 'second.xlsx');
  const result = Compare.compare(a, b, { ...options, filtersA: [{ column: 'ID', mode: 'exclude', values: ['999'] }] });
  const sheets = Compare.sheets(result, a, b);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buildXlsx({ sheets }));
  assert.deepEqual(workbook.worksheets.map((s) => s.name), ['Summary', 'File 1 Results', 'File 2 Results']);
  assert.equal(workbook.getWorksheet('File 1 Results').rowCount, a.rows.length + 1);
  assert.equal(workbook.getWorksheet('File 2 Results').rowCount, b.rows.length + 1);
  const metadata = workbook.getWorksheet('Summary').getSheetValues().flat(2);
  assert.ok(metadata.includes('first.csv'));
  assert.ok(metadata.includes('Column only in File 1'));
  assert.ok(metadata.includes('File 1 exclude: ID'));
  assert.ok(metadata.includes('999'));
  const output = workbook.getWorksheet('File 2 Results');
  assert.equal(output.getRow(3).getCell(4).value, '=not a formula');
  assert.equal(output.getRow(3).getCell(4).type, ExcelJS.ValueType.String);
  assert.deepEqual(workbook.getWorksheet('File 1 Results').getRow(1).values, output.getRow(1).values);
});

test('mapped selections compare differently named columns and preserve per-source results with identical schema', () => {
  const a = data(['PartnerID', 'Revenue'], [['1', 10], ['2', 20], ['3', 30]]);
  const b = data(['TPID', 'Amount'], [['2', 21], ['1', 10], ['4', 40]]);
  const mapped = { keyPairs: [{ A: 'PartnerID', B: 'TPID' }],
    valuePairs: [{ A: 'PartnerID', B: 'TPID' }, { A: 'Revenue', B: 'Amount' }] };
  const result = Compare.compare(a, b, mapped);
  assert.equal(result.summary.matched, 1);
  assert.equal(result.summary.mismatched, 1);
  assert.equal(result.summary.missingA, 1);
  assert.equal(result.summary.missingB, 1);
  const left = Compare.sourceTable(result, a, 'A'), right = Compare.sourceTable(result, b, 'B');
  assert.deepEqual(left.headers, right.headers);
  assert.equal(left.rows.length, 3); assert.equal(right.rows.length, 3);
  assert.ok(left.rows.some((r) => r.values.includes('Missing in File 2')));
  assert.ok(right.rows.some((r) => r.values.includes('Missing in File 1')));
  assert.equal(left.rows.some((r) => r.values.includes('Missing in File 1')), false);
  const filtered = Compare.compare(a, b, { ...mapped,
    filtersA: [{ column: 'PartnerID', mode: 'include', values: ['2'] }],
    filtersB: [{ column: 'TPID', mode: 'include', values: ['2'] }] });
  assert.equal(filtered.summary.mismatched, 1);
  assert.equal(filtered.summary.comparedA, 1); assert.equal(filtered.summary.comparedB, 1);
  assert.throws(() => Compare.compare(a, b, { ...mapped, keyPairs: [{ A: 'PartnerID', B: null }] }), /Key columns/);
  assert.throws(() => Compare.compare(a, b, { ...mapped, valuePairs: [...mapped.valuePairs, { A: 'Revenue', B: null }] }), /more than once/);
});

test('all-column mode explicitly reports missing columns without inventing missing records', () => {
  const a = data(['ID', 'Revenue', 'Only A'], [['1', 10, 'extra']]);
  const b = data(['ID', 'Revenue', 'Only B'], [['1', 10, 'other']]);
  const result = Compare.compare(a, b, { keyPairs: [{ A: 'ID', B: 'ID' }], valuePairs: Compare.autoPairs(a, b) });
  assert.equal(result.summary.missingColumn, 1); assert.equal(result.summary.matched, 0);
  assert.equal(result.summary.missingA, 0); assert.equal(result.summary.missingB, 0);
  assert.deepEqual(result.missingColumns.map((p) => p.missingIn), ['B', 'A']);
  assert.ok(Compare.sourceTable(result, b, 'B').rows[0].values.includes('(missing column)'));
  const selected = Compare.compare(a, b, options);
  assert.equal(selected.summary.matched, 1);
  assert.equal(selected.missingColumns.length, 0);
});

test('numeric text comparison does not silently round high-precision values', () => {
  assert.equal(Compare.equal('1.00000000000000001', '1', 0, 0), false);
  assert.equal(Compare.equal('1e-9999', '0', 0, 0), false);
  assert.equal(Compare.equal('1.2300e2', 123, 0, 0), true);
  assert.equal(Compare.equal('9007199254740993', '9007199254740992', 0, 0), false);
});

test('large bulk lists filter 100,000 rows using indexed membership', (t) => {
  const start = performance.now();
  const cpu = process.cpuUsage();
  const values = BulkFilter.parse(Array.from({ length: 50000 }, (_, i) => String(i)).join('\n'));
  const a = data(['ID', 'Revenue'], Array.from({ length: 100000 }, (_, i) => [String(i), i]));
  const result = Compare.compare(a, a, { ...options,
    filtersA: [{ column: 'ID', mode: 'exclude', values }], filtersB: [{ column: 'ID', mode: 'exclude', values }] });
  assert.equal(result.summary.matched, 50000);
  assert.equal(result.summary.comparedA, 50000);
  const elapsedCpu = process.cpuUsage(cpu);
  t.diagnostic(`Wall time: ${Math.round(performance.now() - start)} ms; CPU time: ${Math.round((elapsedCpu.user + elapsedCpu.system) / 1000)} ms.`);
  assert.ok(elapsedCpu.user + elapsedCpu.system < 10000000, '50k-value filter and 100k-row comparison should use under 10 seconds of CPU time.');
});
