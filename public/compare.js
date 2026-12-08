/* Comparison engine: joins two pivot results on (row key, column key) and computes difference / variance.
   Works in the browser (window.Compare) and in Node (require). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Compare = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const SEP = ' | ';
  const KEY_SEP = '\u0001';
  const RANK = { ok: 0, empty: 0, warn: 1, fail: 2, onlyA: 3, onlyB: 3 };

  const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').replace(/\s*\|\s*/g, SEP).toLowerCase();

  /* ---- calendar months: "Apr-2026", "April 2026", "April, 2026", "2026-04", "04/2026" all mean the same month ---- */
  const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const MONTH_ABBR = MONTH_NAMES.map((m) => m.slice(0, 3));
  const monthIndex = (word) => {
    const w = word.toLowerCase();
    if (w === 'sept') return 8;
    const full = MONTH_NAMES.indexOf(w);
    return full >= 0 ? full : MONTH_ABBR.indexOf(w);
  };
  const monthTag = (year, index) => `month:${year}-${String(index + 1).padStart(2, '0')}`;

  // "month:2026-04" when the whole text is one calendar month and year, otherwise null. Words around it, day numbers,
  // two-digit years and fiscal labels such as "FY27 Apr" are deliberately not guessed.
  function monthKey(text) {
    const t = String(text ?? '').trim().replace(/\s+/g, ' ');
    let m = /^([A-Za-z]{3,9})\.?(?:\s*[,.\/-]\s*|\s+)((?:19|20)\d{2})$/.exec(t);
    if (m && monthIndex(m[1]) >= 0) return monthTag(m[2], monthIndex(m[1]));
    m = /^((?:19|20)\d{2})(?:\s*[,.\/-]\s*|\s+)([A-Za-z]{3,9})\.?$/.exec(t);
    if (m && monthIndex(m[2]) >= 0) return monthTag(m[1], monthIndex(m[2]));
    m = /^((?:19|20)\d{2})[-\/](0?[1-9]|1[0-2])$/.exec(t);
    if (m) return monthTag(m[1], Number(m[2]) - 1);
    m = /^(0?[1-9]|1[0-2])[-\/]((?:19|20)\d{2})$/.exec(t);
    if (m) return monthTag(m[2], Number(m[1]) - 1);
    return null;
  }

  // Key used to join the two models' members: normalised text, except that calendar months compare by month and year.
  // Multi-field labels ("Area | Apr-2026") are keyed part by part.
  const canon = (s) => norm(s).split(SEP).map((part) => monthKey(part) ?? part).join(SEP);

  // Every common spelling of the month in `text` (lower-case), or [] when it is not a calendar month.
  function monthSpellings(text) {
    const tag = monthKey(text);
    if (!tag) return [];
    const [, year, mm] = /^month:(\d{4})-(\d{2})$/.exec(tag);
    const i = Number(mm) - 1;
    const names = [...new Set([MONTH_NAMES[i], MONTH_ABBR[i], ...(i === 8 ? ['sept'] : [])])];
    const out = new Set();
    for (const name of names) for (const sep of [' ', ', ', '-', '/', ' - ']) { out.add(`${name}${sep}${year}`); out.add(`${year}${sep}${name}`); }
    out.add(`${year}-${mm}`); out.add(`${mm}/${year}`); out.add(`${i + 1}/${year}`);
    return [...out];
  }
  const disp = (v) => (v === null || v === undefined || v === '' ? '(blank)' : String(v));
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  // Calendar months sort by date, everything else naturally; multi-field labels are compared part by part.
  function labelOrder(a, b) {
    const x = String(a).split(SEP), y = String(b).split(SEP);
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      const mx = monthKey(x[i]), my = monthKey(y[i]);
      const c = mx && my ? (mx < my ? -1 : mx > my ? 1 : 0) : natural(x[i], y[i]);
      if (c) return c;
    }
    return x.length - y.length;
  }
  const sum = (a) => a.reduce((x, y) => x + y, 0);

  function normMap(valueMap) {
    const m = new Map();
    for (const [k, v] of Object.entries(valueMap || {})) {
      if (!norm(k) || !norm(v)) throw new Error('Value map entries need both a B value and an A value. Use (blank) for blank members.');
      if (m.has(norm(k)) && norm(m.get(norm(k))) !== norm(v)) throw new Error(`Conflicting value mappings for "${k}".`);
      m.set(norm(k), v);
    }
    return m;
  }

  function parseValueMap(text) {
    const map = {};
    text.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      const parts = line.split('=>');
      if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) {
        throw new Error(`Line ${i + 1}: enter B value => A value. Use (blank) for blank members.`);
      }
      const key = parts[0].trim(), value = parts[1].trim();
      if (Object.hasOwn(map, key) && norm(map[key]) !== norm(value)) throw new Error(`Line ${i + 1}: conflicting mapping for "${key}".`);
      Object.defineProperty(map, key, { value, enumerable: true, configurable: true, writable: true });
    });
    normMap(map);
    return map;
  }

  function canonicalValue(side, value, map) {
    const key = norm(disp(value));
    return side === 'B' && map.has(key) ? canon(map.get(key)) : canon(key);
  }

  function cellStatus(a, b, o) {
    if (a === null && b === null) return 'empty';
    if (a === null) return 'onlyB';
    if (b === null) return 'onlyA';
    const diff = a - b;
    if (Math.abs(diff) <= o.absTol) return 'ok';
    const pct = b !== 0 ? Math.abs(diff / b) * 100 : Infinity;
    if (pct <= o.okPct) return 'ok';
    return pct <= o.failPct ? 'warn' : 'fail';
  }

  function makeCell(a, b, o) {
    const diff = (a ?? 0) - (b ?? 0);
    let pct = null;
    if (b !== null && b !== 0) pct = ((a ?? 0) - b) / Math.abs(b) * 100;
    else if ((a ?? 0) === 0 && (b ?? 0) === 0 && (a !== null || b !== null)) pct = 0;
    return { a, b, diff, pct, status: cellStatus(a, b, o) };
  }

  // Parse one side's positional result into Map(rowKey -> { display, cols: Map(colKey -> { display, vals }) })
  function parseSide(side, layout, res, o) {
    const counts = (pairs) => pairs.map((p) => (p[side] || []).length);
    const rc = counts(layout.rows);
    const cc = counts(layout.cols);
    const nR = sum(rc);
    const nC = sum(cc);
    const nV = layout.values.length;
    const maps = (pairs) => pairs.map((p) => (side === 'B' ? normMap(p.valueMap) : null));
    const rMaps = maps(layout.rows);
    const cMaps = maps(layout.cols);

    const keyed = (row, from, cnt, mp) => {
      let i = from;
      const display = [];
      const key = [];
      cnt.forEach((n, idx) => {
        let k = row.slice(i, i + n).map(disp).join(SEP);
        i += n;
        const mapped = mp[idx] && mp[idx].has(norm(k)) ? mp[idx].get(norm(k)) : k;
        display.push(mapped);
        key.push(canon(mapped));
      });
      return { display, key: key.join(KEY_SEP) };
    };

    const out = new Map();
    for (const row of res.rows) {
      const r = keyed(row, 0, rc, rMaps);
      const c = keyed(row, nR, cc, cMaps);
      const vals = row.slice(nR + nC, nR + nC + nV).map(num);
      let entry = out.get(r.key);
      if (!entry) out.set(r.key, (entry = { display: r.display, cols: new Map() }));
      if (entry.cols.has(c.key)) throw new Error(`Model ${side}: multiple source groups map to "${[...r.display, ...c.display].join(SEP)}". Use unique value mappings or a finer grain; values cannot safely be combined for non-additive measures.`);
      entry.cols.set(c.key, { display: c.display, vals });
    }
    return out;
  }

  function parseTotals(side, layout, res) {
    const cc = layout.cols.map((p) => (p[side] || []).length);
    const nC = sum(cc);
    const nV = layout.values.length;
    const cMaps = layout.cols.map((p) => (side === 'B' ? normMap(p.valueMap) : null));
    const out = new Map();
    for (const row of res.rows) {
      let i = 0;
      const key = [];
      const display = [];
      cc.forEach((n, idx) => {
        let k = row.slice(i, i + n).map(disp).join(SEP);
        i += n;
        const mp = cMaps[idx];
        if (mp && mp.has(norm(k))) k = mp.get(norm(k));
        display.push(k);
        key.push(canon(k));
      });
      const ck = key.join(KEY_SEP);
      if (out.has(ck)) throw new Error(`Model ${side}: multiple total groups map to "${display.join(SEP)}". Use unique column value mappings.`);
      out.set(ck, { display, vals: row.slice(nC, nC + nV).map(num) });
    }
    return out;
  }

  function compare(layout, resA, resB, totalsA, totalsB, opts) {
    const o = { okPct: 0.1, failPct: 1, absTol: 0.005, ...(opts || {}) };
    const nV = layout.values.length;
    const A = parseSide('A', layout, resA, o);
    const B = parseSide('B', layout, resB, o);

    const rowKeys = new Map();
    for (const m of [A, B]) for (const [k, e] of m) if (!rowKeys.has(k)) rowKeys.set(k, e.display);
    const colKeys = new Map();
    for (const m of [A, B]) for (const e of m.values()) for (const [k, c] of e.cols) if (!colKeys.has(k)) colKeys.set(k, c.display);
    if (!layout.cols.length) colKeys.set('', []);

    const sortedRows = [...rowKeys.entries()].sort((x, y) => labelOrder(x[1].join(SEP), y[1].join(SEP)));
    const sortedCols = [...colKeys.entries()].sort((x, y) => labelOrder(x[1].join(SEP), y[1].join(SEP)));
    const nulls = () => Array(nV).fill(null);

    const rows = sortedRows.map(([key, display]) => {
      const ea = A.get(key);
      const eb = B.get(key);
      const cells = sortedCols.map(([ck]) => {
        const va = (ea && ea.cols.get(ck) && ea.cols.get(ck).vals) || nulls();
        const vb = (eb && eb.cols.get(ck) && eb.cols.get(ck).vals) || nulls();
        return va.map((a, i) => makeCell(a, vb[i], o));
      });
      let status = 'empty';
      for (const group of cells) for (const c of group) if (RANK[c.status] > RANK[status] || (status === 'empty' && c.status === 'ok')) status = c.status;
      return { key, display, cells, status, inA: !!ea, inB: !!eb };
    });

    const ta = totalsA ? parseTotals('A', layout, totalsA) : null;
    const tb = totalsB ? parseTotals('B', layout, totalsB) : null;
    const totalCells = sortedCols.map(([ck]) => {
      const va = (ta && ta.get(ck) && ta.get(ck).vals) || nulls();
      const vb = (tb && tb.get(ck) && tb.get(ck).vals) || nulls();
      return va.map((a, i) => makeCell(a, vb[i], o));
    });

    const summary = { rows: rows.length, ok: 0, warn: 0, fail: 0, onlyA: 0, onlyB: 0, empty: 0, maxAbsPct: 0 };
    for (const r of rows) {
      summary[r.status]++;
      for (const g of r.cells) for (const c of g) if (c.pct !== null) summary.maxAbsPct = Math.max(summary.maxAbsPct, Math.abs(c.pct));
    }

    return {
      cols: sortedCols.map(([key, display]) => ({ key, display })),
      rows,
      totals: totalCells,
      summary,
      opts: o,
    };
  }

  return { compare, norm, canon, monthKey, monthSpellings, normMap, parseValueMap, canonicalValue, SEP, cellStatus, makeCell };
});
