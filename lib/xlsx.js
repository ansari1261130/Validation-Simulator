'use strict';
// Dependency-free .xlsx writer (OOXML + ZIP via node:zlib).
const zlib = require('zlib');

const xmlEsc = (s) =>
  String(s)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const FILLS = {
  hdr: { bg: '1F4E78', fg: 'FFFFFF' },
  sub: { bg: 'DDEBF7', fg: '1F3864' },
  a: { bg: 'DDEBF7', fg: '1F3864' },
  b: { bg: 'FFF2CC', fg: '7F6000' },
  ok: { bg: 'C6EFCE', fg: '006100' },
  warn: { bg: 'FFEB9C', fg: '9C5700' },
  fail: { bg: 'FFC7CE', fg: '9C0006' },
  miss: { bg: 'D9D9D9', fg: '404040' },
  modelA: { bg: 'FFC000', fg: '000000' },
  modelB: { bg: 'E4A1DD', fg: '000000' },
  filter: { bg: 'C0E6F5', fg: '000000' },
  pivotHead: { bg: 'C0E6F5', fg: '000000' },
  diffHead: { bg: 'FFFF00', fg: '000000' },
};
const CUSTOM_FORMATS = {
  dollar: '"$"#,##0;-"$"#,##0',
  dollarK: '"$"0.0,"K";-"$"0.0,"K"',
  dollarM: '"$"0.0,,"M";-"$"0.0,,"M"',
  dollarB: '"$"0.0,,,"B";-"$"0.0,,,"B"',
};
const NUMFMT = { general: 0, int: 3, num: 4, pct: 10, text: 49,
  ...Object.fromEntries(Object.keys(CUSTOM_FORMATS).map((name, i) => [name, 164 + i])) };

class Styles {
  constructor() {
    this.fonts = ['<font><sz val="11"/><name val="Calibri"/></font>'];
    this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    this.xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
    this.cache = new Map();
    this.fontIdx = new Map();
    this.fillIdx = new Map();
  }
  font(bold, color, size) {
    const k = `${bold}|${color}|${size}`;
    if (!this.fontIdx.has(k)) {
      this.fonts.push(
        `<font>${bold ? '<b/>' : ''}<sz val="${size || 11}"/>${color ? `<color rgb="FF${color}"/>` : ''}<name val="Calibri"/></font>`
      );
      this.fontIdx.set(k, this.fonts.length - 1);
    }
    return this.fontIdx.get(k);
  }
  fill(bg) {
    if (!bg) return 0;
    if (!this.fillIdx.has(bg)) {
      this.fills.push(`<fill><patternFill patternType="solid"><fgColor rgb="FF${bg}"/><bgColor indexed="64"/></patternFill></fill>`);
      this.fillIdx.set(bg, this.fills.length - 1);
    }
    return this.fillIdx.get(bg);
  }
  xf(cell) {
    const fmt = cell.f || 'general';
    const fillDef = cell.fill ? FILLS[cell.fill] || null : null;
    const bold = !!cell.b || cell.fill === 'hdr';
    const color = cell.color || (fillDef ? fillDef.fg : null);
    const size = cell.size || 11;
    const border = cell.border === false ? 0 : fillDef || cell.border ? 1 : 0;
    const align = cell.align || '';
    const wrap = cell.wrap ? 1 : 0;
    const key = [fmt, cell.fill || '', bold, color || '', size, border, align, wrap].join('|');
    if (key === 'general||false||11|0||0') return 0;
    if (!this.cache.has(key)) {
      const numFmtId = NUMFMT[fmt] ?? 0;
      const fontId = this.font(bold, color, size);
      const fillId = this.fill(fillDef ? fillDef.bg : null);
      const alignXml =
        align || wrap
          ? `<alignment${align ? ` horizontal="${align}"` : ''}${wrap ? ' wrapText="1"' : ''} vertical="top"/>`
          : '';
      this.xfs.push(
        `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${border}" xfId="0"` +
          `${numFmtId ? ' applyNumberFormat="1"' : ''} applyFont="1"${fillId ? ' applyFill="1"' : ''}` +
          `${border ? ' applyBorder="1"' : ''}${alignXml ? ` applyAlignment="1">${alignXml}</xf>` : '/>'}`
      );
      this.cache.set(key, this.xfs.length - 1);
    }
    return this.cache.get(key);
  }
  xml() {
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      `<numFmts count="${Object.keys(CUSTOM_FORMATS).length}">` +
      Object.entries(CUSTOM_FORMATS).map(([name, code]) => `<numFmt numFmtId="${NUMFMT[name]}" formatCode="${xmlEsc(code)}"/>`).join('') + '</numFmts>' +
      `<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts>` +
      `<fills count="${this.fills.length}">${this.fills.join('')}</fills>` +
      '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
      '<border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right>' +
      '<top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
    );
  }
}

function sheetXml(sheet, styles) {
  const rows = sheet.cells || [];
  let maxCols = 0;
  let sd = '';
  rows.forEach((row, r) => {
    if (!row || !row.length) return;
    maxCols = Math.max(maxCols, row.length);
    let cx = '';
    row.forEach((raw, c) => {
      if (raw === null || raw === undefined || raw === '') return;
      const cell = typeof raw === 'object' && !(raw instanceof Date) ? raw : { v: raw };
      const s = styles.xf(cell);
      const ref = `${colName(c)}${r + 1}`;
      const sAttr = s ? ` s="${s}"` : '';
      const v = cell.v;
      if (cell.formula) {
        const cached = v;
        if (typeof cached === 'number' && Number.isFinite(cached)) cx += `<c r="${ref}"${sAttr}><f>${xmlEsc(cell.formula)}</f><v>${cached}</v></c>`;
        else cx += `<c r="${ref}"${sAttr} t="str"><f>${xmlEsc(cell.formula)}</f><v>${xmlEsc(cached ?? '')}</v></c>`;
      } else if (Array.isArray(cell.runs) && cell.runs.length) {
        cx += `<c r="${ref}"${sAttr} t="inlineStr"><is>${cell.runs.map((run) => {
          if (typeof run.text !== 'string' || run.color && !/^[0-9A-F]{6}$/i.test(run.color)) throw new Error('Invalid rich-text run.');
          return `<r>${run.color ? `<rPr><color rgb="FF${run.color}"/></rPr>` : ''}<t xml:space="preserve">${xmlEsc(run.text)}</t></r>`;
        }).join('')}</is></c>`;
      } else if (typeof v === 'number') {
        if (Number.isFinite(v)) cx += `<c r="${ref}"${sAttr}><v>${v}</v></c>`;
      } else if (typeof v === 'boolean') {
        cx += `<c r="${ref}"${sAttr} t="b"><v>${v ? 1 : 0}</v></c>`;
      } else if (v !== null && v !== undefined) {
        cx += `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
      } else if (s) {
        cx += `<c r="${ref}"${sAttr}/>`;
      }
    });
    const height = sheet.rowHeights?.[r];
    if (height !== undefined && (!Number.isFinite(height) || height <= 0 || height > 409)) throw new Error('Excel row heights must be between 0 and 409 points.');
    if (cx) sd += `<row r="${r + 1}"${height ? ` ht="${height}" customHeight="1"` : ''}>${cx}</row>`;
  });

  const f = sheet.freeze || null;
  let views = '<sheetViews><sheetView workbookViewId="0"';
  if (sheet.hideGrid) views += ' showGridLines="0"';
  views += '>';
  if (f && (f.row || f.col)) {
    const tl = `${colName(f.col || 0)}${(f.row || 0) + 1}`;
    const pane = f.row && f.col ? 'bottomRight' : f.row ? 'bottomLeft' : 'topRight';
    views += `<pane${f.col ? ` xSplit="${f.col}"` : ''}${f.row ? ` ySplit="${f.row}"` : ''} topLeftCell="${tl}" activePane="${pane}" state="frozen"/>`;
    views += `<selection pane="${pane}"/>`;
  }
  views += '</sheetView></sheetViews>';

  const widths = sheet.widths || [];
  const cols = widths.length
    ? '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>'
    : '';
  const af = sheet.autofilter ? `<autoFilter ref="${sheet.autofilter}"/>` : '';
  const merges =
    sheet.merges && sheet.merges.length
      ? `<mergeCells count="${sheet.merges.length}">` +
        sheet.merges.map(([r1, c1, r2, c2]) => `<mergeCell ref="${colName(c1)}${r1 + 1}:${colName(c2)}${r2 + 1}"/>`).join('') +
        '</mergeCells>'
      : '';

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    views + '<sheetFormatPr defaultRowHeight="15"/>' + cols + `<sheetData>${sd}</sheetData>` + af + merges +
    '</worksheet>'
  );
}

function safeSheetName(name, used) {
  let n = String(name || 'Sheet').replace(/[\[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet';
  let i = 2;
  const base = n;
  while (used.has(n.toLowerCase())) n = `${base.slice(0, 28)} ${i++}`;
  used.add(n.toLowerCase());
  return n;
}

function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const dosTime = 0;
  const dosDate = ((2024 - 1980) << 9) | (1 << 5) | 1;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.from(e.data, 'utf8');
    const comp = zlib.deflateRawSync(data);
    const crc = zlib.crc32(data) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, name, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(dosTime, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += lh.length + name.length + comp.length;
  }
  const cdSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

// workbook: { sheets:[{ name, cells:[[value|{v,f,fill,b,formula,...}]], merges:[[r1,c1,r2,c2]], widths:[], freeze:{row,col}, autofilter:'A1:C9', hideGrid }] }
function buildXlsx(workbook) {
  const styles = new Styles();
  const used = new Set();
  const sheets = workbook.sheets.map((s) => ({ ...s, name: safeSheetName(s.name, used) }));
  const sheetXmls = sheets.map((s) => sheetXml(s, styles));
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const entries = [
    {
      name: '[Content_Types].xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
        '</Types>',
    },
    {
      name: '_rels/.rels',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        `<Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>` +
        sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        '</sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', data: styles.xml() },
    ...sheetXmls.map((x, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: x })),
  ];
  return zip(entries);
}

module.exports = { buildXlsx, colName };
