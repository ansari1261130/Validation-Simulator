'use strict';
const assert = require('assert');
const { isDuplicateValuesError, specColumns, explainDuplicateValues } = require('../lib/diagnose');

const DUP = new Error("Power BI API 400: Duplicate values are detected from data source. If it's a DirectQuery model, please make sure data source collation is consistent with this Analysis Services model. 3241804210");

(async () => {
  assert.ok(isDuplicateValuesError(DUP));
  assert.ok(!isDuplicateValuesError(new Error('Power BI API 403: no permission')));

  const spec = {
    rows: [{ table: 'Date', column: 'Fiscal Month' }],
    cols: [{ table: 'Date', column: 'Fiscal Month' }],
    filters: [{ table: 'Geo', column: 'Area', values: ['x'] }],
    pivotFilters: [{ fields: [{ table: 'Seg', column: 'Name' }] }],
    values: [{ measure: 'ACR' }],
  };
  assert.deepStrictEqual(specColumns(spec).map((c) => `${c.table}[${c.column}]`), ['Date[Fiscal Month]', 'Geo[Area]', 'Seg[Name]']);

  const probed = [];
  const err = await explainDuplicateValues(DUP, spec, async (dax) => {
    probed.push(dax);
    if (dax.includes("'Geo'[Area]")) throw DUP;
  });
  assert.strictEqual(probed.length, 3);
  assert.deepStrictEqual(err.duplicateColumns, ["'Geo'[Area]"]);
  assert.match(err.message, /Column\(s\) causing it: 'Geo'\[Area\]/);
  assert.match(err.message, /3241804210/);

  const none = await explainDuplicateValues(DUP, spec, async () => {});
  assert.deepStrictEqual(none.duplicateColumns, []);
  assert.match(none.message, /No single column/);

  const unrelated = await explainDuplicateValues(DUP, spec, async () => { throw new Error('timeout'); });
  assert.deepStrictEqual(unrelated.duplicateColumns, []);
  console.log('  ok  diagnose: duplicate-values error names the offending column(s)');

  const { isResultTooLargeError, explainResultTooLarge } = require('../lib/diagnose');
  const BIG = new Error("Power BI API 400: The resultset of a query to external data source has exceeded the maximum allowed size of '1000000' rows. 3241804085");
  assert.ok(isResultTooLargeError(BIG) && !isResultTooLargeError(DUP));
  const big = explainResultTooLarge(BIG, { rows: [{ table: 'A', column: 'x' }, { table: 'A', column: 'y' }], values: [] });
  assert.ok(big.resultTooLarge);
  assert.match(big.message, /add a filter such as Fiscal Month/);
  assert.match(big.message, /reduce the grain: 2 fields/);
  assert.match(big.message, /3241804085/);
  console.log('  ok  diagnose: 1,000,000-row limit gives filter / grain advice\n\n2 test(s) passed');
})().catch((e) => { console.error(e); process.exitCode = 1; });
