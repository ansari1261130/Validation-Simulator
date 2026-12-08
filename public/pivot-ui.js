'use strict';

function samePivotTarget(a, b) {
  return a.view === b.view && a.area === b.area && a.pairId === b.pairId && (a.fieldKey || '') === (b.fieldKey || '');
}

function pivotButton(text, target) {
  const active = (state.result.layout.pivotFilters || []).some((r) => samePivotTarget(r, target));
  return h('button', { class: `pivot-dropdown${active ? ' filtered' : ''}`, title: `Sort or filter ${text}`,
    'aria-label': `Sort or filter ${text}`, onclick: () => openPivotMenu(target) }, text, active ? ' ▾ •' : ' ▾');
}

function pivotColumnBar(R, surface) {
  const controls = [];
  R.layout.cols.forEach((p) => {
    if (surface === 'cmp') controls.push(pivotButton(pairName(p), { view: surface, area: 'cols', pairId: p.id, side: 'both', canonical: true }));
    else p[surface].forEach((f) => controls.push(pivotButton(f.name, { view: surface, area: 'cols', pairId: p.id, side: surface, fieldKey: fkey(f), canonical: false })));
  });
  return h('div', { class: 'pivot-fieldbar' },
    controls.length ? h('span', { class: 'muted' }, 'Column fields:') : null, controls,
    h('span', { class: 'muted' }, 'Use a field header to filter source data. Applying a filter reruns both models.'),
    (R.layout.pivotFilters || []).map((r) => {
      const side = r.side === 'both' ? 'A' : r.side;
      const resolved = resolvedPivotFilters({ ...R.layout, pivotFilters: [r] }, side)[0];
      return h('button', { class: 'chip', title: Pivot.describe(resolved), onclick: () => openPivotMenu(r) },
        `${pairName(R.layout[r.area].find((p) => p.id === r.pairId))} · ${r.side === 'both' ? 'Both models' : R.conn[r.side].label}`);
    }),
    (R.layout.pivotFilters?.length || R.layout.pivotSort?.length) ? h('button', { onclick: async () => {
      if (!pivotLayoutReady()) return;
      const candidate = structuredClone(state.layout);
      candidate.pivotFilters = [];
      candidate.pivotSort = [];
      await run({ layout: candidate, tab: surface });
    } }, 'Reset pivot filters & sort') : null);
}

function pivotLayoutReady() {
  if (state.running) { toast('A query is running. Wait before changing pivot filters.', true); return false; }
  if (!state.result) { toast('Generate pivots before filtering a result header.', true); return false; }
  if (JSON.stringify(state.layout) !== JSON.stringify(state.result.layout)) {
    toast('The builder has changed. Generate pivots before filtering the displayed result.', true);
    return false;
  }
  return true;
}

function openPivotMenu(target, { builder = false } = {}) {
  if (builder) {
    if (state.running) return toast('A query is running. Wait before changing pivot filters.', true);
    const errors = preflight();
    if (errors.length) return toast(`Complete the row/column and measure pairs first: ${errors.join(' ')}`, true);
  } else if (!pivotLayoutReady()) return;
  const R = builder ? { layout: structuredClone(state.layout) } : state.result;
  const pair = R.layout[target.area].find((p) => p.id === target.pairId);
  const previous = (R.layout.pivotFilters || []).find((r) => samePivotTarget(r, target));
  const currentSort = (R.layout.pivotSort || []).find((r) => r.view === target.view && samePivotTarget(r, target));
  const draft = { ...target, ...structuredClone(previous || {}) };
  const select = (options, value, title) => h('select', { value, 'aria-label': title },
    options.map(([key, text]) => h('option', { value: key, selected: key === value }, text)));
  const scope = select(target.view === 'cmp' ? [['both', 'Both models (mapped labels)'], ...SIDES.map((s) => [s, label(s)])] : [[target.side, label(target.side)]], draft.side, 'Apply pivot filter to');
  const labelOp = select([['', 'No label filter'], ...Object.entries(Pivot.labelOps)], previous?.label?.op || '', 'Label filter operator');
  const labelFirst = h('input', { value: previous?.label?.first || '', placeholder: 'Label', 'aria-label': 'Label filter text' });
  const labelSecond = h('input', { value: previous?.label?.second || '', placeholder: 'Upper label', 'aria-label': 'Label filter upper bound' });
  const valueOp = select([['', 'No value filter'], ...Object.entries(Pivot.valueOps)], previous?.value?.op || (builder ? 'gt' : ''), 'Value filter operator');
  const measures = R.layout.values.map((p) => [p.id, pairName(p)]);
  const measure = select(measures, previous?.value?.measureId || target.defaultMeasureId || measures[0][0], 'Value filter measure');
  const first = h('input', { type: 'number', step: 'any', value: previous?.value?.first ?? '', placeholder: 'Number / N', 'aria-label': 'Value filter number' });
  const second = h('input', { type: 'number', step: 'any', value: previous?.value?.second ?? '', placeholder: 'Upper bound', 'aria-label': 'Value filter upper bound' });
  const sortKind = select([['', 'Default order'], ['label', 'Sort by label'], ['value', 'Sort by value']], currentSort?.kind || '', 'Pivot sort type');
  const sortDirection = select([['asc', 'Ascending'], ['desc', 'Descending']], currentSort?.direction || 'asc', 'Pivot sort direction');
  const sortMeasure = select(measures, currentSort?.measureId || target.defaultMeasureId || measures[0][0], 'Sort measure');
  const scoreSide = select(target.view === 'cmp' ? SIDES.map((s) => [s, label(s)]) : [[target.side, label(target.side)]], currentSort?.scoreSide || (target.view === 'cmp' ? 'A' : target.side), 'Sort value source');
  const search = h('input', { type: 'search', placeholder: 'Search members in the source…', 'aria-label': 'Search pivot members' });
  const info = h('div', { class: 'muted', role: 'status' });
  const error = h('div', { class: 'mapping-error', role: 'alert' });
  const list = h('div', { class: 'vlist pivot-members' });
  const bulkMode = select([['include', 'Include these values'], ['exclude', 'Exclude these values']], 'include', 'Pivot bulk mode');
  const bulkValues = h('textarea', { rows: 4, 'aria-label': 'Pivot bulk values',
    placeholder: 'Paste comma, space or newline-separated values. Quote names containing spaces.' });
  let all = previous?.members == null;
  const included = new Map((previous?.members || []).map((v) => [Compare.norm(v), v]));
  const excluded = new Map((previous?.excluded || []).map((v) => [Compare.norm(v), v]));
  let shown = new Map(), request = 0, timer, dlg;
  const allCheck = h('input', { type: 'checkbox', 'aria-label': 'Select all pivot members', onchange: (e) => {
    all = e.target.checked; included.clear(); excluded.clear(); renderMembers();
  } });
  const count = h('span', { class: 'muted' });
  const renderMembers = () => {
    allCheck.checked = all && !excluded.size;
    allCheck.indeterminate = all ? !!excluded.size : !!included.size;
    count.textContent = all ? `All members${excluded.size ? ` except ${excluded.size}` : ''}` : `${included.size} included`;
    const members = new Map([...included, ...excluded, ...shown]);
    list.replaceChildren(...[...members].filter(([, text]) => Compare.norm(text).includes(Compare.norm(search.value))).slice(0, 500).map(([key, text]) =>
      h('label', {}, h('input', { type: 'checkbox', checked: all ? !excluded.has(key) : included.has(key), onchange: (e) => {
        if (all) e.target.checked ? excluded.delete(key) : excluded.set(key, text);
        else e.target.checked ? included.set(key, text) : included.delete(key);
        allCheck.checked = all && !excluded.size;
        allCheck.indeterminate = all ? !!excluded.size : !!included.size;
        count.textContent = all ? `All members${excluded.size ? ` except ${excluded.size}` : ''}` : `${included.size} included`;
      } }), text)));
  };
  const loadMembers = async () => {
    const id = ++request;
    info.textContent = 'Loading members from the source…';
    try {
      const sides = scope.value === 'both' ? SIDES : [scope.value];
      const candidate = structuredClone(R.layout);
      candidate.pivotFilters = (candidate.pivotFilters || []).filter((r) => !samePivotTarget(r, target));
      const results = await Promise.all(sides.map(async (side) => {
        const fields = targetFields(candidate, draft, side);
        const spec = { ...specFor(side, true, candidate), rows: fields.fields, cols: [], values: [specFor(side, true, candidate).values[0]] };
        if (search.value.trim()) spec.pivotFilters.push({ fields: fields.fields, valueMap: fields.valueMap, label: { op: 'contains', first: search.value.trim() } });
        const result = await api('/api/pivot', { conn: connOf(side), maxRows: 501, queries: [{ name: 'members', spec }] });
        const data = result.results[0];
        return { labels: data.rows.slice(0, 500).map((r) => Pivot.display(r.slice(0, fields.fields.length), fields.valueMap)), truncated: data.truncated || data.rows.length > 500 };
      }));
      if (id !== request || !dlg.open) return;
      shown = new Map(results.flatMap((r) => r.labels).map((v) => [Compare.norm(v), v]));
      info.textContent = `${shown.size} members shown${results.some((r) => r.truncated) ? ' (limited to 500 per source; search to find others)' : ''}. Select all includes unseen members; unchecking excludes only that member.`;
      renderMembers();
    } catch (e) { if (id === request && dlg.open) info.textContent = `Could not load members: ${e.message}`; }
  };
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(loadMembers, 250); });
  scope.addEventListener('change', loadMembers);
  const updateInputs = () => {
    labelFirst.hidden = !labelOp.value;
    labelSecond.hidden = !['between', 'notBetween'].includes(labelOp.value);
    measure.hidden = first.hidden = !valueOp.value;
    second.hidden = !['between', 'notBetween'].includes(valueOp.value);
    sortDirection.hidden = !sortKind.value;
    sortMeasure.hidden = scoreSide.hidden = sortKind.value !== 'value';
  };
  [labelOp, valueOp, sortKind].forEach((el) => el.addEventListener('change', updateInputs));
  const number = (input) => {
    if (!input.value.trim()) throw new Error('Enter the required numeric value.');
    const value = Number(input.value);
    if (!Number.isFinite(value)) throw new Error('Enter a finite numeric value.');
    return value;
  };
  const apply = async (clear) => {
    try {
      if (builder) {
        if (state.running) throw new Error('A query is running. Wait before applying this filter.');
        if (JSON.stringify(state.layout) !== JSON.stringify(R.layout)) throw new Error('The builder changed. Reopen this filter for the current field.');
      } else if (!pivotLayoutReady()) return;
      const candidate = structuredClone(state.layout);
      candidate.pivotFilters = (candidate.pivotFilters || []).filter((r) => !samePivotTarget(r, target));
      if (clear) candidate.pivotSort = (candidate.pivotSort || []).filter((r) => !samePivotTarget(r, target));
      if (!clear) {
        if (bulkValues.value.trim()) {
          const values = BulkFilter.parse(bulkValues.value).map((v) => v == null ? '(blank)' : v);
          included.clear(); excluded.clear();
          all = bulkMode.value === 'exclude';
          values.forEach((v) => (all ? excluded : included).set(Compare.norm(v), v));
        }
        const rule = { ...target, side: scope.value, members: all ? null : [...included.values()], excluded: all ? [...excluded.values()] : [],
          label: labelOp.value ? { op: labelOp.value, first: labelFirst.value, ...(['between', 'notBetween'].includes(labelOp.value) ? { second: labelSecond.value } : {}) } : null,
          value: valueOp.value ? { op: valueOp.value, measureId: measure.value, first: number(first), ...(['between', 'notBetween'].includes(valueOp.value) ? { second: number(second) } : {}) } : null };
        if (rule.members != null || rule.excluded.length || rule.label || rule.value) candidate.pivotFilters.push(rule);
        candidate.pivotSort = (candidate.pivotSort || []).filter((r) => r.view !== target.view);
        if (sortKind.value) candidate.pivotSort.push({ ...target, kind: sortKind.value, direction: sortDirection.value, measureId: sortMeasure.value, scoreSide: scoreSide.value });
      }
      validatePivotSettings(candidate);
      dlg.close();
      if (builder && !state.result) {
        state.layout = candidate;
        afterLayoutChange();
        toast('Value filter saved. Generate pivots to apply it to the sources.');
      } else await run({ layout: candidate, tab: target.view });
    } catch (e) { error.textContent = e.message; }
  };
  dlg = openDialog(`Pivot filter · ${target.fieldKey ? targetFields(R.layout, target, target.side).fields[0].column : pairName(pair)}`, [
    h('p', { class: 'muted' }, 'Filters run in the source models. Value filters use the measure at this field’s grain, across the other displayed dimensions. Top/Bottom N includes ties.'),
    h('label', { class: 'pivot-form-row' }, 'Apply to', scope),
    h('div', { class: 'pivot-form-row' }, 'Sort', sortKind, sortDirection, sortMeasure, scoreSide),
    h('div', { class: 'pivot-form-row' }, 'Label filters', labelOp, labelFirst, labelSecond),
    h('div', { class: 'pivot-form-row' }, 'Value filters', valueOp, measure, first, second),
    h('div', { class: 'bulk-filter' }, h('strong', {}, 'Bulk selection'), bulkMode, bulkValues),
    search, h('div', { class: 'pivot-member-tools' }, h('label', {}, allCheck, ' Select all'), count), info, list, error,
  ], [
    h('button', { onclick: () => apply(true) }, 'Clear field filter'),
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: () => apply(false) }, builder && !state.result ? 'Apply filter' : 'Apply & rerun'),
  ]);
  dlg.addEventListener('close', () => { clearTimeout(timer); request++; }, { once: true });
  updateInputs();
  renderMembers();
  loadMembers();
}
