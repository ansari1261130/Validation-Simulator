(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ModelCompare = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const statuses = { identical: 'Identical', definition: 'Definition Updated', dax: 'DAX Updated',
    both: 'Both Updated', missingA: 'Missing in Model 1', missingB: 'Missing in Model 2',
    formatting: 'Formatting / Comments Only', metadata: 'Metadata Updated' };
  const text = (value, name) => {
    if (value == null) return '';
    if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return value.join('\n');
    if (typeof value !== 'string') throw new Error(`${name} must be text.`);
    return value;
  };
  const typeNames = { 0: null, 1: 'automatic', 2: 'string', 6: 'int64', 8: 'double', 9: 'datetime', 10: 'decimal', 11: 'boolean', 17: 'binary', 20: 'variant' };
  const dataTypeName = (v) => v == null ? null : Object.hasOwn(typeNames, v) ? typeNames[v] : String(v).toLowerCase();
  const sideName = (name, side) => `${name || 'Model'} - ${side === 'A' ? 'Source' : 'Target'}`;
  function model(input) {
    if (!input || !Array.isArray(input.measures)) throw new Error('Model metadata must contain a measures array.');
    if (input.measures.length > 50000) throw new Error('Compare at most 50,000 measures per model.');
    const seen = new Set();
    const measures = input.measures.map((m) => {
      if (!m || typeof m.name !== 'string' || !m.name.trim()) throw new Error('Each measure needs its complete name.');
      if (seen.has(m.name)) throw new Error(`Ambiguous duplicate measure name: ${m.name}. Exact measure names must be unique.`);
      seen.add(m.name);
      if (m.expression == null || !text(m.expression, 'DAX expression').trim())
        throw new Error(`DAX expression unavailable for "${m.name}". Use a BIM export or an identity with permission to read model definitions.`);
      const result = { name: m.name };
      for (const key of ['table', 'expression', 'description', 'folder', 'formatString']) result[key] = text(m[key], key);
      if (m.dataType != null && !['string', 'number'].includes(typeof m.dataType)) throw new Error('Invalid measure data type.');
      result.dataType = dataTypeName(m.dataType);
      return result;
    });
    return { name: text(input.name || 'Model', 'Model name'), measures, ...normalizeStructure(input) };
  }
  const cardinality = (v) => {
    const s = v == null ? '' : String(v).toLowerCase();
    return s === 'one' || s === 'many' ? s : null;
  };
  // Tables, columns and relationships are optional so older callers keep working; unknown values stay null.
  function normalizeStructure(input) {
    if (input.tables != null && !Array.isArray(input.tables)) throw new Error('Model tables must be an array.');
    if (input.relationships != null && !Array.isArray(input.relationships)) throw new Error('Model relationships must be an array.');
    const tableNames = new Set();
    const tables = (input.tables || []).map((t) => {
      if (!t || typeof t.name !== 'string' || !t.name.trim()) throw new Error('Each table needs its complete name.');
      if (tableNames.has(t.name)) throw new Error(`Ambiguous duplicate table name: ${t.name}.`);
      tableNames.add(t.name);
      const columnNames = new Set();
      const columns = (t.columns || []).map((c) => {
        if (!c || typeof c.name !== 'string' || !c.name.trim()) throw new Error(`Each column in table "${t.name}" needs its name.`);
        if (columnNames.has(c.name)) throw new Error(`Ambiguous duplicate column "${c.name}" in table "${t.name}".`);
        columnNames.add(c.name);
        return { name: c.name, dataType: dataTypeName(c.dataType),
          isKey: c.isKey === true, hidden: c.hidden === true, calculated: c.calculated === true };
      });
      return { name: t.name, hidden: t.hidden === true, columns };
    });
    const relationships = (input.relationships || []).map((r) => {
      for (const end of [r?.from, r?.to]) {
        if (!end || typeof end.table !== 'string' || typeof end.column !== 'string') throw new Error('Each relationship needs from and to table/column.');
        const table = tables.find((t) => t.name === end.table);
        if (!table || !table.columns.some((c) => c.name === end.column) && table.columns.length)
          throw new Error(`Relationship references unknown column ${end.table}[${end.column}].`);
      }
      return { from: { table: r.from.table, column: r.from.column }, to: { table: r.to.table, column: r.to.column },
        active: r.active !== false, crossFilter: r.crossFilter == null ? null : String(r.crossFilter).toLowerCase(),
        fromCardinality: cardinality(r.fromCardinality), toCardinality: cardinality(r.toCardinality) };
    });
    return { tables, relationships };
  }
  function parseBim(input, filename) {
    if (!input?.model || !Array.isArray(input.model.tables)) throw new Error('BIM must contain model.tables.');
    const measures = [], tables = [];
    for (const table of input.model.tables) {
      if (!table || typeof table.name !== 'string' || table.measures != null && !Array.isArray(table.measures))
        throw new Error('Malformed BIM table or measures.');
      for (const m of table.measures || []) {
        measures.push({ name: m.name, table: table.name, expression: m.expression, description: m.description,
          folder: m.displayFolder, formatString: m.formatString, dataType: m.dataType });
      }
      tables.push({ name: table.name, hidden: table.isHidden === true,
        columns: (table.columns || []).filter((c) => c && c.type !== 'rowNumber').map((c) => ({
          name: c.name, dataType: c.dataType, isKey: c.isKey === true, hidden: c.isHidden === true,
          calculated: c.type === 'calculated' || c.expression != null })) });
    }
    const relationships = (input.model.relationships || []).map((r) => ({
      from: { table: r.fromTable, column: r.fromColumn }, to: { table: r.toTable, column: r.toColumn },
      active: r.isActive !== false, crossFilter: r.crossFilteringBehavior, fromCardinality: r.fromCardinality, toCardinality: r.toCardinality }));
    return model({ name: input.name || filename || 'BIM model', measures, tables, relationships });
  }
  // Token boundaries, quoted literals/identifiers and comment delimiters are significant.
  // Removing all whitespace blindly would equate "1 2" with "12" or alter string literals.
  function daxTokens(expression) {
    const tokens = [];
    for (let i = 0; i < expression.length;) {
      const rest = expression.slice(i), c = expression[i];
      if (/\s/.test(c)) { i++; continue; }
      if (rest.startsWith('//') || rest.startsWith('--')) {
        const end = expression.indexOf('\n', i + 2);
        i = end < 0 ? expression.length : end + 1; continue;
      }
      if (rest.startsWith('/*')) {
        const end = expression.indexOf('*/', i + 2);
        if (end < 0) throw new Error('Unclosed DAX block comment.');
        i = end + 2; continue;
      }
      if (c === '"' || c === "'" || c === '[') {
        const endChar = c === '[' ? ']' : c;
        const start = i++;
        let closed = false;
        while (i < expression.length) {
          if (expression[i++] !== endChar) continue;
          if (expression[i] === endChar) { i++; continue; }
          closed = true; break;
        }
        if (!closed) throw new Error('Unclosed DAX literal or identifier.');
        tokens.push(expression.slice(start, i)); continue;
      }
      const match = /^(?:[\p{L}_][\p{L}\p{N}_]*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|&&|\|\||<>|<=|>=|==|.)/u.exec(rest);
      tokens.push(match[0]); i += match[0].length;
    }
    return JSON.stringify(tokens);
  }
  function compare(inputA, inputB) {
    const A = model(inputA), B = model(inputB);
    const maps = [A, B].map((m) => new Map(m.measures.map((v) => [v.name, v])));
    const summary = { totalA: A.measures.length, totalB: B.measures.length, identical: 0, dax: 0,
      definition: 0, both: 0, missingA: 0, missingB: 0, formatting: 0, metadata: 0, daxChanged: 0, descriptionChanged: 0 };
    const records = [];
    for (const name of new Set([...maps[0].keys(), ...maps[1].keys()])) {
      const a = maps[0].get(name) || null, b = maps[1].get(name) || null;
      let status, daxChanged = false, descriptionChanged = false, formattingChanged = false, changedMetadata = [];
      if (!a || !b) status = a ? 'missingB' : 'missingA';
      else {
        try { daxChanged = a.expression !== b.expression && daxTokens(a.expression) !== daxTokens(b.expression); }
        catch (e) { throw new Error(`Measure "${name}": ${e.message}`); }
        descriptionChanged = a.description !== b.description;
        formattingChanged = !daxChanged && a.expression !== b.expression;
        changedMetadata = ['table', 'folder', 'formatString', 'dataType'].filter((key) =>
          key === 'dataType' ? a[key] != null && b[key] != null && a[key] !== b[key] : a[key] !== b[key]);
        status = daxChanged && descriptionChanged ? 'both' : daxChanged ? 'dax' : descriptionChanged ? 'definition' :
          changedMetadata.length ? 'metadata' : formattingChanged ? 'formatting' : 'identical';
      }
      summary[status]++;
      if (daxChanged) summary.daxChanged++;
      if (descriptionChanged) summary.descriptionChanged++;
      records.push({ name, A: a, B: b, status, daxChanged, descriptionChanged, formattingChanged, changedMetadata });
    }
    records.sort((a, b) => a.name.localeCompare(b.name));
    return { A, B, records, summary };
  }
  // Structure = tables, columns and relationships. Objects are matched by exact names.
  const relKey = (r) => `${r.from.table}[${r.from.column}] -> ${r.to.table}[${r.to.column}]`;
  const diffFields = (a, b, fields) => fields.filter(([key, known]) => {
    const x = a[key], y = b[key];
    return known ? (x != null && y != null && x !== y) : x !== y;
  }).map(([key]) => key);
  function compareStructure(inputA, inputB) {
    const A = model(inputA), B = model(inputB);
    const summary = { tablesA: A.tables.length, tablesB: B.tables.length, columnsA: 0, columnsB: 0,
      relationshipsA: A.relationships.length, relationshipsB: B.relationships.length,
      tables: { identical: 0, changed: 0, missingA: 0, missingB: 0 },
      columns: { identical: 0, changed: 0, missingA: 0, missingB: 0 },
      relationships: { identical: 0, changed: 0, missingA: 0, missingB: 0 } };
    const tablesOf = [A, B].map((m) => new Map(m.tables.map((t) => [t.name, t])));
    const columnsOf = [A, B].map((m) => new Map(m.tables.flatMap((t) => t.columns.map((c) => [`${t.name}[${c.name}]`, { ...c, table: t.name }]))));
    summary.columnsA = columnsOf[0].size; summary.columnsB = columnsOf[1].size;
    const tables = [...new Set([...tablesOf[0].keys(), ...tablesOf[1].keys()])].sort().map((name) => {
      const a = tablesOf[0].get(name) || null, b = tablesOf[1].get(name) || null;
      const status = !a ? 'missingA' : !b ? 'missingB' : diffFields(a, b, [['hidden', false]]).length ? 'changed' : 'identical';
      summary.tables[status]++;
      return { name, status, A: a, B: b, changed: a && b ? diffFields(a, b, [['hidden', false]]) : [] };
    });
    const columns = [...new Set([...columnsOf[0].keys(), ...columnsOf[1].keys()])].sort().map((key) => {
      const a = columnsOf[0].get(key) || null, b = columnsOf[1].get(key) || null;
      const changed = a && b ? diffFields(a, b, [['dataType', true], ['isKey', false], ['hidden', false], ['calculated', false]]) : [];
      const status = !a ? 'missingA' : !b ? 'missingB' : changed.length ? 'changed' : 'identical';
      summary.columns[status]++;
      return { key, table: (a || b).table, name: (a || b).name, status, A: a, B: b, changed };
    });
    const relMaps = [A, B].map((m) => new Map(m.relationships.map((r) => [relKey(r), r])));
    const relationships = [...new Set([...relMaps[0].keys(), ...relMaps[1].keys()])].sort().map((key) => {
      const a = relMaps[0].get(key) || null, b = relMaps[1].get(key) || null;
      const changed = a && b ? diffFields(a, b, [['active', false], ['crossFilter', true], ['fromCardinality', true], ['toCardinality', true]]) : [];
      const status = !a ? 'missingA' : !b ? 'missingB' : changed.length ? 'changed' : 'identical';
      summary.relationships[status]++;
      return { key, status, A: a, B: b, changed };
    });
    return { A, B, tables, columns, relationships, summary };
  }
  // Column roles: "key" for key columns, "relationship" for columns used by any relationship.
  function columnRoles(m) {
    const roles = new Map();
    const add = (table, column, role) => {
      const k = `${table}[${column}]`;
      if (!roles.has(k)) roles.set(k, new Set());
      roles.get(k).add(role);
    };
    for (const t of m.tables) for (const c of t.columns) if (c.isKey) add(t.name, c.name, 'key');
    for (const r of m.relationships) {
      add(r.from.table, r.from.column, 'relationship');
      add(r.to.table, r.to.column, 'relationship');
    }
    return roles;
  }
  // Detail for one table: its key/relationship columns and the relationships each one takes part in.
  function tableDetail(m, tableName) {
    const roles = columnRoles(m);
    const table = m.tables.find((t) => t.name === tableName);
    if (!table) return [];
    return table.columns.filter((c) => roles.has(`${tableName}[${c.name}]`)).map((c) => {
      const relations = m.relationships.filter((r) => (r.from.table === tableName && r.from.column === c.name) ||
        (r.to.table === tableName && r.to.column === c.name))
        .map((r) => `${relKey(r)}${r.active ? '' : ' (inactive)'}`);
      return { column: c.name, roles: [...roles.get(`${tableName}[${c.name}]`)].sort(), relations };
    });
  }
  // Graph elements for one model. Tables without relationships are hidden unless includeIsolated is set.
  function graphElements(m, tableStatus = new Map(), relStatus = new Map(), options = {}) {
    const connected = new Set(m.relationships.flatMap((r) => [r.from.table, r.to.table]));
    const shownTables = m.tables.filter((t) => options.includeIsolated || connected.has(t.name));
    const shown = new Set(shownTables.map((t) => t.name));
    const roles = columnRoles(m);
    const nodes = shownTables.map((t) => {
      const count = t.columns.filter((c) => roles.has(`${t.name}[${c.name}]`)).length;
      const lines = [t.name, ...(count ? [`${count} key / relationship column${count > 1 ? 's' : ''}`] : [])];
      return { data: { id: t.name, label: lines.join('\n'), status: tableStatus.get(t.name) || 'same',
        w: Math.max(190, Math.max(...lines.map((l) => l.length)) * 8 + 32), h: count ? 62 : 44 } };
    });
    const edges = m.relationships.filter((r) => shown.has(r.from.table) && shown.has(r.to.table)).map((r) => {
      const key = relKey(r);
      const card = (v) => v === 'many' ? '*' : v === 'one' ? '1' : '?';
      return { data: { id: key, source: r.from.table, target: r.to.table, label: `${card(r.fromCardinality)} : ${card(r.toCardinality)}`,
        status: relStatus.get(key) || 'same', inactive: !r.active } };
    });
    return { nodes, edges };
  }
  return { model, parseBim, daxTokens, compare, compareStructure, graphElements, tableDetail, statuses, sideName };
});
