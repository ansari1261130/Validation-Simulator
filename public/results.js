'use strict';
/* Run queries, render comparison / pivots, export to Excel */

const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtNum = (v) => (v === null || v === undefined ? '—' : nf.format(v));
const fmtPct = (p) => (p === null || p === undefined ? 'n/a' : `${p > 0 ? '+' : ''}${p.toFixed(2)}%`);
const sumOf = (a) => a.reduce((x, y) => x + y, 0);
const pairName = (p) => p.label || (p.A[0] || p.B[0] || {}).name || 'Item';
const view = { tab: 'cmp', hide: false, status: 'all', q: '', limit: 1000 };

function preflight(L = state.layout) {
  const errs = [];
  try { validatePivotSettings(L); }
  catch (e) { errs.push(e.message); }
  for (const area of ['filters', 'rows', 'cols']) {
    for (const p of L[area]) {
      try { Compare.normMap(p.valueMap); }
      catch (e) { errs.push(`${pairName(p)}: ${e.message}`); }
    }
  }
  for (const s of SIDES) {
    if (!state.sides[s].server.trim()) errs.push(`Enter a server for ${label(s)}.`);
    else if (!isDemoServer(state.sides[s].server) && !state.sides[s].catalog.trim()) errs.push(`Choose a database for ${label(s)}.`);
    if (state.sides[s].bim && state.sides[s].index) {
      for (const area of ['filters', 'rows', 'cols', 'values']) L[area].forEach((p) => p[s].forEach((f) => {
        const found = state.sides[s].index[f.kind].some((candidate) =>
          candidate.name === f.name && (f.kind === 'measure' || candidate.table === f.table));
        if (!found) errs.push(`${label(s)}: ${fdisp(f)} is not present in the imported BIM. Update this section's field or load live fields.`);
      }));
    }
  }
  if (!L.values.length) errs.push('Add at least one measure to Values.');
  L.values.forEach((p) => SIDES.forEach((s) => { if (!p[s].length) errs.push(`Value “${pairName(p)}” has no measure for ${label(s)}.`); }));
  for (const a of ['rows', 'cols']) {
    L[a].forEach((p) => SIDES.forEach((s) => {
      if (!p[s].length) errs.push(`${a === 'rows' ? 'Row' : 'Column'} “${pairName(p)}” has no field for ${label(s)} — drag its counterpart into ${label(s)}'s pane or use “pick…” in the edit section (needed to compare).`);
    }));
  }
  for (const s of SIDES) {
    const seen = new Set();
    for (const f of [...L.rows, ...L.cols].flatMap((p) => p[s])) {
      const k = `${f.table}\u0000${f.name}`.toLowerCase();
      if (seen.has(k)) errs.push(`${label(s)}: ${fdisp(f)} is used more than once across Rows and Columns. A column can only be grouped once — remove one of them.`);
      seen.add(k);
    }
  }
  return errs;
}

function specFor(side, includeRows, L = state.layout) {
  const flat = (pairs) => pairs.flatMap((p) => p[side].map((f) => ({ table: f.table, column: f.name })));
  const filters = new Map();
  const exclusions = [];
  const addFilter = (f, selection) => {
    if (!selection || !selection.values.length) return;
    if (selection.mode === 'exclude') {
      exclusions.push({ table: f.table, column: f.name, type: selection.type, values: [...selection.values], exclude: true });
      return;
    }
    const key = JSON.stringify([f.table.toLowerCase(), f.name.toLowerCase()]);
    const previous = filters.get(key);
    const valueKey = (v) => v == null ? 'null' : `${typeof v}:${String(v).toLowerCase()}`;
    const allowed = previous && new Set(previous.values.map(valueKey));
    const values = allowed ? selection.values.filter((v) => allowed.has(valueKey(v))) : [...selection.values];
    filters.set(key, { table: f.table, column: f.name, type: selection.type, values, matchNone: !values.length });
  };
  L.filters.forEach((p) => { if (p[side].length) addFilter(p[side][0], p.filter[side]); });
  for (const area of ['rows', 'cols']) {
    L[area].forEach((p) => p[side].forEach((f) => addFilter(f, p.selections?.[side]?.[fkey(f)])));
  }
  return {
    rows: includeRows ? flat(L.rows) : [],
    cols: flat(L.cols),
    filters: [...filters.values(), ...exclusions],
    values: L.values.map((p) => ({ measure: p[side][0].name })),
    pivotFilters: resolvedPivotFilters(L, side),
  };
}

function targetFields(layout, target, side) {
  const pair = layout[target.area]?.find((p) => p.id === target.pairId);
  if (!pair || !['rows', 'cols'].includes(target.area)) throw new Error('A pivot filter references a removed field. Clear that filter or restore the field.');
  const fields = target.fieldKey ? pair[side].filter((f) => fkey(f) === target.fieldKey) : pair[side];
  if (!fields.length) throw new Error('A pivot filter references a removed source field.');
  return { pair, fields: fields.map((f) => ({ table: f.table, column: f.name })),
    valueMap: target.canonical && side === 'B' ? pair.valueMap : {} };
}

function resolvedPivotFilters(layout, side) {
  return (layout.pivotFilters || []).filter((r) => r.side === 'both' || r.side === side).map((r) => {
    const target = targetFields(layout, r, side);
    const measure = r.value && layout.values.find((p) => p.id === r.value.measureId)?.[side]?.[0]?.name;
    if (r.value && !measure) throw new Error('A pivot value filter references a removed measure.');
    return { fields: target.fields, valueMap: withMonthSpellings(target, r, side), members: r.members, excluded: r.excluded, label: r.label,
      value: r.value ? { ...r.value, measure } : null };
  });
}

// Model B's month labels ("April 2026") reach the shared member ("Apr-2026") through its spellings, unless the user mapped them.
function withMonthSpellings(target, rule, side) {
  if (side !== 'B' || !rule.canonical || target.fields.length !== 1) return target.valueMap;
  const valueMap = { ...target.valueMap };
  const taken = new Set(Object.keys(valueMap).map(Compare.norm));
  for (const member of [...(rule.members || []), ...(rule.excluded || [])]) {
    for (const spelling of Compare.monthSpellings(member)) {
      if (taken.has(spelling)) continue;
      taken.add(spelling);
      valueMap[spelling] = member;
    }
  }
  return valueMap;
}

function validatePivotSettings(layout) {
  for (const rule of [...(layout.pivotFilters || []), ...(layout.pivotSort || [])]) {
    if (!['both', 'A', 'B'].includes(rule.side) || !['cmp', 'A', 'B'].includes(rule.view)) throw new Error('Invalid pivot filter scope.');
    (rule.side === 'both' ? SIDES : [rule.side]).forEach((side) => targetFields(layout, rule, side));
  }
  SIDES.forEach((side) => resolvedPivotFilters(layout, side).forEach(Pivot.validate));
  const views = new Set();
  for (const sort of layout.pivotSort || []) {
    if (!['label', 'value'].includes(sort.kind) || !['asc', 'desc'].includes(sort.direction) || views.has(sort.view)) throw new Error('Invalid or duplicate pivot sorting configuration.');
    views.add(sort.view);
    if (sort.kind === 'value' && (!SIDES.includes(sort.scoreSide) || !layout.values.some((p) => p.id === sort.measureId && p[sort.scoreSide]?.length))) throw new Error('Choose a valid source measure for sorting.');
  }
}

function buildQueries(side, layout = state.layout) {
  const q = [{ name: 'main', spec: specFor(side, true, layout) }];
  if (layout.rows.length) q.push({ name: 'total', spec: specFor(side, false, layout) });
  for (const sort of layout.pivotSort || []) {
    if (sort.kind !== 'value' || sort.scoreSide !== side) continue;
    const measure = layout.values.find((p) => p.id === sort.measureId)?.[side]?.[0]?.name;
    if (!measure) throw new Error('A pivot sort references a removed measure.');
    q.push({ name: `sort:${sort.view}`, spec: { ...specFor(side, true, layout), rows: targetFields(layout, sort, side).fields, cols: [], values: [{ measure }] } });
  }
  return q;
}

function readOpts() {
  state.opts.okPct = Number($('#okPct').value) || 0;
  state.opts.failPct = Math.max(Number($('#failPct').value) || 0, state.opts.okPct);
  state.opts.maxRows = Math.max(Number($('#maxRows').value) || 50000, 100);
  persist();
  renderSections();
}

function showRunMsg(text, isErr) {
  const el = $('#runMsg');
  el.textContent = text;
  el.style.color = isErr ? '#8a1c28' : '';
}

// Queries both models and builds a comparison result without touching any UI state.
async function computeResult(layout, opts, connections) {
  const started = performance.now();
  const settled = await Promise.allSettled(SIDES.map((side) => api('/api/pivot', { conn: connections[side], maxRows: opts.maxRows, queries: buildQueries(side, layout) })));
  const failed = settled.map((r, i) => (r.status === 'rejected' ? `${label(SIDES[i])}: ${r.reason.message}` : null)).filter(Boolean);
  if (failed.length) throw Object.assign(new Error(failed.join('\n\n')), { failed });
  const raw = {};
  SIDES.forEach((side, i) => {
    const res = settled[i].value.results;
    const main = res.find((r) => r.name === 'main');
    raw[side] = { main, total: res.find((r) => r.name === 'total') || (layout.rows.length ? null : main),
      sorts: Object.fromEntries(res.filter((r) => r.name.startsWith('sort:')).map((r) => [r.name.slice(5), r])) };
  });
  const cmp = Compare.compare(layout, raw.A.main, raw.B.main, raw.A.total, raw.B.total, opts);
  const result = {
    layout, cmp, raw, at: new Date(), elapsed: performance.now() - started,
    conn: Object.fromEntries(SIDES.map((s) => [s, { label: connections[s].label, server: connections[s].server, catalog: connections[s].catalog }])),
    opts,
  };
  (layout.pivotSort || []).filter((sort) => sort.kind === 'value').forEach((sort) => sortScores(result, sort));
  sortComparison(result);
  return result;
}

const sourceConnections = () => Object.fromEntries(SIDES.map((s) => [s, { ...connOf(s), label: label(s) }]));

async function run({ layout: requestedLayout, tab = 'cmp' } = {}) {
  if (state.running) { toast('A query is already running. Wait for it to finish.', true); return false; }
  const errs = preflight(requestedLayout || state.layout);
  if (errs.length) {
    showRunMsg('');
    const box = $('#results');
    box.hidden = false;
    const plan = requestedLayout ? [] : orphanPlan();
    const fix = plan.length ? h('div', { class: 'pair-fix' },
      h('b', {}, `These ${plan.length === 1 ? 'item has' : 'items have'} a field in only one model. Pair them?`),
      h('ul', {}, ...plan.map(({ area, a, b }) => h('li', {}, `${label('A')} ${fdisp(a.A[0])}  ↔  ${label('B')} ${fdisp(b.B[0])}  (${area})`))),
      h('button', { class: 'primary', onclick: async () => { const n = applyOrphanPlan(plan); if (n) { toast(`Paired ${n} item(s).`); await run(); } } }, `Pair these (${plan.length})`)) : null;
    box.replaceChildren(h('div', { class: 'errbox' }, ['Fix the following before running:\n', ...errs.map((e) => `• ${e}\n`)], fix));
    return false;
  }
  readOpts();
  const btn = $('#btnRun');
  state.running = true;
  btn.disabled = true;
  renderSections();
  showRunMsg('Running queries on both models…');
  const version = state.runVersion;
  const opts = { ...state.opts };
  const connections = sourceConnections();
  try {
    const layout = JSON.parse(JSON.stringify(requestedLayout || state.layout));
    let result;
    try { result = await computeResult(layout, opts, connections); }
    catch (e) {
      if (!e.failed) throw e;
      if (version !== state.runVersion) return false;
      const box = $('#results');
      if (!requestedLayout) {
        box.hidden = false;
        box.replaceChildren(h('div', { class: 'errbox' }, e.failed.join('\n\n')));
      } else toast(e.failed.join('\n\n'), true);
      showRunMsg(requestedLayout ? 'Filter query failed. Previous results and filters were kept.' : 'Query failed.', true);
      return false;
    }
    if (version !== state.runVersion) return false;
    state.result = result;
    if (requestedLayout) {
      state.layout = layout;
      renderAreas();
      persist();
    }
    rememberResult(state.result);
    persist();
    renderSections();
    view.tab = tab;
    view.limit = 1000;
    renderResults();
    showRunMsg(`Done in ${(state.result.elapsed / 1000).toFixed(1)}s`);
    $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  } catch (e) {
    if (version === state.runVersion) showRunMsg(e.message, true);
    return false;
  } finally {
    state.running = false;
    btn.disabled = false;
    renderSections();
  }
}

function sortScores(R, sort) {
  const side = sort.scoreSide;
  const target = targetFields(R.layout, sort, side);
  const data = R.raw[side].sorts?.[sort.view];
  if (!data) throw new Error('The source did not return the pivot sort scores.');
  if (data.truncated) throw new Error('Pivot sort scores were truncated. Add source filters or raise Max rows before sorting by value.');
  return new Map(data.rows.map((r) =>
    [Compare.canon(Pivot.display(r.slice(0, target.fields.length), target.valueMap)), r[target.fields.length]]));
}

function sortComparison(R) {
  const sort = (R.layout.pivotSort || []).find((s) => s.view === 'cmp');
  if (!sort) return;
  const i = R.layout[sort.area].findIndex((p) => p.id === sort.pairId);
  const scores = sort.kind === 'value' ? sortScores(R, sort) : new Map();
  const labelOf = (item) => item.display[i];
  if (sort.area === 'rows') R.cmp.rows = Pivot.sort(R.cmp.rows, sort, labelOf, (r) => scores.get(Compare.canon(labelOf(r))));
  else {
    const order = Pivot.sort(R.cmp.cols.map((c, index) => ({ ...c, index })), sort, labelOf, (c) => scores.get(Compare.canon(labelOf(c))));
    R.cmp.rows.forEach((r) => { r.cells = order.map((c) => r.cells[c.index]); });
    R.cmp.totals = order.map((c) => R.cmp.totals[c.index]);
    R.cmp.cols = order.map(({ index, ...c }) => c);
  }
}

function sortedSourceEntries(R, side, area, entries) {
  const sort = (R.layout.pivotSort || []).find((s) => s.view === side && s.area === area);
  if (!sort) return entries;
  const fields = R.layout[area].flatMap((p) => p[side]);
  const field = fields.findIndex((f) => fkey(f) === sort.fieldKey);
  const scores = sort.kind === 'value' ? sortScores(R, sort) : new Map();
  const labelOf = (entry) => Pivot.display([entry[1][field]]);
  return Pivot.sort(entries, sort, labelOf, (entry) => scores.get(Compare.canon(labelOf(entry))));
}

function grainKey(layout) {
  return JSON.stringify(['rows', 'cols'].map((area) => layout[area].map((p) =>
    SIDES.map((s) => p[s].map((f) => [f.table.toLowerCase(), f.name.toLowerCase()])))));
}

function grainName(layout) {
  return [...layout.rows.map(pairName), ...layout.cols.map((p) => `by ${pairName(p)}`)].join(' - ') || 'Total';
}

function rememberResult(result) {
  state.exports.set(grainKey(result.layout), structuredClone(result));
  renderExportSession();
}

function renderExportSession() {
  $('#btnExportSession').disabled = !state.exports.size;
  $('#exportSessionInfo').textContent = `${state.exports.size} grain(s) in the legacy session history. Use Export All above for one worksheet per named section. Clear keeps last successful results; changing connections or reloading clears them.`;
}

function sessionSheets() {
  return [...state.exports.values()].map((result, i) => ({ ...comparisonSheet(result), name: `${i + 1} ${grainName(result.layout)}` }));
}

/* ---------- rendering ---------- */

function renderResults() {
  const R = state.result;
  const box = $('#results');
  box.hidden = false;
  const s = R.cmp.summary;
  const chip = (cls, text) => h('span', { class: `chip ${cls}` }, text);
  const truncated = SIDES.filter((x) => R.raw[x].main.truncated);

  box.replaceChildren(
    h('div', { class: 'rhead' },
      h('h3', {}, `${resultTitle(R)}: ${R.conn.A.label} vs ${R.conn.B.label}`),
      h('div', { class: 'chips' },
        chip('', `${s.rows} row(s)`),
        chip('ok', `✓ ${s.ok} match`),
        chip('warn', `⚠ ${s.warn} within ${R.opts.failPct}%`),
        chip('fail', `✗ ${s.fail} mismatch`),
        chip('miss', `${s.onlyA} only in ${label('A')}`),
        chip('miss', `${s.onlyB} only in ${label('B')}`),
        chip('', `max |var| ${s.maxAbsPct.toFixed(2)}%`)),
      h('div', { class: 'result-actions' }, resultSectionButtons(R))),
    ...truncated.map((x) => h('div', { class: 'warnbox' }, `${label(x)} returned more than ${R.opts.maxRows} rows — results were cut off. Add filters or raise “Max rows”.`)),
    h('div', { class: 'rtabs', id: 'rtabs' }),
    h('div', { id: 'rbody' }));
  renderTabs();
}

function renderTabs() {
  const tabs = [['cmp', 'Comparison'], ['A', `${label('A')} pivot`], ['B', `${label('B')} pivot`], ['dax', 'Queries (DAX)']];
  $('#rtabs').replaceChildren(...tabs.map(([id, t]) => h('button', { class: view.tab === id ? 'active' : '', onclick: () => { view.tab = id; renderTabs(); } }, t)));
  const body = $('#rbody');
  body.replaceChildren();
  if (view.tab === 'cmp') body.append(...compareView());
  else if (view.tab === 'dax') body.append(...daxView());
  else body.append(pivotColumnBar(state.result, view.tab), h('div', { class: 'gridwrap' }, sidePivot(state.result, view.tab)));
}

function compareView() {
  const R = state.result;
  const tools = h('div', { class: 'rtools' },
    h('label', {}, h('input', { type: 'checkbox', checked: view.hide, onchange: (e) => { view.hide = e.target.checked; renderTabs(); } }), ' Hide matching rows'),
    h('label', {}, 'Show ', h('select', { onchange: (e) => { view.status = e.target.value; renderTabs(); } },
      [['all', 'all rows'], ['common', 'common in both'], ['issues', 'only differences'], ['fail', 'only mismatches'], ['onlyA', `only in ${label('A')}`], ['onlyB', `only in ${label('B')}`]].map(([v, t]) => h('option', { value: v, selected: view.status === v }, t)))),
    h('input', { type: 'search', placeholder: 'Filter rows…', value: view.q, oninput: (e) => { view.q = e.target.value; clearTimeout(view.t); view.t = setTimeout(() => { renderTabs(); const i = $('#rbody input[type=search]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); } }),
    h('span', { class: 'muted' }, `Variance = (${label('A')} − ${label('B')}) ÷ |${label('B')}|`));
  return [tools, pivotColumnBar(R, 'cmp'), h('div', { class: 'gridwrap' }, compareGrid(R))];
}

function visibleRows(R) {
  const q = view.q.trim().toLowerCase();
  return R.cmp.rows.filter((r) => {
    if (view.hide && (r.status === 'ok' || r.status === 'empty')) return false;
    if (view.status === 'issues' && (r.status === 'ok' || r.status === 'empty')) return false;
    if (view.status === 'fail' && r.status !== 'fail') return false;
    if (view.status === 'common' && (!r.inA || !r.inB)) return false;
    if (view.status === 'onlyA' && r.status !== 'onlyA') return false;
    if (view.status === 'onlyB' && r.status !== 'onlyB') return false;
    return !q || r.display.join(' ').toLowerCase().includes(q);
  });
}

function compareGrid(R) {
  const { layout, cmp } = R;
  const nV = layout.values.length;
  const rowHeads = layout.rows.length ? layout.rows.map(pairName) : ['Total'];
  const vLabels = layout.values.map(pairName);
  const groupLabel = (c) => (c.display.length ? c.display.join(' | ') : 'All');

  const tr1 = h('tr', {}, rowHeads.map((t, i) => h('th', { class: 'rowh', rowSpan: 3 },
    layout.rows[i] ? pivotButton(t, { view: 'cmp', area: 'rows', pairId: layout.rows[i].id, side: 'both', canonical: true }) : t)),
    cmp.cols.map((c) => h('th', { colSpan: nV * 4 }, groupLabel(c))));
  const tr2 = h('tr', {}, cmp.cols.flatMap(() => vLabels.map((v) => h('th', { colSpan: 4 }, v))));
  const area = layout.rows.length ? 'rows' : 'cols';
  const target = layout[area][0];
  const tr3 = h('tr', {}, cmp.cols.flatMap(() => vLabels.flatMap((_, i) => [
    ...SIDES.map((s) => h('th', { class: s }, target ? pivotButton(R.conn[s].label, {
      view: 'cmp', area, pairId: target.id, side: s, canonical: true, defaultMeasureId: layout.values[i].id,
    }) : R.conn[s].label)), h('th', { class: 'D' }, 'Diff'), h('th', { class: 'D' }, 'Var %')])));

  const cellTds = (groups) => groups.flatMap((g) => g.flatMap((c) => {
    const st = c.status === 'empty' ? '' : c.status;
    return [h('td', { class: 'num' }, fmtNum(c.a)), h('td', { class: 'num' }, fmtNum(c.b)), h('td', { class: `num ${st}` }, fmtNum(c.status === 'empty' ? null : c.diff)), h('td', { class: `num ${st}` }, fmtPct(c.pct))];
  }));

  const rows = visibleRows(R);
  const shown = rows.slice(0, view.limit);
  const body = shown.map((r) => h('tr', {}, (r.display.length ? r.display : ['Total']).map((d) => h('td', { class: 'rowh' }, d)), cellTds(r.cells)));
  if (!shown.length) body.push(h('tr', {}, h('td', { colSpan: rowHeads.length + cmp.cols.length * nV * 4 }, 'No rows to show.')));
  const foot = [];
  if (layout.rows.length) {
    foot.push(h('tr', { class: 'total' }, h('td', { colSpan: rowHeads.length }, 'Grand total'), cellTds(cmp.totals)));
  }
  if (rows.length > shown.length) {
    foot.push(h('tr', {}, h('td', { colSpan: rowHeads.length + cmp.cols.length * nV * 4 }, `Showing ${shown.length} of ${rows.length} rows. `, h('button', { class: 'link', onclick: () => { view.limit = Infinity; renderTabs(); } }, 'Show all'), ' (Excel export always contains every row.)')));
  }
  return h('table', { class: 'grid' }, h('thead', {}, tr1, tr2, tr3), h('tbody', {}, body, foot));
}

function sidePivot(R, side) {
  const L = R.layout;
  const raw = R.raw[side];
  const rf = L.rows.flatMap((p) => p[side]);
  const cf = L.cols.flatMap((p) => p[side]);
  const vf = L.values.map((p) => p[side][0]);
  const nR = rf.length, nC = cf.length;
  const sep = '\u0001';
  const rowKeys = new Map();
  const colKeys = new Map();
  const cell = new Map();
  for (const r of raw.main.rows) {
    const rt = r.slice(0, nR);
    const ct = r.slice(nR, nR + nC);
    const rk = rt.join(sep);
    const ck = ct.join(sep);
    if (!rowKeys.has(rk)) rowKeys.set(rk, rt);
    if (!colKeys.has(ck)) colKeys.set(ck, ct);
    cell.set(rk + '\u0002' + ck, r.slice(nR + nC));
  }
  const cols = sortedSourceEntries(R, side, 'cols', [...colKeys.entries()]);
  const lbl = (t) => (t === null || t === '' ? '(blank)' : String(t));
  const thead = [
    h('tr', {}, L.rows.flatMap((p) => p[side].map((f) => h('th', { class: 'rowh', rowSpan: 2 },
      pivotButton(f.name, { view: side, area: 'rows', pairId: p.id, side, fieldKey: fkey(f), canonical: false })))),
    cols.map(([, ct]) => h('th', { colSpan: vf.length }, ct.length ? ct.map(lbl).join(' | ') : 'Values'))),
    h('tr', {}, cols.flatMap(() => vf.map((m, i) => {
      const area = L.rows.length ? 'rows' : 'cols';
      const p = L[area][0], f = p?.[side][0];
      return h('th', { class: side }, f ? pivotButton(m.name, { view: side, area, pairId: p.id, side, fieldKey: fkey(f), canonical: false, defaultMeasureId: L.values[i].id }) : m.name);
    }))),
  ];
  const numCells = (vals) => (vals || []).map((v) => h('td', { class: 'num' }, fmtNum(v === undefined ? null : v)));
  const body = sortedSourceEntries(R, side, 'rows', [...rowKeys.entries()]).slice(0, view.limit).map(([rk, rt]) =>
    h('tr', {}, rt.map((v) => h('td', { class: 'rowh' }, lbl(v))), cols.flatMap(([ck]) => numCells(cell.get(rk + '\u0002' + ck) || vf.map(() => null)))));
  const foot = [];
  if (raw.total && nR) {
    const tot = new Map(raw.total.rows.map((r) => [r.slice(0, nC).join(sep), r.slice(nC)]));
    foot.push(h('tr', { class: 'total' }, h('td', { colSpan: nR }, 'Grand total'), cols.flatMap(([ck]) => numCells(tot.get(ck) || vf.map(() => null)))));
  }
  return h('table', { class: 'grid' }, h('thead', {}, thead), h('tbody', {}, body, foot));
}

function daxView() {
  const R = state.result;
  return SIDES.flatMap((side) => [
    h('h3', { style: 'margin:12px 0 6px' }, `${label(side)} — ${R.conn[side].server}${R.conn[side].catalog ? ` / ${R.conn[side].catalog}` : ''}`),
    ...R.raw[side].main ? [h('div', { class: 'muted' }, `Pivot query · ${R.raw[side].main.rows.length} row(s) · ${R.raw[side].main.ms} ms`), h('pre', { class: 'dax' }, R.raw[side].main.dax)] : [],
    ...(R.layout.rows.length && R.raw[side].total ? [h('div', { class: 'muted' }, `Grand-total query · ${R.raw[side].total.ms} ms`), h('pre', { class: 'dax' }, R.raw[side].total.dax)] : []),
    ...Object.entries(R.raw[side].sorts || {}).flatMap(([name, result]) => [
      h('div', { class: 'muted' }, `Sort scores (${name}) · source measure at the selected field grain`), h('pre', { class: 'dax' }, result.dax),
    ]),
  ]);
}

/* ---------- Excel export ---------- */

const colLetter = (n) => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const statusFill = (st) => ({ ok: 'ok', warn: 'warn', fail: 'fail', onlyA: 'miss', onlyB: 'miss' }[st]);

function exportNotices(R) {
  const notices = [];
  SIDES.forEach((s) => {
    const name = R.conn[s].label;
    if (R.raw[s].main.truncated || R.raw[s].total?.truncated) notices.push(`WARNING: ${name} returned more than ${R.opts.maxRows} rows, so this export is incomplete.`);
    specFor(s, true, R.layout).filters.forEach((f) => {
      if (f.matchNone) notices.push(`WARNING: ${name} ${f.table}[${f.column}] has no members because the filter selections do not overlap.`);
    });
  });
  return notices;
}

const wrapLines = (text, chars) => String(text ?? '').split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / Math.max(1, chars))), 0);

function exportSourceLabels(R, side) {
  const labels = new Map();
  const maps = R.layout.rows.map((p) => Compare.normMap(p.valueMap));
  for (const row of R.raw[side].main.rows) {
    let at = 0;
    const raw = [], keys = [];
    R.layout.rows.forEach((p, i) => {
      const tuple = row.slice(at, at + p[side].length).map(valueLabel);
      at += p[side].length;
      raw.push(...tuple);
      keys.push(Compare.canonicalValue(side, tuple.join(Compare.SEP), maps[i]));
    });
    labels.set(keys.join('\u0001'), raw.length ? raw : ['Total']);
  }
  return labels;
}

function exportSourceFilters(R, side) {
  const rows = [];
  const selection = (name, values, mode) => {
    if (!values.length) { rows.push([name, 'All']); return; }
    let text = mode === 'exclude' ? 'Exclude: ' : '';
    for (const value of values.map(valueLabel)) {
      if (text.length + value.length + 2 > 30000) { rows.push([name, text]); text = mode === 'exclude' ? 'Exclude (continued): ' : ''; }
      text += `${text && !text.endsWith(': ') ? ', ' : ''}${value}`;
    }
    rows.push([name, text]);
  };
  R.layout.filters.forEach((p) => { if (p[side].length) selection(p[side][0].name, p.filter[side].values, p.filter[side].mode); });
  for (const area of ['rows', 'cols']) R.layout[area].forEach((p) => p[side].forEach((f) => {
    const selected = p.selections?.[side]?.[fkey(f)];
    if (selected?.values.length) selection(`${f.name} (${area})`, selected.values, selected.mode);
  }));
  resolvedPivotFilters(R.layout, side).forEach((r) =>
    rows.push([r.fields.map((f) => f.column).join(' + '), Pivot.describe(r)]));
  if (!rows.length) rows.push(['Filters', 'All']);
  return rows;
}

function comparisonSheet(R) {
  const { layout, cmp } = R;
  const heads = Object.fromEntries(SIDES.map((s) => [s,
    layout.rows.length ? layout.rows.flatMap((p) => p[s].map((f) => f.name)) : ['Total']]));
  const groups = cmp.cols.length ? cmp.cols : [{ key: '', display: [] }];
  const nV = layout.values.length, nM = groups.length * nV;
  const aWidth = heads.A.length + nM;
  const diffStart = aWidth + 1, bStart = diffStart + nM + 1;
  const last = bStart + heads.B.length + nM - 1;
  const cells = [], merges = [], rowHeights = [];
  const widths = Array(last + 1).fill(3);
  SIDES.forEach((s) => {
    const start = s === 'A' ? 0 : bStart;
    heads[s].forEach((name, i) => { widths[start + i] = Math.min(44, Math.max(28, name.length + 2)); });
    for (let i = 0; i < nM; i++) widths[start + heads[s].length + i] = s === 'A' ? 22 : 24;
  });
  for (let i = 0; i < nM; i++) widths[diffStart + i] = 13;
  const fillBlock = (row, start, width, fill) => {
    for (let i = 0; i < width; i++) row[start + i] = { v: '', fill };
  };
  const top = [];
  fillBlock(top, 0, aWidth, 'modelA');
  fillBlock(top, bStart, heads.B.length + nM, 'modelB');
  top[0].v = R.conn.A.label; top[bStart].v = R.conn.B.label;
  top[0].b = top[bStart].b = true;
  merges.push([0, 0, 0, aWidth - 1], [0, bStart, 0, last]);
  cells.push(top, []);
  rowHeights[0] = 26;
  const filters = Object.fromEntries(SIDES.map((s) => [s, exportSourceFilters(R, s)]));
  const count = Math.max(filters.A.length, filters.B.length);
  for (let i = 0; i < count; i++) {
    const row = [];
    let lines = 1;
    SIDES.forEach((s) => {
      if (!filters[s][i]) return;
      const start = s === 'A' ? 0 : bStart, width = heads[s].length + nM;
      fillBlock(row, start, width, 'filter');
      row[start] = { v: filters[s][i][0], fill: 'filter', wrap: true, b: true };
      row[start + 1] = { v: filters[s][i][1], fill: 'filter', wrap: true };
      if (width > 2) merges.push([cells.length, start + 1, cells.length, start + width - 1]);
      const valueChars = widths.slice(start + 1, start + width).reduce((x, y) => x + y, 0);
      lines = Math.max(lines, wrapLines(filters[s][i][0], widths[start]), wrapLines(filters[s][i][1], valueChars));
    });
    rowHeights[cells.length] = Math.min(409, Math.max(24, lines * 15 + 6));
    cells.push(row);
  }
  cells.push([]);
  if (layout.cols.length) {
    const row = [];
    groups.forEach((g, gi) => {
      for (const start of [heads.A.length + gi * nV, diffStart + gi * nV, bStart + heads.B.length + gi * nV]) {
        fillBlock(row, start, nV, 'pivotHead');
        row[start].v = g.display.join(Compare.SEP) || '(no members)';
        if (nV > 1) merges.push([cells.length, start, cells.length, start + nV - 1]);
      }
    });
    rowHeights[cells.length] = 24;
    cells.push(row);
  }
  const header = [];
  SIDES.forEach((s) => {
    const start = s === 'A' ? 0 : bStart;
    heads[s].forEach((name, i) => { header[start + i] = { v: name, b: true, fill: 'pivotHead', wrap: true }; });
    groups.forEach((g, gi) => layout.values.forEach((p, vi) => {
      header[start + heads[s].length + gi * nV + vi] = { v: p[s][0].name, b: true, fill: 'pivotHead', wrap: true };
    }));
  });
  groups.forEach((g, gi) => layout.values.forEach((p, vi) => {
    header[diffStart + gi * nV + vi] = { v: nV > 1 ? `Diff %: ${pairName(p)}` : 'Diff %', fill: 'diffHead', b: true, wrap: true };
  }));
  rowHeights[cells.length] = 32;
  cells.push(header);
  const D0 = cells.length;
  const labels = Object.fromEntries(SIDES.map((s) => [s, exportSourceLabels(R, s)]));
  const previous = { A: [], B: [] };
  const dataRow = (entry, totals = false) => {
    const row = [], rn = cells.length + 1;
    SIDES.forEach((s) => {
      const start = s === 'A' ? 0 : bStart;
      const raw = totals ? ['Grand total'] : (labels[s].get(entry.key) || []);
      heads[s].forEach((name, i) => {
        const repeated = !totals && i < heads[s].length - 1 && raw.slice(0, i + 1).length === i + 1 &&
          raw.slice(0, i + 1).every((v, k) => Compare.norm(v) === Compare.norm(previous[s][k]));
        row[start + i] = { v: repeated ? '' : raw[i] || '', b: totals || (!repeated && i < heads[s].length - 1),
          border: true, ...(totals ? { fill: 'pivotHead' } : {}) };
      });
      previous[s] = raw;
    });
    groups.forEach((g, gi) => layout.values.forEach((p, vi) => {
      const c = (totals ? cmp.totals : entry.cells)[gi]?.[vi] || { a: null, b: null, pct: null, status: 'empty' };
      const offset = gi * nV + vi, ai = heads.A.length + offset, bi = bStart + heads.B.length + offset;
      const abs = Math.abs(c.a || 0);
      row[ai] = { v: c.a, f: abs >= 1e9 ? 'dollarB' : abs >= 1e6 ? 'dollarM' : abs >= 1e3 ? 'dollarK' : 'dollar',
        b: totals, border: true, ...(totals ? { fill: 'pivotHead' } : {}) };
      row[bi] = { v: c.b, f: 'dollar', b: totals, border: true, ...(totals ? { fill: 'pivotHead' } : {}) };
      const A = `${colLetter(ai)}${rn}`, B = `${colLetter(bi)}${rn}`;
      row[diffStart + offset] = { formula: `IF(N(${B})=0,"",(N(${A})-N(${B}))/ABS(N(${B})))`,
        v: c.pct === null ? '' : c.pct / 100, f: 'pct', b: totals, border: true, align: 'center',
        ...(statusFill(c.status) ? { fill: statusFill(c.status) } : totals ? { fill: 'pivotHead' } : {}) };
    }));
    rowHeights[cells.length] = 20;
    cells.push(row);
  };
  cmp.rows.forEach((r) => dataRow(r));
  if (layout.rows.length) dataRow(null, true);
  const notices = exportNotices(R);
  if (notices.length) {
    cells.push([]);
    notices.forEach((text) => {
      rowHeights[cells.length] = 20;
      cells.push([{ v: text, b: true, color: '9C5700', border: false }]);
    });
  }
  return {
    name: 'Comparison', cells, merges, widths, rowHeights, hideGrid: true,
    autofilter: cmp.rows.length ? `A${D0}:${colLetter(last)}${D0 + cmp.rows.length}` : undefined,
  };
}

async function exportExcel() {
  if (!state.exports.size) return toast('Run a comparison to add a grain to this session.', true);
  const R = state.exports.values().next().value;
  try { await downloadExcel(sessionSheets(), R, 'Session'); }
  catch (e) { toast(`Export failed: ${e.message}`, true); }
}

async function downloadExcel(sheets, R, suffix) {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1-');
  const filename = `Validation_${suffix}_${R.conn.A.label}_vs_${R.conn.B.label}_${stamp}`.replace(/[^\w.-]/g, '_');
    const res = await fetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sheets, filename }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const blob = await res.blob();
    const a = h('a', { href: URL.createObjectURL(blob), download: `${filename}.xlsx` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast('Excel file downloaded.');
}
