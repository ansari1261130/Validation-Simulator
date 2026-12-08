'use strict';
/*
  Validation sections are saved, independent snapshots (pivot name, grain, filters, options, result).
  The builder is a separate working pivot; "Add to validation sections" always creates a new section.
*/

function sectionReady() {
  if (!state.running) return true;
  toast('Wait for the running validation before changing sections.', true);
  return false;
}

function linkedSection() {
  return state.sections.find((s) => s.id === state.sourceId) || null;
}

function validSectionName(name, exceptId) {
  if (typeof name !== 'string' || !name.trim()) throw new Error('Enter a pivot name.');
  const trimmed = name.trim();
  if (state.sections.some((s) => s.id !== exceptId && s.name.toLowerCase() === trimmed.toLowerCase()))
    throw new Error('A validation section with that name already exists. Choose another pivot name.');
  return trimmed;
}

function defaultSectionName(layout) {
  const base = grainName(layout);
  let name = base;
  for (let n = 2; state.sections.some((s) => s.name.toLowerCase() === name.toLowerCase()); n++) name = `${base} (${n})`;
  return name;
}

function resultTitle(result) {
  const name = linkedSection()?.name || grainName(result.layout);
  const month = sectionMonthText(result.layout);
  return month ? `${name} (Fiscal Month ${month})` : name;
}

function resultAdded(section, result) {
  return !!section?.result && !!result && +new Date(section.result.at) === +new Date(result.at);
}

function openSection(id) {
  if (!sectionReady()) return false;
  const section = state.sections.find((s) => s.id === id);
  if (!section) { toast('Validation section not found.', true); return false; }
  discardResult();
  state.sourceId = section.id;
  state.layout = structuredClone(section.layout);
  state.opts = structuredClone(section.opts);
  state.result = section.result ? structuredClone(section.result) : null;
  fieldSearch = filterSearch = '';
  clearTimeout(view.t);
  Object.assign(view, { tab: 'cmp', hide: false, status: 'all', q: '', limit: 1000 });
  renderAll();
  if (state.result) renderResults();
  persist();
  return true;
}

function newSectionFromResult(title) {
  return { id: `section-${Date.now().toString(36)}-${++sectionSeq}`, name: title,
    layout: structuredClone(state.result.layout), opts: structuredClone(state.result.opts), result: structuredClone(state.result) };
}

function saveResultAsSection(name) {
  if (state.running) return toast('Wait for the running validation to finish.', true), false;
  if (!state.result) return toast('Generate a comparison before adding it to the validation sections.', true), false;
  try {
    const section = newSectionFromResult(validSectionName(name));
    state.sections.push(section);
    state.sourceId = section.id;
    persist();
    renderResults();
    toast(`Added “${section.name}” as a new validation section. Previous sections are unchanged.`);
    goToSections();
    return true;
  } catch (e) { toast(e.message, true); return false; }
}

function updateLinkedSection() {
  if (state.running) return toast('Wait for the running validation to finish.', true), false;
  const section = linkedSection();
  if (!section || !state.result) return toast('Open a validation section and generate it before updating.', true), false;
  if (grainKey(section.layout) !== grainKey(state.result.layout))
    return toast(`This pivot has a different grain from “${section.name}”. Use Add to validation sections to create a new section.`, true), false;
  Object.assign(section, { layout: structuredClone(state.result.layout), opts: structuredClone(state.result.opts), result: structuredClone(state.result) });
  persist();
  renderResults();
  toast(`Updated “${section.name}”. Other sections are unchanged.`);
  goToSections();
  return true;
}

function addResultToSection() {
  if (!sectionReady()) return false;
  if (!state.result) return toast('Generate a comparison before adding it to the validation sections.', true), false;
  const input = h('input', { value: defaultSectionName(state.result.layout), placeholder: 'Sub Segment, Geo, …', 'aria-label': 'Pivot name' });
  const error = h('div', { class: 'mapping-error', role: 'alert' });
  let dialog;
  const save = () => {
    try { validSectionName(input.value); } catch (e) { error.textContent = e.message; return; }
    if (saveResultAsSection(input.value)) dialog.close();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  dialog = openDialog('Add to validation sections', [
    h('p', { class: 'muted' }, 'Name this pivot so it is easy to find. A new section is created; existing sections are kept.'),
    input, error,
  ], [
    h('button', { onclick: () => dialog.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: save }, 'Add section'),
  ]);
  input.focus();
  input.select();
  return true;
}

function goToSections() {
  document.querySelector('[aria-label="Validation sections"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resultSectionButtons(result) {
  const linked = linkedSection();
  if (resultAdded(linked, result)) return [h('button', { onclick: goToSections }, `Added “${linked.name}” ✓ · Go to validation sections`)];
  const buttons = [h('button', { class: 'primary', onclick: addResultToSection }, 'Add to validation sections')];
  if (linked && grainKey(linked.layout) === grainKey(result.layout))
    buttons.push(h('button', { title: 'Replace the saved result and settings of this section', onclick: updateLinkedSection }, `Update “${linked.name}”`));
  return buttons;
}

function renameSection(id, name) {
  if (!sectionReady()) return false;
  try {
    const section = state.sections.find((s) => s.id === id);
    if (!section) throw new Error('Validation section not found.');
    section.name = validSectionName(name, id);
    persist();
    if (state.result) renderResults();
    return true;
  } catch (e) { toast(e.message, true); return false; }
}

function removeSection(id) {
  if (!sectionReady()) return false;
  if (!state.sections.some((s) => s.id === id)) { toast('Validation section not found.', true); return false; }
  state.sections = state.sections.filter((s) => s.id !== id);
  if (state.sourceId === id) state.sourceId = null;
  persist();
  if (state.result) renderResults();
  return true;
}

function renameDialog(section) {
  if (!sectionReady()) return;
  const input = h('input', { value: section.name, placeholder: 'Sub Segment, Geo, …', 'aria-label': 'Pivot name' });
  const error = h('div', { class: 'mapping-error', role: 'alert' });
  let dialog;
  const save = () => { try { validSectionName(input.value, section.id); } catch (e) { error.textContent = e.message; return; } if (renameSection(section.id, input.value)) dialog.close(); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  dialog = openDialog('Rename pivot', [input, error], [
    h('button', { onclick: () => dialog.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: save }, 'Save'),
  ]);
  input.focus();
}

function renderSections() {
  const container = $('#validationSections');
  if (!container) return;
  const card = container.closest?.('section');
  if (card) card.hidden = !state.sections.length;
  const ready = state.sections.filter((s) => s.result).length;
  const exportAll = $('#btnExportAll');
  exportAll.disabled = !ready;
  exportAll.textContent = ready ? `Export All (${ready})` : 'Export All';
  container.replaceChildren(...sectionMonthGroups().flatMap((group, _, groups) => [
    groups.length > 1 ? sectionGroupHead(group) : null,
    ...group.sections.map(sectionRow),
  ]).filter((node) => node !== null));
  renderMonthBar();
}

function sectionGroupHead(group) {
  const ids = group.sections.map((s) => s.id);
  const ready = group.sections.filter((s) => s.result).length;
  return h('div', { class: 'section-group-head' },
    h('div', { class: 'section-group-title' },
      h('span', { class: 'month-chip big' }, group.month ? `Fiscal Month: ${group.month}` : 'No month filter'),
      h('span', { class: 'muted' }, `${group.sections.length} section${group.sections.length === 1 ? '' : 's'}`)),
    h('div', { class: 'section-tools' },
      h('button', { class: 'soft', disabled: state.running, title: 'Regenerate every section of this month as saved', onclick: () => generateIds(ids) }, 'Generate this month'),
      h('button', { disabled: !ready, title: 'Export only this month to one workbook, one worksheet per section',
        onclick: () => exportSectionSet(ids, `Month_${group.month || 'none'}`) }, ready ? `Export this month (${ready})` : 'Export this month')));
}

function sectionRow(s) {
  const month = sectionMonthText(s.layout);
  return h('div', { class: `validation-section${s.id === state.sourceId ? ' active' : ''}` },
    h('div', { class: 'section-main' },
      h('button', { class: 'section-open', title: 'Open this pivot in the builder', 'aria-label': `Open ${s.name}`,
        'aria-current': s.id === state.sourceId ? 'page' : null, disabled: state.running, onclick: () => openSection(s.id) }, s.name),
      h('div', { class: 'section-meta' },
        h('span', { class: 'section-grain muted', title: 'Pivot grain' }, grainName(s.layout)),
        month ? h('span', { class: 'month-chip', title: 'Fiscal Month used by this section' }, `Fiscal Month: ${month}`) : null)),
    h('span', { class: `chip ${s.result ? 'ok' : ''}` }, s.result ? `✓ ${s.result.cmp.summary.rows} rows` : 'No result yet'),
    h('div', { class: 'section-tools' },
      h('button', { class: 'soft', disabled: state.running, 'aria-label': `${s.result ? 'Regenerate' : 'Generate'} ${s.name}`,
        title: 'Regenerate only this section as saved', onclick: () => generateOneSection(s.id) }, s.result ? 'Regenerate' : 'Generate'),
      h('button', { disabled: state.running, 'aria-label': `Rename ${s.name}`, onclick: () => renameDialog(s) }, 'Rename'),
      h('button', { disabled: !s.result, 'aria-label': `Export ${s.name}`, title: 'Export only this section to Excel', onclick: () => exportSection(s.id) }, 'Export'),
      h('button', { class: 'danger', disabled: state.running, 'aria-label': `Remove ${s.name}`, onclick: () => {
        if (confirm(`Remove validation section "${s.name}", its settings and its result?`)) removeSection(s.id);
      } }, 'Remove')));
}

function sectionSheets(id) {
  const selected = id ? state.sections.filter((s) => s.id === id) : state.sections;
  if (id && !selected.length) throw new Error('Validation section not found.');
  return selected.filter((s) => s.result).map((s) => ({ ...comparisonSheet(s.result), name: s.name }));
}

async function exportSection(id) {
  try {
    const section = state.sections.find((s) => s.id === id);
    if (!section?.result) throw new Error('This section has no result yet. Generate it first.');
    await downloadExcel(sectionSheets(id), section.result, section.name);
  } catch (e) { toast(`Export failed: ${e.message}`, true); }
}

async function exportAllSections() {
  try {
    const sheets = sectionSheets();
    if (!sheets.length) throw new Error('No section has a result yet. Generate the sections first.');
    const skipped = state.sections.filter((s) => !s.result).map((s) => s.name);
    if (skipped.length) toast(`Exporting sections with results only. No result yet for: ${skipped.join(', ')}.`);
    await downloadExcel(sheets, state.sections.find((s) => s.result).result, 'All_sections');
  } catch (e) { toast(`Export failed: ${e.message}`, true); }
}

/* ---------- regenerate every section (after a JSON import or a new month) ---------- */

const matchesField = (f, u) => !!f && f.table.toLowerCase() === u.table.toLowerCase() && f.name.toLowerCase() === u.column.toLowerCase();
const typedValues = (values, type) => (type === 'number' ? values.map(Number) : values);

// updates: [{ side, table, column, values }] applied to the given layouts (default: the working pivot and every section).
function applyMonthUpdates(updates, layouts = [state.layout, ...state.sections.map((s) => s.layout)]) {
  for (const layout of layouts) {
    for (const u of updates) {
      layout.filters.forEach((p) => {
        if (!matchesField(p[u.side][0], u)) return;
        const type = p.filter[u.side].type || 'string';
        p.filter[u.side] = { values: typedValues(u.values, type), type };
      });
      for (const area of ['rows', 'cols']) layout[area].forEach((p) => p[u.side].forEach((f) => {
        const selected = p.selections?.[u.side]?.[fkey(f)];
        if (matchesField(f, u) && selected?.values.length) {
          p.selections[u.side][fkey(f)] = { values: typedValues(u.values, selected.type), type: selected.type || 'string' };
        }
      }));
    }
  }
}

// Regenerates sections from their saved settings (optionally after month updates) and stores each result in place.
// ids limits the run to specific sections; without ids every section and the working pivot take the month update.
async function generateSections({ ids = null, updates = [], onProgress = () => {} } = {}) {
  if (state.running) throw new Error('A query is already running. Wait for it to finish.');
  const targets = state.sections.filter((s) => !ids || ids.includes(s.id));
  if (!targets.length) throw new Error('There are no validation sections to generate.');
  if (updates.length) applyMonthUpdates(updates, ids ? targets.map((s) => s.layout) : undefined);
  const version = state.runVersion;
  const summary = { ok: 0, failed: [], aborted: false };
  state.running = true;
  renderSections();
  try {
    for (const section of targets) {
      if (version !== state.runVersion) { summary.aborted = true; break; }
      onProgress(section, 'running');
      const errors = preflight(section.layout);
      if (errors.length) {
        summary.failed.push({ name: section.name, message: errors.join('\n') });
        onProgress(section, 'failed', errors[0]);
        continue;
      }
      try {
        const result = await computeResult(JSON.parse(JSON.stringify(section.layout)), { ...section.opts }, sourceConnections());
        if (version !== state.runVersion) { summary.aborted = true; break; }
        section.result = result;
        summary.ok++;
        onProgress(section, 'done', `${result.cmp.summary.rows} rows`);
      } catch (e) {
        summary.failed.push({ name: section.name, message: e.message });
        onProgress(section, 'failed', e.message);
      }
    }
  } finally {
    state.running = false;
  }
  persist();
  renderSections();
  renderAreas();
  if (state.sourceId && targets.some((s) => s.id === state.sourceId)) openSection(state.sourceId);
  return summary;
}

const generateAllSections = (options = {}) => generateSections({ ...options, ids: null });
