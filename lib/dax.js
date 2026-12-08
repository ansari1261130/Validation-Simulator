'use strict';
const Pivot = require('../public/pivot');
const Compare = require('../public/compare');

const esc = (s) => String(s).replace(/'/g, "''");
const tbl = (t) => `'${esc(t)}'`;
const colRef = (t, c) => `${tbl(t)}[${String(c).replace(/]/g, ']]')}]`;
const meaRef = (m) => `[${String(m).replace(/]/g, ']]')}]`;

function literal(v, type) {
  if (v === null || v === undefined) return 'BLANK()';
  switch (type) {
    case 'number': {
      const n = Number(v);
      if (!Number.isFinite(n)) throw new Error(`Invalid numeric filter value: ${v}`);
      return String(n);
    }
    case 'boolean':
      return v === true || String(v).toLowerCase() === 'true' ? 'TRUE()' : 'FALSE()';
    case 'date': {
      const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}):(\d{2}))?/.exec(String(v));
      if (!m) throw new Error(`Invalid date filter value: ${v}`);
      const d = `DATE(${+m[1]}, ${+m[2]}, ${+m[3]})`;
      return m[4] && (+m[4] || +m[5] || +m[6]) ? `${d} + TIME(${+m[4]}, ${+m[5]}, ${+m[6]})` : d;
    }
    default:
      return `"${String(v).replace(/"/g, '""')}"`;
  }
}

// spec: { rows:[{table,column}], cols:[{table,column}], filters:[{table,column,type,values}], values:[{measure}] }
// Result columns are positional: rows..., cols..., V1..Vn
function buildPivotDax(spec) {
  const groupBy = [...(spec.rows || []), ...(spec.cols || [])];
  const seen = new Set();
  for (const g of groupBy) {
    const k = `${g.table}\u0000${g.column}`.toLowerCase();
    if (seen.has(k)) throw new Error(`Field ${g.table}[${g.column}] is used more than once in rows/columns.`);
    seen.add(k);
  }
  if (!spec.values || !spec.values.length) throw new Error('Add at least one value (measure).');

  const baseFilters = [];
  for (const f of spec.filters || []) {
    if (!f.values || (!f.values.length && !f.matchNone)) continue;
    const ref = colRef(f.table, f.column);
    const members = `{${f.values.map((v) => literal(v, f.type)).join(', ')}}`;
    baseFilters.push(f.exclude
      ? `FILTER(ALL(${ref}), NOT (${ref} IN ${members}))`
      : `TREATAS(${members}, ${ref})`);
  }
  const rules = spec.pivotFilters || [];
  rules.forEach(Pivot.validate);
  const dimensionFilters = rules.filter((r) => r.members != null || r.excluded?.length || r.label).map(dimensionFilter);
  const context = [...baseFilters.map((f) => rules.length || (spec.filters || []).some((s) => s.exclude) ? `KEEPFILTERS(${f})` : f), ...dimensionFilters.map((f) => `KEEPFILTERS(${f})`)];
  const definitions = [];
  const valueFilters = [];
  rules.filter((r) => r.value).forEach((rule, i) => {
    const refs = rule.fields.map((f) => colRef(f.table, f.column));
    const candidates = `__PivotCandidates${i}`;
    const selected = `__PivotSelected${i}`;
    definitions.push(`VAR ${candidates} = SUMMARIZECOLUMNS(${[...refs, ...context, '"__PivotValue"', meaRef(rule.value.measure)].join(', ')})`);
    const values = `FILTER(${candidates}, NOT ISBLANK([__PivotValue]))`;
    const v = rule.value;
    const source = ['top', 'bottom'].includes(v.op)
      ? `TOPN(${v.first}, ${values}, [__PivotValue], ${v.op === 'top' ? 'DESC' : 'ASC'})`
      : `FILTER(${values}, ${predicate('[__PivotValue]', v, 'number')})`;
    definitions.push(`VAR ${selected} = ${source}`);
    valueFilters.push(`TREATAS(SELECTCOLUMNS(${selected}, ${refs.map((ref, n) => `"K${n}", ${ref}`).join(', ')}), ${refs.join(', ')})`);
  });
  const parts = [...groupBy.map((g) => colRef(g.table, g.column)), ...context, ...valueFilters.map((f) => `KEEPFILTERS(${f})`)];
  spec.values.forEach((m, i) => parts.push(`"V${i + 1}", ${meaRef(m.measure)}`));

  let dax = `EVALUATE\n${definitions.length ? definitions.join('\n') + '\nRETURN\n' : ''}SUMMARIZECOLUMNS(\n  ${parts.join(',\n  ')}\n)`;
  if (groupBy.length) dax += `\nORDER BY ${groupBy.map((g) => colRef(g.table, g.column)).join(', ')}`;
  return dax;
}

function predicate(expression, rule, type) {
  const a = literal(type === 'string' ? Compare.norm(rule.first) : rule.first, type);
  const b = literal(type === 'string' ? Compare.norm(rule.second) : rule.second, type);
  const operator = { eq: '=', ne: '<>', gt: '>', ge: '>=', lt: '<', le: '<=' }[rule.op];
  if (operator) return `${expression} ${operator} ${a}`;
  if (rule.op === 'between') return `(${expression} >= ${a} && ${expression} <= ${b})`;
  if (rule.op === 'notBetween') return `(${expression} < ${a} || ${expression} > ${b})`;
  if (rule.op === 'starts') return `LEFT(${expression}, LEN(${a})) = ${a}`;
  if (rule.op === 'ends') return `RIGHT(${expression}, LEN(${a})) = ${a}`;
  const search = literal(Compare.norm(rule.first).replace(/~/g, '~~').replace(/\*/g, '~*').replace(/\?/g, '~?'), 'string');
  if (rule.op === 'contains') return `CONTAINSSTRING(${expression}, ${search})`;
  if (rule.op === 'notContains') return `NOT CONTAINSSTRING(${expression}, ${search})`;
  throw new Error(`Unsupported filter operator "${rule.op}".`);
}

function dimensionFilter(rule) {
  const refs = rule.fields.map((f) => colRef(f.table, f.column));
  const raw = refs.map((ref) => `IF(ISBLANK(${ref}) || ${ref} & "" = "", "(blank)", LOWER(TRIM(${ref} & "")))`).join(' & " | " & ');
  const mappings = [...Compare.normMap(rule.valueMap)].flatMap(([key, value]) => [literal(key, 'string'), literal(Compare.norm(value), 'string')]);
  const expression = `(${mappings.length ? `SWITCH(${raw}, ${mappings.join(', ')}, ${raw})` : raw})`;
  const conditions = [];
  if (rule.members != null) conditions.push(rule.members.length ? `${expression} IN {${rule.members.map((v) => literal(Compare.norm(v), 'string')).join(', ')}}` : 'FALSE()');
  if (rule.excluded?.length) conditions.push(`NOT (${expression} IN {${rule.excluded.map((v) => literal(Compare.norm(v), 'string')).join(', ')}})`);
  if (rule.label) conditions.push(predicate(expression, rule.label, 'string'));
  const tables = refs.map((ref) => `ALL(${ref})`);
  const source = tables.length === 1 ? tables[0] : `CROSSJOIN(${tables.join(', ')})`;
  return `FILTER(${source}, ${conditions.join(' && ')})`;
}

function buildValuesDax(table, column, search, limit) {
  const c = colRef(table, column);
  const source = search
    ? `FILTER(VALUES(${c}), CONTAINSSTRING(${c} & "", ${literal(search, 'string')}))`
    : `VALUES(${c})`;
  return `EVALUATE\nTOPN(${Number(limit) + 1}, ${source}, ${c}, ASC)\nORDER BY ${c}`;
}

function typeFromClr(name) {
  switch (name) {
    case 'Boolean': return 'boolean';
    case 'DateTime': return 'date';
    case 'String': case 'Object': return 'string';
    default: return 'number';
  }
}

module.exports = { buildPivotDax, buildValuesDax, literal, typeFromClr };
