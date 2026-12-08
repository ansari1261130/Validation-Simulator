(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./compare'));
  else root.Pivot = factory(root.Compare);
})(typeof self !== 'undefined' ? self : this, function (Compare) {
  const labelOps = { eq: 'Equals', ne: 'Does not equal', contains: 'Contains', notContains: 'Does not contain',
    starts: 'Begins with', ends: 'Ends with', gt: 'Greater than', ge: 'Greater than or equal', lt: 'Less than',
    le: 'Less than or equal', between: 'Between', notBetween: 'Not between' };
  const valueOps = { eq: 'Equals', ne: 'Does not equal', gt: 'Greater than', ge: 'Greater than or equal',
    lt: 'Less than', le: 'Less than or equal', between: 'Between', notBetween: 'Not between', top: 'Top N', bottom: 'Bottom N' };
  const display = (values, valueMap = {}) => {
    const text = values.map((v) => v == null || v === '' ? '(blank)' : String(v).trim().replace(/\s+/g, ' ')).join(' | ');
    return Compare.normMap(valueMap).get(Compare.norm(text)) ?? text;
  };
  function validate(rule) {
    if (!Array.isArray(rule.fields) || !rule.fields.length || rule.fields.some((f) =>
      typeof f.table !== 'string' || !f.table || typeof f.column !== 'string' || !f.column)) throw new Error('Choose a valid pivot field.');
    Compare.normMap(rule.valueMap);
    if (rule.members != null && (!Array.isArray(rule.members) || rule.members.some((m) => typeof m !== 'string'))) throw new Error('Invalid pivot member selection.');
    if (rule.excluded != null && (!Array.isArray(rule.excluded) || rule.excluded.some((m) => typeof m !== 'string'))) throw new Error('Invalid excluded pivot members.');
    if (rule.label) {
      if (!Object.hasOwn(labelOps, rule.label.op) || typeof rule.label.first !== 'string' || !rule.label.first.trim() ||
        (['between', 'notBetween'].includes(rule.label.op) && (typeof rule.label.second !== 'string' || !rule.label.second.trim() ||
          Compare.norm(rule.label.first) > Compare.norm(rule.label.second)))) throw new Error('Enter a label, and a valid lower-to-upper range when using Between/Not between.');
    }
    if (rule.value) {
      const v = rule.value;
      if (!Object.hasOwn(valueOps, v.op) || typeof v.measure !== 'string' || !v.measure) throw new Error('Choose a measure and valid value-filter operator.');
      if (typeof v.first !== 'number' || !Number.isFinite(v.first)) throw new Error('Enter a finite numeric value.');
      if (['top', 'bottom'].includes(v.op) && (!Number.isSafeInteger(v.first) || v.first < 1)) throw new Error('Top/Bottom N must be a positive whole number.');
      if (['between', 'notBetween'].includes(v.op) && (typeof v.second !== 'number' || !Number.isFinite(v.second) || v.first > v.second)) throw new Error('Enter a valid range with the lower bound first.');
    }
  }
  function condition(value, rule) {
    const a = rule.first, b = rule.second;
    switch (rule.op) {
      case 'eq': return value === a;
      case 'ne': return value !== a;
      case 'gt': return value > a;
      case 'ge': return value >= a;
      case 'lt': return value < a;
      case 'le': return value <= a;
      case 'between': return value >= a && value <= b;
      case 'notBetween': return value < a || value > b;
      case 'contains': return value.includes(a);
      case 'notContains': return !value.includes(a);
      case 'starts': return value.startsWith(a);
      case 'ends': return value.endsWith(a);
      default: throw new Error(`Unsupported filter operator "${rule.op}".`);
    }
  }
  function labelMatches(text, rule) {
    const value = Compare.norm(text);
    if (rule.members != null && !rule.members.some((m) => Compare.norm(m) === value)) return false;
    if ((rule.excluded || []).some((m) => Compare.norm(m) === value)) return false;
    return !rule.label || condition(value, { ...rule.label, first: Compare.norm(rule.label.first), second: Compare.norm(rule.label.second) });
  }
  function valueKeys(groups, rule) {
    let rows = groups.filter((g) => g.value != null && Number.isFinite(g.value));
    if (['top', 'bottom'].includes(rule.op)) {
      rows.sort((a, b) => rule.op === 'top' ? b.value - a.value : a.value - b.value);
      if (rows.length > rule.first) {
        const cutoff = rows[rule.first - 1].value;
        rows = rows.filter((g) => rule.op === 'top' ? g.value >= cutoff : g.value <= cutoff);
      }
    } else rows = rows.filter((g) => condition(g.value, rule));
    return new Set(rows.map((g) => g.key));
  }
  function sort(items, rule, getLabel, getValue) {
    const direction = rule.direction === 'desc' ? -1 : 1;
    const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
    return [...items].sort((a, b) => {
      if (rule.kind === 'value') {
        const av = getValue(a), bv = getValue(b);
        if (av == null || bv == null) return av == null && bv == null ? natural(getLabel(a), getLabel(b)) : av == null ? 1 : -1;
        if (av !== bv) return direction * (av - bv);
      }
      return direction * natural(getLabel(a), getLabel(b));
    });
  }
  function describe(rule) {
    const parts = [];
    if (rule.members != null) parts.push(`Members: ${rule.members.length ? rule.members.join('; ') : '(none)'}`);
    if (rule.excluded?.length) parts.push(`Excluded: ${rule.excluded.join('; ')}`);
    if (rule.label) parts.push(`Label ${labelOps[rule.label.op]} ${rule.label.first}${rule.label.second == null ? '' : ` and ${rule.label.second}`}`);
    if (rule.value) parts.push(`[${rule.value.measure}] ${valueOps[rule.value.op]} ${rule.value.first}${rule.value.second == null ? '' : ` and ${rule.value.second}`}`);
    return parts.join(' | ') || '(all members)';
  }
  return { labelOps, valueOps, display, validate, labelMatches, valueKeys, sort, describe };
});
