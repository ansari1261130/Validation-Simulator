'use strict';
/*
  Fiscal Month control of the Validation sections card. One value is typed once and applied to both models;
  "Generate all sections" applies it everywhere, a section's own Generate applies it to that section only.
  Each model can also be set separately when its labels differ.
*/

const monthState = { sig: '', groups: [], draft: new Map(), members: new Map(), seq: 0 };
const isMonthField = (f) => !!f && /month/i.test(f.name);
const splitValues = (text) => String(text || '').split(';').map((v) => v.trim()).filter(Boolean);

// B labels in model A's spelling (value-map keys are model B labels, values are model A labels), lower-cased.
// An explicit value map wins; otherwise calendar months ("Apr-2026" / "April 2026") compare by month.
function asModelA(valueMap, side, value) {
  const v = String(value).trim().toLowerCase();
  const hit = side === 'B' ? Object.entries(valueMap || {}).find(([b]) => b.trim().toLowerCase() === v) : null;
  const text = hit ? String(hit[1]) : String(value);
  return Compare.monthKey(text) ?? text.trim().toLowerCase();
}

// The Fiscal Month a pivot currently filters on, for headings: "Sep-2026" or "Model A Sep-2026 · Model B Aug-2026".
function sectionMonthText(layout) {
  const parts = [];
  for (const p of layout.filters || []) {
    if (!SIDES.some((side) => isMonthField(p[side][0]))) continue;
    const text = {};
    const canonical = {};
    for (const side of SIDES) {
      if (!isMonthField(p[side][0])) continue;
      text[side] = p.filter[side].values.map(valueLabel).join('; ') || 'all months';
      canonical[side] = p.filter[side].values.map((v) => asModelA(p.valueMap, side, v)).sort().join(';');
    }
    const both = text.A !== undefined && text.B !== undefined;
    parts.push(both && canonical.A !== canonical.B ? `${label('A')} ${text.A} · ${label('B')} ${text.B}` : text.A ?? text.B);
  }
  return [...new Set(parts)].join(' · ');
}

// Month-like filter pairs across all sections, grouped by the model fields they use.
function monthGroups() {
  const groups = new Map();
  for (const section of state.sections) {
    for (const p of section.layout.filters) {
      if (!SIDES.some((side) => isMonthField(p[side][0]))) continue;
      const key = SIDES.map((side) => (isMonthField(p[side][0]) ? `${p[side][0].table}|${p[side][0].name}`.toLowerCase() : '-')).join('~');
      if (!groups.has(key)) groups.set(key, { key, sides: {}, valueMap: {}, sections: [] });
      const group = groups.get(key);
      for (const side of SIDES) {
        const f = p[side][0];
        if (!isMonthField(f)) continue;
        group.sides[side] ||= { table: f.table, column: f.name, current: [] };
        p.filter[side].values.forEach((v) => {
          if (!group.sides[side].current.some((x) => String(x) === String(v))) group.sides[side].current.push(v);
        });
      }
      Object.assign(group.valueMap, p.valueMap || {});
      if (!group.sections.includes(section.name)) group.sections.push(section.name);
    }
  }
  return [...groups.values()];
}

// Labels that mean the same month in the other model, using the pair's value map.
function sideCandidates(group, side, value) {
  const wanted = String(value).trim().toLowerCase();
  const out = [String(value).trim()];
  for (const [b, a] of Object.entries(group.valueMap || {})) {
    if (side === 'B' && String(a).trim().toLowerCase() === wanted) out.push(b);
    if (side === 'A' && String(b).trim().toLowerCase() === wanted) out.push(a);
  }
  return out;
}

// Turns what was typed into per-model updates. input: { separate, both, A, B }; members: { A: [...]|null, B: [...]|null }.
function planMonthUpdates(group, input, members = {}) {
  const updates = [];
  for (const side of SIDES) {
    const target = group.sides[side];
    if (!target) continue;
    const fail = (message) => { throw Object.assign(new Error(message), { side, group: group.key }); };
    const typed = splitValues(input.separate ? input[side] : input.both);
    if (!typed.length) fail(`Enter a Fiscal Month${input.separate ? ` for ${label(side)}` : ''}.`);
    const known = members[side] ? new Map(members[side].map((m) => [String(m).toLowerCase(), m])) : null;
    const values = typed.map((value) => {
      const candidates = sideCandidates(group, side, value);
      if (!known) return candidates[candidates.length - 1];
      let hit = candidates.find((c) => known.has(c.toLowerCase()));
      if (hit) return String(known.get(hit.toLowerCase()));
      const tag = Compare.monthKey(value);
      const month = tag ? members[side].find((m) => Compare.monthKey(String(m)) === tag) : undefined;
      if (month === undefined) fail(`${label(side)} has no “${value}” in ${target.column}. Set each model separately and pick its own value.`);
      return String(month);
    });
    updates.push({ side, table: target.table, column: target.column, values });
  }
  return updates;
}

// Updates for every month box the user touched; throws a labelled error when a value does not exist in a model.
function collectMonthUpdates() {
  const updates = [];
  for (const group of monthState.groups) {
    const draft = monthState.draft.get(group.key);
    if (draft?.touched) updates.push(...planMonthUpdates(group, draft, monthState.members.get(group.key) || {}));
  }
  return updates;
}

function monthSignature(groups) {
  return JSON.stringify([state.sections.length, groups.map((g) => [g.key, SIDES.map((s) => g.sides[s]?.current)])]);
}

function buildMonthRow(group) {
  const sides = SIDES.filter((s) => group.sides[s]);
  const currentText = (side) => group.sides[side]?.current.map(valueLabel).join('; ') || '';
  const canonical = (side) => (group.sides[side]?.current || []).map((v) => asModelA(group.valueMap, side, v)).sort().join(';');
  const mismatch = sides.length > 1 && new Set(sides.map(canonical)).size > 1;
  const nowText = mismatch ? sides.map((side) => `${label(side)} ${currentText(side) || 'all months'}`).join(' · ') : currentText(sides[0]) || 'all months';
  const draft = { separate: false, both: currentText(sides[0]), A: currentText('A'), B: currentText('B'), touched: false };
  monthState.draft.set(group.key, draft);
  const listId = `month-list-${++monthState.seq}`;
  const datalist = h('datalist', { id: listId });
  const next = h('span', { class: 'month-chip next' });
  next.hidden = true;
  const refreshNext = () => {
    const text = draft.separate ? sides.map((side) => `${label(side)} ${draft[side]}`).join(' · ') : draft.both;
    next.textContent = `Update to: ${text}`;
    next.hidden = !draft.touched || !String(draft.separate ? draft.A + draft.B : draft.both).trim();
  };
  const input = (value, aria, assign) => h('input', { class: 'month-input', value, list: listId, spellcheck: false, placeholder: 'e.g. Sep-2026',
    'aria-label': aria, oninput: (e) => { assign(e.target.value); draft.touched = true; refreshNext(); } });
  const single = h('div', { class: 'month-single' }, input(draft.both, 'Fiscal Month for both models', (v) => { draft.both = v; }));
  const separate = h('div', { class: 'month-sep' }, ...sides.map((side) => h('label', { class: 'month-side' }, h('span', {}, label(side)),
    input(draft[side], `Fiscal Month for ${label(side)}`, (v) => { draft[side] = v; }))));
  const toggle = h('button', { class: 'link', onclick: () => draft.setSeparate(!draft.separate) }, 'Set each model separately');
  separate.hidden = true;
  draft.setSeparate = (on) => {
    draft.separate = on;
    draft.touched = true;
    separate.hidden = !on;
    single.hidden = on;
    toggle.textContent = on ? 'Use one value for both models' : 'Set each model separately';
    refreshNext();
  };

  const members = {};
  monthState.members.set(group.key, members);
  const options = () => {
    const seen = new Set();
    const values = sides.flatMap((side) => members[side] || []).filter((v) => !seen.has(String(v).toLowerCase()) && seen.add(String(v).toLowerCase()));
    datalist.replaceChildren(...values.slice(0, 300).map((v) => h('option', { value: String(v) })));
  };
  sides.forEach((side) => {
    Promise.resolve().then(() => api('/api/values', { conn: connOf(side), table: group.sides[side].table, column: group.sides[side].column, search: '', limit: 500 }))
      .then((r) => { members[side] = r.truncated ? null : r.values; options(); })
      .catch(() => { members[side] = null; });
  });
  return h('div', { class: 'month-row' },
    h('div', { class: 'month-label' }, 'Fiscal Month',
      h('span', { class: 'month-chip', title: 'Fiscal Month currently saved in these sections' }, `Current: ${nowText}`), next),
    h('div', { class: 'muted' }, `One value applies to both models; separate several with “;”. Used in: ${group.sections.join(', ')}.`),
    single, separate, datalist, h('div', { class: 'month-links' }, toggle));
}

function renderMonthBar() {
  const box = $('#monthFields');
  if (!box) return;
  const bar = box.closest?.('.month-bar');
  if (bar) bar.hidden = !state.sections.length;
  renderScope();
  const groups = monthGroups();
  const sig = monthSignature(groups);
  if (sig === monthState.sig) return;
  Object.assign(monthState, { sig, groups, draft: new Map(), members: new Map() });
  box.replaceChildren(...(groups.length ? groups.map(buildMonthRow)
    : [h('p', { class: 'muted' }, 'No month filter was found in these sections, so each pivot is regenerated with its saved filters.')]));
}

/* ---------- grouping sections by Fiscal Month ---------- */

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Chronological sort key for labels such as "Aug-2026", "FY27 Aug" or "August, 2026"; null when it cannot be read.
function monthOrder(text) {
  const name = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.exec(text || '');
  const year = /(?:^|\D)(\d{4})(?!\d)/.exec(text || '') || /fy\s*(\d{2})(?!\d)/i.exec(text || '') || /(?:^|\D)(\d{2})(?!\d)/.exec(text || '');
  if (!name || !year) return null;
  return (year[1].length === 2 ? 2000 + Number(year[1]) : Number(year[1])) * 12 + MONTH_NAMES.indexOf(name[1].toLowerCase());
}

// Sections grouped by the Fiscal Month they use, oldest month first when the labels can be read.
function sectionMonthGroups() {
  const groups = new Map();
  for (const section of state.sections) {
    const month = sectionMonthText(section.layout);
    if (!groups.has(month)) groups.set(month, { month, sections: [] });
    groups.get(month).sections.push(section);
  }
  const list = [...groups.values()];
  if (list.every((g) => monthOrder(g.month) !== null)) list.sort((a, b) => monthOrder(a.month) - monthOrder(b.month));
  return list;
}

function scopeIds() {
  const value = monthState.scope || 'all';
  if (value === 'all') return null;
  if (value.startsWith('month:')) return state.sections.filter((s) => sectionMonthText(s.layout) === value.slice(6)).map((s) => s.id);
  return state.sections.filter((s) => `section:${s.id}` === value).map((s) => s.id);
}

function updateGenerateLabel() {
  const button = $('#btnGenerateAll');
  if (!button) return;
  const ids = scopeIds();
  const keep = !!$('#monthKeep')?.checked;
  button.textContent = keep ? 'Add new sections for this month' : !ids ? 'Generate all sections' : `Generate ${ids.length} section${ids.length === 1 ? '' : 's'}`;
  button.disabled = state.running || !state.sections.length;
}

function renderScope() {
  const select = $('#monthScope');
  if (!select) return;
  const groups = sectionMonthGroups();
  const options = [['all', `All sections (${state.sections.length})`]];
  if (groups.length > 1) groups.forEach((g) => options.push([`month:${g.month}`, `${g.month || 'No month filter'} (${g.sections.length})`]));
  if (state.sections.length > 1) state.sections.forEach((s) => options.push([`section:${s.id}`, `Only “${s.name}”`]));
  if (!options.some(([value]) => value === monthState.scope)) monthState.scope = 'all';
  select.replaceChildren(...options.map(([value, text]) => h('option', { value, selected: value === monthState.scope }, text)));
  updateGenerateLabel();
}

function onScopeChange(value) {
  monthState.scope = value;
  updateGenerateLabel();
}

// Adds a new section for every selected one with the typed Fiscal Month applied, leaving the originals (and their month) untouched.
function createMonthCopies(ids, updates) {
  const created = [];
  for (const source of state.sections.filter((s) => ids.includes(s.id))) {
    const layout = structuredClone(source.layout);
    applyMonthUpdates(updates, [layout]);
    const month = sectionMonthText(layout);
    const base = month ? `${source.name.replace(/\s·\s[^·]*$/, '')} · ${month}` : `${source.name} (copy)`;
    let name = base;
    for (let n = 2; state.sections.some((s) => s.name.toLowerCase() === name.toLowerCase()); n++) name = `${base} (${n})`;
    const section = { id: `section-${Date.now().toString(36)}-${++sectionSeq}`, name, layout, opts: structuredClone(source.opts), result: null };
    state.sections.push(section);
    created.push(section.id);
  }
  persist();
  renderSections();
  return created;
}

// Runs the selected sections with live progress under the Fiscal Month box.
async function runWithProgress(ids, updates, summaryText) {
  const error = $('#monthError'), summary = $('#genSummary'), progress = $('#genProgress');
  const targets = state.sections.filter((s) => !ids || ids.includes(s.id));
  const rows = new Map(targets.map((s) => [s.id, h('div', { class: 'gen-row' }, h('span', {}, s.name), h('span', { class: 'muted' }, 'Waiting'))]));
  progress.replaceChildren(...rows.values());
  try {
    const done = await generateSections({ ids, updates, onProgress: (section, status, detail) => {
      const cell = rows.get(section.id)?.lastChild;
      if (!cell) return;
      cell.textContent = status === 'running' ? 'Generating…' : status === 'done' ? `✓ ${detail}` : `✗ ${detail}`;
      cell.className = status === 'failed' ? 'gen-failed' : 'muted';
    } });
    summary.textContent = done.aborted ? 'Stopped because the connections changed. Generate again to finish.' : summaryText(done);
    return done;
  } catch (e) {
    error.textContent = e.message;
    return null;
  }
}

function monthUpdatesOrShowError() {
  const error = $('#monthError');
  error.textContent = '';
  $('#genSummary').textContent = '';
  try { return collectMonthUpdates(); }
  catch (e) {
    error.textContent = e.message;
    if (e.group && e.side) monthState.draft.get(e.group)?.setSeparate?.(true);
    return null;
  }
}

async function generateFromMonthBar() {
  if (!sectionReady() || !state.sections.length) return;
  const updates = monthUpdatesOrShowError();
  if (!updates) return;
  const ids = scopeIds();
  if ($('#monthKeep')?.checked) {
    if (!updates.length) { $('#monthError').textContent = 'Type the new Fiscal Month first, then add it as new sections.'; return; }
    const created = createMonthCopies(ids || state.sections.map((s) => s.id), updates);
    const month = sectionMonthText(state.sections.find((s) => s.id === created[0])?.layout || emptyLayout());
    await runWithProgress(created, [], (done) => `Added ${created.length} new section(s)${month ? ` for ${month}` : ''}; generated ${done.ok}. The earlier sections were not changed.`);
    return;
  }
  await runWithProgress(ids, updates, (done) =>
    `Generated ${done.ok} of ${ids ? ids.length : state.sections.length} section(s).${done.ok ? ' Export is ready.' : ''}${done.failed.length ? ' Open a failed section, fix it and Update.' : ''}`);
}

// Regenerates a set of sections exactly as saved (no month change).
async function generateIds(ids) {
  if (!sectionReady() || !ids.length) return;
  $('#monthError').textContent = '';
  $('#genSummary').textContent = '';
  await runWithProgress(ids, [], (done) =>
    done.ok ? `Generated ${done.ok} of ${ids.length} section(s).${done.failed.length ? ' Open a failed section, fix it and Update.' : ''}` : 'Nothing could be generated.');
}

const generateOneSection = (id) => generateIds([id]);

// Exports only the given sections (those with a result) into one workbook.
async function exportSectionSet(ids, suffix) {
  try {
    const sections = state.sections.filter((s) => ids.includes(s.id) && s.result);
    if (!sections.length) throw new Error('None of these sections has a result yet. Generate them first.');
    await downloadExcel(sections.map((s) => ({ ...comparisonSheet(s.result), name: s.name })), sections[0].result, suffix);
  } catch (e) { toast(`Export failed: ${e.message}`, true); }
}

function focusMonthBar() {
  goToSections();
  document.querySelector('#monthFields input')?.focus();
}
