(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FileCompare = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const blank = (v) => v == null || v === '';
  function decimalKey(value) {
    const [mantissa, exponent = '0'] = value.toLowerCase().replace(/^\+/, '').split('e');
    const fraction = mantissa.split('.')[1] || '';
    const digits = mantissa.replace(/^-/, '').replace('.', '').replace(/^0+/, '');
    if (!digits) return '0';
    const significant = digits.replace(/0+$/, '');
    return `${mantissa.startsWith('-') ? '-' : ''}${significant}e${Number(exponent) - fraction.length + digits.length - significant.length}`;
  }
  function numeric(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v !== 'string' || !/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(v)) return null;
    const n = Number(v);
    return Number.isFinite(n) && (!Number.isInteger(n) || Number.isSafeInteger(n)) &&
      decimalKey(v) === decimalKey(String(n)) ? n : null;
  }
  const keyValue = (v) => blank(v) ? null : typeof v === 'boolean' ? ['boolean', v] : ['value', String(v)];
  function equal(a, b, absolute, percentage) {
    if (blank(a) || blank(b)) return blank(a) && blank(b);
    if (a === b) return true;
    const x = numeric(a), y = numeric(b);
    return x !== null && y !== null &&
      Math.abs(x - y) <= Math.max(absolute, Math.abs(y) * percentage / 100);
  }
  function columns(a, b) {
    const left = new Set(a.columns), right = new Set(b.columns);
    return { common: a.columns.filter((c) => right.has(c)),
      onlyA: a.columns.filter((c) => !right.has(c)), onlyB: b.columns.filter((c) => !left.has(c)) };
  }
  function filterRows(data, rules = []) {
    const prepared = rules.map((r) => {
      const index = data.columns.indexOf(r.column);
      if (index < 0) throw new Error(`Filter column "${r.column}" is missing from this file.`);
      if (!['include', 'exclude'].includes(r.mode) || !Array.isArray(r.values) || !r.values.length)
        throw new Error('Each filter needs Include/Exclude and at least one value.');
      return { index, exclude: r.mode === 'exclude', values: new Set(r.values.map((v) => JSON.stringify(keyValue(v)))) };
    });
    return data.rows.map((row, i) => ({ row, number: data.rowNumbers?.[i] ?? i + 2 }))
      .filter(({ row }) => prepared.every((r) => r.values.has(JSON.stringify(keyValue(row[r.index]))) !== r.exclude));
  }
  function compare(a, b, options) {
    const schema = columns(a, b);
    const keyPairs = options.keyPairs || (options.keys || []).map((c) => ({ A: c, B: c }));
    const valuePairs = options.valuePairs || (options.columns || []).map((c) => ({ A: c, B: c }));
    const pairLabel = (p) => p.A === p.B ? p.A : `${p.A || '(missing)'} => ${p.B || '(missing)'}`;
    const keys = keyPairs.map(pairLabel), selected = valuePairs.map(pairLabel);
    const absolute = Number(options.absolute ?? 0), percentage = Number(options.percentage ?? 0);
    if (![absolute, percentage].every((v) => Number.isFinite(v) && v >= 0)) throw new Error('Tolerances must be finite non-negative numbers.');
    if (!keys.length) throw new Error('Select at least one key column to align records.');
    if (!selected.length) throw new Error('Select at least one comparison column.');
    if (new Set(keys).size !== keys.length || new Set(selected).size !== selected.length) throw new Error('Column selections must be unique.');
    for (const [pairs, isKey] of [[keyPairs, true], [valuePairs, false]]) {
      for (const side of ['A', 'B']) {
        const names = pairs.map((p) => p[side]).filter((c) => c != null);
        if (new Set(names).size !== names.length) throw new Error(`File ${side === 'A' ? 1 : 2} columns cannot be mapped more than once.`);
      }
      for (const p of pairs) {
        if (isKey && (!p.A || !p.B)) throw new Error('Key columns must exist in both files.');
        if (!p.A && !p.B) throw new Error('A mapping needs a column from at least one file.');
        for (const [side, file] of [['A', a], ['B', b]]) {
          if (p[side] != null && !file.columns.includes(p[side]))
            throw new Error(`Selected column "${p[side]}" must exist in both files or be explicitly mapped to an existing column.`);
        }
      }
    }
    const missingColumns = valuePairs.filter((p) => !p.A || !p.B).map((p) => ({
      label: pairLabel(p), column: p.A || p.B, missingIn: p.A ? 'B' : 'A',
    }));
    const filtered = [filterRows(a, options.filtersA), filterRows(b, options.filtersB)];
    const indexes = [a, b].map((d, i) => ({
      keys: keyPairs.map((p) => d.columns.indexOf(p[i ? 'B' : 'A'])),
      values: valuePairs.map((p) => d.columns.indexOf(p[i ? 'B' : 'A'])),
    }));
    const groups = new Map(), records = [];
    const summary = { matched: 0, mismatched: 0, missingA: 0, missingB: 0, missingColumn: 0,
      duplicateGroups: 0, duplicateRowsA: 0, duplicateRowsB: 0, nullKeyA: 0, nullKeyB: 0,
      inputA: a.rows.length, inputB: b.rows.length, comparedA: filtered[0].length, comparedB: filtered[1].length };
    filtered.forEach((rows, side) => {
      for (const item of rows) {
        const tuple = indexes[side].keys.map((i) => item.row[i]);
        if (tuple.some(blank)) {
          summary[side ? 'nullKeyB' : 'nullKeyA']++;
          records.push({ status: 'nullKey', key: tuple, A: side ? null : item, B: side ? item : null, differences: [] });
          continue;
        }
        const key = JSON.stringify(tuple.map(keyValue));
        if (!groups.has(key)) groups.set(key, { key: tuple, A: [], B: [] });
        groups.get(key)[side ? 'B' : 'A'].push(item);
      }
    });
    for (const group of groups.values()) {
      if (group.A.length > 1 || group.B.length > 1) {
        summary.duplicateGroups++;
        summary.duplicateRowsA += group.A.length; summary.duplicateRowsB += group.B.length;
        for (const side of ['A', 'B']) for (const item of group[side])
          records.push({ status: 'duplicate', key: group.key, A: side === 'A' ? item : null, B: side === 'B' ? item : null, differences: [] });
        continue;
      }
      const left = group.A[0] || null, right = group.B[0] || null;
      const differences = left && right ? selected.filter((c, i) => valuePairs[i].A && valuePairs[i].B &&
        !equal(left.row[indexes[0].values[i]], right.row[indexes[1].values[i]], absolute, percentage)) : [];
      const status = !left ? 'missingA' : !right ? 'missingB' : differences.length ? 'mismatched' : missingColumns.length ? 'missingColumn' : 'matched';
      summary[status]++;
      records.push({ status, key: group.key, A: left, B: right, differences });
    }
    return { schema, summary, records, keys, columns: selected, keyPairs, valuePairs, missingColumns, absolute, percentage,
      filtersA: structuredClone(options.filtersA || []), filtersB: structuredClone(options.filtersB || []) };
  }
  const statuses = { matched: 'Matched', mismatched: 'Value Mismatch', missingA: 'Missing in File 1',
    missingB: 'Missing in File 2', missingColumn: 'Missing Column', duplicate: 'Ambiguous duplicate key', nullKey: 'Null / blank key' };
  function autoPairs(a, b) {
    const schema = columns(a, b);
    return [...a.columns.map((c) => ({ A: c, B: b.columns.includes(c) ? c : null })),
      ...schema.onlyB.map((c) => ({ A: null, B: c }))];
  }
  function sourceTable(result, data, side) {
    const index = result.valuePairs.map((p) => p[side] == null ? -1 : data.columns.indexOf(p[side]));
    const missing = result.missingColumns.map((p) => `${p.column}: missing in File ${p.missingIn === 'A' ? 1 : 2}`).join('; ');
    return {
      headers: ['Source record', 'Key', ...result.columns, 'Comparison Status', 'Different Columns', 'Missing Columns'],
      rows: result.records.filter((r) => r[side]).map((r) => ({
        status: r.status,
        values: [r[side].number, keyText(r.key),
          ...index.map((i) => i < 0 ? '(missing column)' : r[side].row[i]),
          statuses[r.status], r.differences.join('; ') || '—', missing || '—'],
        differences: r.differences,
      })),
    };
  }
  function keyText(key) {
    return key.map((v) => v == null || v === '' ? '(blank)' : String(v)).join(' | ');
  }
  function sheets(result, a, b) {
    const cell = (v, fill) => ({ v: v == null || v === '' ? '(blank)' : v, ...(fill ? { fill } : {}) });
    const tables = [sourceTable(result, a, 'A'), sourceTable(result, b, 'B')];
    const details = tables.map((table, i) => ({
      name: `File ${i + 1} Results`, widths: table.headers.map(() => 24),
      cells: [table.headers.map((v) => cell(v, 'hdr')), ...table.rows.map((r) =>
        r.values.map((v, n) => cell(v, r.differences.includes(result.columns[n - 2]) ? 'fail' : undefined)))],
    }));
    const metadata = [
      ['File 1', a.name], ['File 1 sheet', a.sheet || 'CSV'], ['File 2', b.name], ['File 2 sheet', b.sheet || 'CSV'],
      ['Key columns', result.keys.join(', ')], ['Compared columns', result.columns.join(', ')],
      ['Absolute tolerance', result.absolute], ['Percentage tolerance', result.percentage],
      ...result.missingColumns.map((p) => ['Missing Column', `${p.column}: missing in File ${p.missingIn === 'A' ? 1 : 2}`]),
      ['Blank values', 'Empty cells and empty strings are null; null is distinct from zero. Blank keys are reported, not joined.'],
      ['Duplicate keys', 'All rows for an ambiguous key are reported separately; none are arbitrarily paired or aggregated.'],
      ...Object.entries(result.summary),
      ...result.schema.onlyA.map((c) => ['Column only in File 1', c]),
      ...result.schema.onlyB.map((c) => ['Column only in File 2', c]),
      ...['A', 'B'].flatMap((side) => result[`filters${side}`].flatMap((f) =>
        f.values.map((v) => [`File ${side === 'A' ? 1 : 2} ${f.mode}: ${f.column}`, v == null ? '(blank)' : v]))),
    ];
    if (tables[0].headers.length > 16384) throw new Error('Too many columns for an Excel worksheet.');
    if (metadata.length > 1048576) throw new Error('Too many filter values for an Excel summary worksheet.');
    if (details.some((sheet) => sheet.cells.some((row) => row.some((c) => String(c.v).length > 32767))) ||
        metadata.some((row) => row.some((v) => String(v ?? '').length > 32767)))
      throw new Error('An export cell exceeds Excel\'s 32,767-character limit. Narrow the comparison or filter list.');
    return [{ name: 'Summary', cells: metadata.map((row) => row.map((v) => cell(v))), widths: [36, 90] },
      ...details];
  }
  return { columns, compare, equal, filterRows, sheets, statuses, autoPairs, sourceTable, keyText };
});
