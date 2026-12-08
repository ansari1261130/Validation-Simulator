'use strict';
const ExcelJS = require('exceljs');
const path = require('path');
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_ROWS = 100000;
const MAX_CELLS = 2000000;

function dataset(matrix, name, sheet) {
  if (!matrix.length) throw new Error(`${sheet}: no header row found.`);
  const columns = matrix[0].map((v) => v == null ? '' : String(v));
  if (!columns.length || columns.some((c) => !c.trim())) throw new Error(`${sheet}: column headers cannot be blank.`);
  if (new Set(columns).size !== columns.length) throw new Error(`${sheet}: duplicate column headers are not supported.`);
  const rows = [], rowNumbers = [];
  matrix.slice(1).forEach((row, i) => {
    if (row.every((v) => v == null || v === '')) return;
    if (row.length > columns.length) throw new Error(`${sheet}: row ${i + 2} has more cells than the header.`);
    rows.push(Array.from({ length: columns.length }, (_, c) => row[c] === '' || row[c] == null ? null : row[c]));
    rowNumbers.push(i + 2);
  });
  if (rows.length > MAX_ROWS || (rows.length + 1) * columns.length > MAX_CELLS)
    throw new Error(`File exceeds ${MAX_ROWS.toLocaleString()} rows or ${MAX_CELLS.toLocaleString()} cells.`);
  return { name, sheet, columns, rows, rowNumbers };
}

function parseCsv(text, delimiter = ',') {
  if (![',', ';', '\t'].includes(delimiter)) throw new Error('Unsupported CSV delimiter.');
  text = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], value = '', quoted = false, started = false, closed = false, cells = 0;
  const pushCell = () => {
    if (++cells > MAX_CELLS) throw new Error(`CSV exceeds ${MAX_CELLS.toLocaleString()} cells.`);
    row.push(value); value = ''; started = closed = false;
  };
  const pushRow = () => {
    pushCell(); rows.push(row); row = [];
    if (rows.length > MAX_ROWS + 1) throw new Error(`CSV exceeds ${MAX_ROWS.toLocaleString()} rows.`);
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { value += '"'; i++; }
        else { quoted = false; closed = true; }
      } else value += c;
    } else if (c === delimiter) pushCell();
    else if (c === '\n' || c === '\r') {
      pushRow();
      if (c === '\r' && text[i + 1] === '\n') i++;
    } else if (c === '"' && !started) { quoted = started = true; }
    else {
      if (closed || c === '"') throw new Error('Malformed CSV: unexpected content beside a quoted value.');
      value += c; started = true;
    }
  }
  if (quoted) throw new Error('Malformed CSV: unclosed quoted field.');
  if (started || row.length || closed) pushRow();
  return rows;
}

function checkZip(buffer) {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { end = i; break; }
  }
  if (end < 0) throw new Error('Invalid XLSX ZIP directory.');
  const entries = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16), size = 0;
  if (entries > 10000 || buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6)) throw new Error('Unsupported or oversized XLSX archive.');
  for (let i = 0; i < entries; i++) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Invalid XLSX ZIP entry.');
    size += buffer.readUInt32LE(offset + 24);
    if (size > 150 * 1024 * 1024) throw new Error('Expanded XLSX exceeds 150 MB.');
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
}

function cellValue(cell) {
  const value = cell.value;
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object') {
    if (typeof value === 'number' && (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value)))
      throw new Error(`Cell ${cell.address}: numeric value exceeds supported precision. Store long IDs as text.`);
    return value;
  }
  if (value.formula !== undefined || value.sharedFormula !== undefined) {
    if (value.result === undefined) throw new Error(`Cell ${cell.address}: formula has no cached result. Recalculate and save in Excel first.`);
    return cellValue({ value: value.result, address: cell.address });
  }
  if (value.richText) return value.richText.map((r) => r.text).join('');
  if (value.hyperlink) return value.text;
  if (value.error) throw new Error(`Cell ${cell.address}: Excel error ${value.error}.`);
  throw new Error(`Cell ${cell.address}: unsupported Excel cell type.`);
}

async function importFile({ name, content, delimiter = ',' }) {
  if (typeof name !== 'string' || typeof content !== 'string') throw new Error('Supply a file name and base64 content.');
  if (!/\.(csv|xlsx)$/i.test(name)) throw new Error('Choose a .csv or .xlsx file. Legacy .xls is not supported.');
  if (content.length > Math.ceil(MAX_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(content)) throw new Error('Invalid or oversized file (maximum 25 MB).');
  const buffer = Buffer.from(content, 'base64');
  if (!buffer.length || buffer.length > MAX_BYTES) throw new Error('File is empty or exceeds 25 MB.');
  name = path.basename(name);
  if (/\.csv$/i.test(name)) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return { sheets: [dataset(parseCsv(text, delimiter), name, 'CSV')] };
  }
  checkZip(buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheets = [];
  let totalCells = 0, totalRows = 0, formulaCount = 0;
  for (const sheet of workbook.worksheets) {
    if (!sheet.rowCount) continue;
    if (sheet.rowCount > MAX_ROWS + 1 || sheet.rowCount * sheet.columnCount > MAX_CELLS)
      throw new Error(`Worksheet "${sheet.name}" exceeds the row/cell limit.`);
    if (sheet.model.merges?.length) throw new Error(`Worksheet "${sheet.name}" contains merged cells. Unmerge them before comparison.`);
    const matrix = [];
    for (let i = 1; i <= sheet.rowCount; i++) {
      const row = sheet.getRow(i);
      const values = [];
      for (let c = 1; c <= row.cellCount; c++) {
        const cell = row.getCell(c);
        if (cell.type === ExcelJS.ValueType.Formula) formulaCount++;
        values.push(cellValue(cell));
      }
      while (values.length && values[values.length - 1] == null) values.pop();
      matrix.push(values);
    }
    const data = dataset(matrix, name, sheet.name);
    totalCells += (data.rows.length + 1) * data.columns.length; totalRows += data.rows.length;
    if (totalCells > MAX_CELLS || totalRows > MAX_ROWS) throw new Error('Workbook exceeds the total row/cell limit.');
    sheets.push(data);
  }
  if (!sheets.length) throw new Error('Workbook contains no non-empty worksheets.');
  return { sheets, formulaCount };
}

module.exports = { importFile, parseCsv, dataset };
