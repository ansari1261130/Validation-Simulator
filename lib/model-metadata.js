'use strict';
const live = require('./live');
const ModelCompare = require('../public/model-compare');
const { diffWordsWithSpace } = require('diff');

function objects(result) {
  if (result.truncated) throw new Error('Model metadata was truncated. Export the complete model to BIM instead.');
  // Keys ignore case, spaces and underscores so "Display Folder" and "DisplayFolder" both match.
  const names = result.columns.map((c) => c.name.replace(/^.*\[|\]$/g, '').toLowerCase().replace(/[\s_]/g, ''));
  return result.rows.map((row) => Object.fromEntries(names.map((name, i) => [name, row[i]])));
}
async function load(conn, call = live.call, xmla = false) {
  if (!conn || typeof conn.server !== 'string' || !conn.server.trim() || typeof conn.catalog !== 'string' || !conn.catalog.trim())
    throw new Error('Enter a server/workspace and database/semantic-model name.');
  const timeout = 300000;
  const run = (query) => call(conn, xmla ? 'modelQuery' : 'query', { query, maxRows: 100000 }, timeout);
  let measures, tables, columns, relationships;
  if (/^powerbi:\/\//i.test(conn.server) && !xmla) {
    [measures, tables, columns, relationships] = await Promise.all([
      run('EVALUATE INFO.VIEW.MEASURES()').then(objects),
      run('EVALUATE INFO.VIEW.TABLES()').then(objects),
      run('EVALUATE INFO.VIEW.COLUMNS()').then(objects),
      run('EVALUATE INFO.VIEW.RELATIONSHIPS()').then(objects),
    ]);
    measures = measures.map((m) => ({ name: m.name, table: m.table, expression: m.expression,
      description: m.description, folder: m.displayfolder, formatString: m.formatstring, dataType: m.datatype }));
    if (measures.some((m) => m.expression == null || !String(m.expression).trim())) {
      try { return await load(conn, call, true); }
      catch (e) {
        throw new Error(`Pivot REST access works independently of XMLA definition access. Power BI returned unavailable DAX expressions, and XMLA metadata retrieval failed: ${e.message}. Verify the workspace XMLA endpoint, capacity XMLA read access and model-definition permissions; update the SqlServer PowerShell module if its client libraries are outdated, or upload a BIM export.`);
      }
    }
    tables = tables.map((t) => ({ name: t.name, hidden: t.ishidden === true }));
    columns = columns.filter((c) => String(c.type || '').toLowerCase() !== 'rownumber').map((c) => ({
      table: c.table, name: c.name, dataType: c.datatype, isKey: c.iskey === true, hidden: c.ishidden === true,
      calculated: String(c.type || '').toLowerCase() === 'calculated' }));
    relationships = relationships.map((r) => ({ from: { table: r.fromtable, column: r.fromcolumn },
      to: { table: r.totable, column: r.tocolumn }, active: r.isactive !== false, crossFilter: r.crossfilterbehavior,
      fromCardinality: r.fromcardinality, toCardinality: r.tocardinality }));
  } else {
    const [measureRows, tableRows, columnRows, relRows] = await Promise.all([
      run('SELECT [Name], [TableID], [Expression], [Description], [DisplayFolder], [FormatString], [DataType] FROM $SYSTEM.TMSCHEMA_MEASURES').then(objects),
      run('SELECT [ID], [Name], [IsHidden] FROM $SYSTEM.TMSCHEMA_TABLES').then(objects),
      run('SELECT [ID], [TableID], [ExplicitName], [DataType], [IsKey], [IsHidden], [Expression] FROM $SYSTEM.TMSCHEMA_COLUMNS').then(objects),
      run('SELECT [Name], [FromTableID], [FromColumnID], [ToTableID], [ToColumnID], [IsActive], [CrossFilteringBehavior], [FromCardinality], [ToCardinality] FROM $SYSTEM.TMSCHEMA_RELATIONSHIPS').then(objects),
    ]);
    const tableById = new Map(tableRows.map((t) => [String(t.id), t]));
    const columnById = new Map(columnRows.map((c) => [String(c.id), c]));
    const tableName = (id, what) => {
      if (!tableById.has(String(id))) throw new Error(`Table metadata is missing for ${what}.`);
      return tableById.get(String(id)).name;
    };
    measures = measureRows.map((m) => ({ name: m.name, table: tableName(m.tableid, `measure "${m.name}"`), expression: m.expression,
      description: m.description, folder: m.displayfolder, formatString: m.formatstring, dataType: m.datatype }));
    tables = tableRows.map((t) => ({ name: t.name, hidden: t.ishidden === true }));
    columns = columnRows.filter((c) => !/^RowNumber-/i.test(String(c.explicitname))).map((c) => ({
      table: tableName(c.tableid, `column "${c.explicitname}"`), name: c.explicitname, dataType: c.datatype,
      isKey: c.iskey === true, hidden: c.ishidden === true, calculated: c.expression != null }));
    relationships = relRows.map((r) => {
      const column = (id) => {
        if (!columnById.has(String(id))) throw new Error(`Column metadata is missing for relationship "${r.name}".`);
        return columnById.get(String(id)).explicitname;
      };
      return { from: { table: tableName(r.fromtableid, `relationship "${r.name}"`), column: column(r.fromcolumnid) },
        to: { table: tableName(r.totableid, `relationship "${r.name}"`), column: column(r.tocolumnid) },
        active: r.isactive !== false, crossFilter: null, fromCardinality: null, toCardinality: null };
    });
  }
  const columnsByTable = new Map();
  for (const { table, ...column } of columns) {
    if (!columnsByTable.has(table)) columnsByTable.set(table, []);
    columnsByTable.get(table).push(column);
  }
  const tableList = tables.map((t) => ({ ...t, columns: columnsByTable.get(t.name) || [] }));
  return ModelCompare.model({ name: conn.catalog, measures, tables: tableList, relationships });
}
function diff(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length + b.length > 2000000)
    throw new Error('Diff inputs must be text with at most 2,000,000 combined characters.');
  if (a === b) return { A: [{ text: a }], B: [{ text: b }] };
  const changes = diffWordsWithSpace(a, b, { timeout: 1500, maxEditLength: 20000 });
  if (!changes) throw new Error('This definition is too complex for an inline diff. Review the original definitions below or narrow the change.');
  return {
    A: changes.filter((c) => !c.added).map((c) => ({ text: c.value, ...(c.removed ? { color: '9C0006', change: 'removed' } : {}) })),
    B: changes.filter((c) => !c.removed).map((c) => ({ text: c.value, ...(c.added ? { color: '006100', change: 'added' } : {}) })),
  };
}
function sheets(result) {
  const a = ModelCompare.sideName(result.A.name, 'A'), b = ModelCompare.sideName(result.B.name, 'B');
  const statusLabel = (text) => text.replace(/Model ([12])/g, (_, n) => (n === '1' ? a : b));
  const headers = ['Measure Name', 'Comparison Status', `${a} Table`, `${b} Table`, `${a} DAX`, `${b} DAX`,
    `${a} Description`, `${b} Description`, `${a} Folder`, `${b} Folder`,
    `${a} Format`, `${b} Format`, `${a} Type`, `${b} Type`, 'Other Changes'];
  const cell = (v) => ({ v: v ?? '', wrap: true });
  const groups = [
    { name: 'Identical Measures', records: result.records.filter((r) => r.status === 'identical') },
    { name: 'Updated Measures', records: result.records.filter((r) => !['identical', 'missingA', 'missingB'].includes(r.status)) },
    { name: 'Missing Measures', records: result.records.filter((r) => ['missingA', 'missingB'].includes(r.status)) },
  ];
  const output = groups.map((group) => ({
    name: group.name, widths: headers.map((_, i) => i >= 4 && i <= 7 ? 70 : 25),
    cells: [headers.map((v) => ({ v, fill: 'hdr' })), ...group.records.map((r) => {
      const values = [r.name, statusLabel(ModelCompare.statuses[r.status]), r.A?.table, r.B?.table, r.A?.expression, r.B?.expression,
        r.A?.description, r.B?.description, r.A?.folder, r.B?.folder, r.A?.formatString, r.B?.formatString,
        r.A?.dataType ?? '(unavailable)', r.B?.dataType ?? '(unavailable)',
        [...r.changedMetadata, ...(r.formattingChanged ? ['DAX formatting/comments'] : [])].join('; ')];
      const row = values.map(cell);
      for (const [field, index] of [['expression', 4], ['description', 6]]) {
        const runs = diff(r.A?.[field] || '', r.B?.[field] || '');
        row[index].runs = runs.A; row[index + 1].runs = runs.B;
      }
      return row;
    })],
  }));
  output.unshift({ name: 'Summary', widths: [40, 100], cells: [
    ['Source model', a], ['Target model', b],
    ['Matching', 'Exact complete measure names; hidden measures included.'],
    ['DAX comparison', 'Whitespace/comments outside literals and identifiers are formatting-only. Token comparison is not proof of semantic equivalence.'],
    ['Unavailable types', 'A missing type is not inferred; unavailable types are shown explicitly.'],
    ...Object.entries(result.summary),
  ].map((row) => row.map(cell)) });
  if (output.some((sheet) => sheet.cells.some((row) => row.some((c) => String(c.v).length > 32767))))
    throw new Error('A definition exceeds Excel\'s 32,767-character cell limit. Use a BIM export to review the full definition.');
  return output;
}
module.exports = { load, objects, diff, sheets };
