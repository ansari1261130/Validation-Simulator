'use strict';
// Power BI "Duplicate values are detected from data source" (DirectQuery collation) -> name the offending column(s).
const { buildValuesDax } = require('./dax');

const DUPLICATE = /duplicate values are detected from data source/i;
const TOO_BIG = /resultset of a query to external data source has exceeded the maximum allowed size/i;
const isDuplicateValuesError = (error) => DUPLICATE.test(String(error && error.message || error || ''));
const isResultTooLargeError = (error) => TOO_BIG.test(String(error && error.message || error || ''));

// DirectQuery 1,000,000-row limit: the pivot is too granular or too unfiltered for the source query.
function explainResultTooLarge(error, spec) {
  const s = spec || {};
  const tips = [];
  const filtered = (s.filters || []).length + (s.pivotFilters || []).length;
  if (!filtered) tips.push('add a filter such as Fiscal Month (or any date/period field) so fewer rows are read');
  const grain = (s.rows || []).length + (s.cols || []).length;
  if (grain > 1) tips.push(`reduce the grain: ${grain} fields are in Rows/Columns, so remove the most detailed one (IDs, accounts, customers, dates)`);
  if ((s.pivotFilters || []).some((r) => r.value || r.label || r.excluded?.length)) tips.push('value/label/exclude pivot filters are evaluated over the whole column before the main query; replace them with a plain member selection or a normal filter');
  if (!tips.length) tips.push('use a more selective filter or a higher-level field');
  return Object.assign(new Error(`${error.message} The model's DirectQuery source would have to return more than 1,000,000 rows for this pivot. Try to: ${tips.join('; ')}. Each section can be narrowed separately.`), { resultTooLarge: true });
}

function specColumns(spec) {
  const seen = new Map();
  const add = (f) => { if (f && f.table && f.column) seen.set(`${f.table}\u0000${f.column}`.toLowerCase(), { table: f.table, column: f.column }); };
  [...(spec.rows || []), ...(spec.cols || []), ...(spec.filters || [])].forEach(add);
  (spec.pivotFilters || []).forEach((r) => (r.fields || []).forEach(add));
  return [...seen.values()];
}

// probe(dax) must run a query and reject on failure. Returns the original error, extended with the columns that fail on their own.
async function explainDuplicateValues(error, spec, probe) {
  const bad = [];
  for (const c of specColumns(spec || {})) {
    try { await probe(buildValuesDax(c.table, c.column, '', 1)); }
    catch (e) { if (isDuplicateValuesError(e)) bad.push(`'${c.table}'[${c.column}]`); }
  }
  const where = bad.length
    ? `Column(s) causing it: ${bad.join(', ')}.`
    : 'No single column from this pivot reproduces it, so it likely comes from a relationship or a filter column of the model.';
  const fix = 'The model\'s DirectQuery source returns values that differ only by upper/lower case, accents or trailing spaces (e.g. "Apr-2026" and "apr-2026 "). ' +
    'Remove that field from Rows/Columns/Filters, or ask the model owner to clean those values in the source or align its collation.';
  return Object.assign(new Error(`${error.message} ${where} ${fix}`), { duplicateColumns: bad });
}

module.exports = { isDuplicateValuesError, isResultTooLargeError, explainResultTooLarge, specColumns, explainDuplicateValues };
