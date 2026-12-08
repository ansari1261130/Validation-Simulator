'use strict';

(() => {
  const files = { A: null, B: null };
  const sheetIndex = { A: 0, B: 0 }, filters = { A: [], B: [] };
  let mappings = [], result = null, mode = 'all';
  const selection = { A: new Set(), B: new Set() }, pages = { A: 0, B: 0 };
  let status = 'all';
  let absolute = '0', percentage = '0';
  const sideName = (s) => `File ${s === 'A' ? 1 : 2}`;
  const data = (s) => files[s]?.sheets[sheetIndex[s]];
  const label = (s) => {
    const sheet = data(s);
    if (!sheet) return sideName(s);
    const base = sheet.name.replace(/\.(csv|xlsx)$/i, '');
    return sheet.sheet && sheet.sheet !== 'CSV' ? `${base} (${sheet.sheet})` : base;
  };
  const display = (v) => v == null || v === '' ? '(blank)' : String(v);
  // Replaces generic "File 1/2" wording in status text with the actual table name.
  const named = (text) => String(text).replace(/File 1/g, label('A')).replace(/File 2/g, label('B'));
  const select = (options, value, title) => h('select', { 'aria-label': title },
    options.map(([key, text]) => h('option', { value: key, selected: key === value }, text)));
  function invalidate() {
    result = null;
    $('#fileResults').hidden = true;
    $('#fileResults').replaceChildren();
    $('#fileError').textContent = '';
  }
  function resetAll() {
    files.A = null;
    files.B = null;
    sheetIndex.A = 0;
    sheetIndex.B = 0;
    filters.A = [];
    filters.B = [];
    selection.A.clear();
    selection.B.clear();
    mappings = [];
    result = null;
    mode = 'all';
    status = 'all';
    absolute = '0';
    percentage = '0';
    $('#fileProgress').textContent = '';
    $('#fileError').textContent = '';
    $('#fileResults').hidden = true;
    $('#fileResults').replaceChildren();
    renderUploads();
    renderCriteria();
  }
  if (typeof window !== 'undefined') window.addEventListener('validationSimulator.reset', resetAll);
  function resetCriteria() {
    filters.A = []; filters.B = [];
    selection.A.clear(); selection.B.clear();
    mappings = data('A') && data('B') ? exactPairs() : [];
    invalidate();
    renderCriteria();
  }
  // Only complete pairs are shown by default; unmatched columns are listed as text instead of blank rows.
  function exactPairs() {
    return FileCompare.autoPairs(data('A'), data('B')).filter((p) => p.A && p.B).map((p) => ({ ...p, key: false }));
  }
  async function upload(side, file, delimiter) {
    if (!file) return;
    $('#fileControls').disabled = true;
    $('#fileProgress').textContent = `Reading ${file.name}...`;
    $('#fileError').textContent = '';
    try {
      if (!/\.(csv|xlsx)$/i.test(file.name)) throw new Error('Choose a .csv or .xlsx file; .xls is not supported.');
      if (file.size > 25 * 1024 * 1024) throw new Error('Choose a file no larger than 25 MB.');
      const content = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
        reader.readAsDataURL(file);
      });
      const imported = await api('/api/files/import', { name: file.name, content, delimiter });
      files[side] = imported;
      sheetIndex[side] = 0;
      resetCriteria();
      renderUploads();
      if (imported.formulaCount) toast(`${imported.formulaCount} formula cells use cached values. Recalculate and save the workbook first if freshness is uncertain.`);
    } catch (e) { $('#fileError').textContent = `${e.message} Previous files and results were kept.`; }
    finally { $('#fileControls').disabled = false; $('#fileProgress').textContent = ''; }
  }
  function renderUploads() {
    $('#fileUploads').replaceChildren(...SIDES.map((side) => {
      const delimiter = select([[',', 'Comma (,)'], [';', 'Semicolon (;)'], ['\t', 'Tab']], ',', `${sideName(side)} CSV delimiter`);
      const picker = h('input', { type: 'file', accept: '.csv,.xlsx', 'aria-label': `${sideName(side)} upload`,
        onchange: (e) => upload(side, e.target.files[0], delimiter.value) });
      const sheets = files[side]?.sheets || [];
      const sheet = select(sheets.map((s, i) => [String(i), s.sheet]), String(sheetIndex[side]), `${sideName(side)} worksheet`);
      sheet.addEventListener('change', () => {
        sheetIndex[side] = Number(sheet.value); resetCriteria(); renderUploads();
      });
      return h('div', { class: `conn side${side}` }, h('h3', {}, label(side)),
        h('label', {}, 'CSV delimiter (choose before upload) ', delimiter), picker,
        data(side) ? h('div', {}, h('strong', {}, data(side).name), ' - ', `${data(side).rows.length.toLocaleString()} records, ${data(side).columns.length} columns`,
          h('label', { class: 'file-sheet' }, 'Worksheet ', sheet), preview(side)) : h('p', { class: 'muted' }, 'No file loaded.'));
    }));
  }
  function preview(side) {
    const file = data(side);
    return h('div', {}, h('p', { class: 'muted' }, 'Preview: first 10 records. Select columns independently; selection order is shown below.'),
      h('div', { class: 'file-scroll' }, h('table', { class: 'file-table', 'aria-label': `${sideName(side)} preview` },
        h('thead', {}, h('tr', {}, file.columns.map((c) => h('th', {},
          h('label', {}, h('input', { type: 'checkbox', checked: selection[side].has(c), 'aria-label': `Select ${sideName(side)} column: ${c}`,
            onchange: (e) => {
              e.target.checked ? selection[side].add(c) : selection[side].delete(c);
              renderCriteria();
            } }), c))))),
        h('tbody', {}, file.rows.slice(0, 10).map((row) => h('tr', {}, row.map((v) => h('td', {}, display(v)))))))));
  }
  function activeMappings() {
    return mappings.filter((p) => p.selected !== false);
  }
  function renderCriteria() {
    const root = $('#fileCriteria');
    root.replaceChildren();
    if (!data('A') || !data('B')) {
      root.append(h('p', { class: 'muted' }, 'Upload both files to configure a comparison.'));
      return;
    }
    const choices = select([['all', 'Option 1: Compare All Columns'], ['selected', 'Option 2: Select Specific Columns'],
      ['values', 'Option 3: Compare Specific Values']], mode, 'File comparison option');
    choices.addEventListener('change', () => {
      const previous = mode;
      mode = choices.value;
      if (mode === 'all') {
        const oldKeys = mappings.filter((p) => p.key && p.A === p.B).map((p) => p.A);
        mappings = exactPairs().map((p) => ({ ...p, key: oldKeys.includes(p.A) }));
      } else if (previous === 'selected' && mode === 'values') mappings = mappings.filter((p) => p.selected !== false);
      invalidate(); renderCriteria();
    });
    const schema = FileCompare.columns(data('A'), data('B'));
    root.append(h('label', { class: 'file-sheet' }, 'Comparison option ', choices));
    root.append(h('h3', {}, 'Column matching'),
      h('p', {}, `${schema.common.length} exact matching column names.`),
      ...['A', 'B'].map((side) => h('p', { class: schema[`only${side}`].length ? 'file-warning' : 'muted' },
        `${label(side)} only (missing from ${label(other(side))}): ${schema[`only${side}`].join(', ') || 'None'}`)));
    if (!schema.common.length)
      root.append(h('p', { class: 'file-warning' }, 'No column names match exactly. Use Option 2 to map differently named columns, including a key.'));
    if (mode === 'selected') {
      root.append(h('p', {}, `${label('A')} selection order: ${[...selection.A].join(' -> ') || '(none)'}`),
        h('p', {}, `${label('B')} selection order: ${[...selection.B].join(' -> ') || '(none)'}`),
        h('button', { onclick: () => {
          if (!selection.A.size && !selection.B.size) return toast('Select columns in the two file previews first.', true);
          const a = [...selection.A], b = [...selection.B];
          mappings = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({ A: a[i] ?? null, B: b[i] ?? null, key: false }));
          invalidate(); renderCriteria();
        } }, 'Map selected columns in selection order'));
    }
    root.append(h('button', { onclick: () => { mappings.push({ A: null, B: null, key: false }); invalidate(); renderCriteria(); } }, 'Add column mapping'));
    if (!mappings.length)
      root.append(h('p', { class: 'file-warning' }, 'No column mappings yet. Click Add column mapping and choose a column from each file (e.g. opportunityid ↔ OpportunityID).'));
    const usedA = new Set(mappings.map((p) => p.A).filter(Boolean)), usedB = new Set(mappings.map((p) => p.B).filter(Boolean));
    const normalized = (v) => String(v).toLowerCase().replace(/[\s_-]/g, '');
    const columnTable = h('table', { class: 'file-table' },
      h('thead', {}, h('tr', {}, [`${label('A')} column`, `${label('B')} column`, 'Status', 'Key (align rows)', 'Compare values'].map((c) => h('th', {}, c)))),
      h('tbody', {}, mappings.map((p, index) => {
        const fields = SIDES.map((side) => {
          const input = select([['', '(Missing / not mapped)'], ...data(side).columns.map((c) => [c, c])], p[side] || '', `${sideName(side)} mapping ${index + 1}`);
          input.addEventListener('change', () => { p[side] = input.value || null; if (!p.A || !p.B) p.key = false; invalidate(); renderCriteria(); });
          return h('td', {}, input);
        });
        const missing = !p.A ? 'A' : !p.B ? 'B' : null;
        const known = missing ? p[missing === 'A' ? 'B' : 'A'] : null;
        const used = missing === 'A' ? usedA : usedB;
        const candidate = known ? data(missing).columns.find((c) => !used.has(c) && normalized(c) === normalized(known)) : null;
        const status = h('td', { class: missing && (p.A || p.B) ? 'file-difference' : '' },
          !p.A && !p.B ? 'Choose a column in each file' : missing ? `Missing in ${label(missing)}` : p.A === p.B ? 'Matched (same name)' : 'Mapped (different name)',
          candidate ? h('div', {}, h('button', { onclick: () => { p[missing] = candidate; invalidate(); renderCriteria(); } }, `Map to ${candidate}`)) : null);
        return h('tr', {}, ...fields, status,
          h('td', {}, h('input', { type: 'checkbox', checked: p.key, disabled: !p.A || !p.B,
            'aria-label': `Key: ${p.A || p.B || index + 1}`, onchange: (e) => { p.key = e.target.checked; if (p.key) p.selected = true; invalidate(); renderCriteria(); } })),
          h('td', {}, [
            h('input', { type: 'checkbox', checked: p.selected !== false, disabled: p.key, 'aria-label': `Compare mapping ${index + 1}`,
              onchange: (e) => { p.selected = e.target.checked; invalidate(); } }),
            h('button', { 'aria-label': `Remove mapping ${index + 1}`, onclick: () => { mappings.splice(index, 1); invalidate(); renderCriteria(); } }, 'Remove'),
          ]));
      })));
    const absInput = h('input', { type: 'number', min: 0, step: 'any', value: absolute, 'aria-label': 'File absolute tolerance',
      oninput: (e) => { absolute = e.target.value; invalidate(); } });
    const pctInput = h('input', { type: 'number', min: 0, step: 'any', value: percentage, 'aria-label': 'File percentage tolerance',
      oninput: (e) => { percentage = e.target.value; invalidate(); } });
    root.append(h('p', { class: 'muted' }, 'Select one or more keys, e.g. PartnerOne ID + Fiscal Month. Rows are aligned by keys, not position. Duplicate keys are reported without pairing or aggregation. Blank keys are reported separately.'),
      h('div', { class: 'file-scroll file-column-list' }, columnTable),
      h('div', { class: 'runrow' }, h('label', {}, 'Absolute tolerance ', absInput), h('label', {}, 'Percentage tolerance ', pctInput, ' %')),
      h('p', { class: 'muted' }, 'Default: exact numeric comparison. Numeric text and numbers compare numerically; leading-zero IDs remain text. Text is case/space sensitive. Empty cells and empty strings are null, never zero. Percentage tolerance uses File 2 as the baseline.'),
      h('h3', {}, mode === 'values' ? 'Select specific values to compare (required)' : 'Bulk Include / Exclude filters (optional)'),
      h('p', { class: 'muted' }, 'Filters combine with AND; values within a filter combine with OR. Choose a mapped column or a source-specific column. Quote values containing spaces. Use (blank) for empty cells.'),
      h('div', { id: 'fileFilterList' }), h('button', { onclick: addFilter }, 'Add bulk filter'),
      h('div', { class: 'file-run' }, h('button', { class: 'primary', onclick: generate }, 'Compare files')));
    renderFilters();
  }
  function addFilter() {
    const scope = select([['both', 'Both files'], ['A', 'File 1 only'], ['B', 'File 2 only']], 'both', 'File filter scope');
    const column = select([], '', 'File filter column');
    function updateColumns() {
      const options = scope.value === 'both' ? activeMappings().flatMap((p, i) => p.A && p.B ? [[String(i), `${p.A} => ${p.B}`]] : []) :
        data(scope.value).columns.map((c) => [c, c]);
      column.replaceChildren(...options.map(([value, name]) => h('option', { value }, name)));
    }
    updateColumns();
    scope.addEventListener('change', updateColumns);
    const mode = select([['include', 'Include these values'], ['exclude', 'Exclude these values']], 'include', 'File bulk mode');
    const input = h('textarea', { rows: 7, 'aria-label': 'File bulk values', placeholder: '12001\n12002\n12003' });
    const error = h('p', { class: 'mapping-error', role: 'alert' });
    const dialog = openDialog('Bulk file filter', [
      h('label', { class: 'file-sheet' }, 'Apply to ', scope), h('label', { class: 'file-sheet' }, 'Column ', column),
      mode, input, h('p', { class: 'muted' }, 'Separate values with commas, spaces or new lines. Use double quotes around names with spaces. Values are matched exactly.'), error,
    ], [h('button', { onclick: () => dialog.close() }, 'Cancel'), h('button', { class: 'primary', onclick: () => {
      try {
        const values = BulkFilter.parse(input.value);
        if (!values.length) throw new Error('Paste at least one value.');
        if (!column.value) throw new Error('Choose a column or complete a column mapping first.');
        for (const s of scope.value === 'both' ? SIDES : [scope.value]) {
          const name = scope.value === 'both' ? activeMappings()[Number(column.value)][s] : column.value;
          filters[s].push({ column: name, mode: mode.value, values: [...values] });
        }
        invalidate(); renderFilters(); dialog.close();
      } catch (e) { error.textContent = e.message; }
    } }, 'Apply')]);
  }
  function renderFilters() {
    $('#fileFilterList').replaceChildren(...SIDES.flatMap((s) => filters[s].map((f, index) => {
      const description = BulkFilter.describe(f);
      return h('div', { class: 'file-filter' },
        h('span', {}, `${label(s)} - ${f.column}: ${f.mode} ${f.values.length.toLocaleString()} values`),
        h('details', {}, h('summary', {}, 'Show values'), h('pre', {}, description)),
        h('button', { 'aria-label': `Remove ${sideName(s)} ${f.column} filter`, onclick: () => {
          filters[s].splice(index, 1); invalidate(); renderFilters();
        } }, 'Remove'));
    })));
  }
  async function generate() {
    invalidate();
    $('#fileControls').disabled = true;
    $('#fileProgress').textContent = 'Comparing records...';
    try {
      if (!absolute.trim() || !percentage.trim()) throw new Error('Enter both tolerances (use 0 for exact).');
      if (mode === 'values' && ![...filters.A, ...filters.B].some((f) => f.mode === 'include'))
        throw new Error('Option 3 requires at least one Include filter with the specific values to compare.');
      const pairs = activeMappings();
      if (!pairs.some((p) => p.A && p.B))
        throw new Error('Add at least one mapping with a column in both files before comparing.');
      if (!pairs.some((p) => p.key && p.A && p.B))
        throw new Error('Tick Key on at least one fully mapped row (both files must have a column) to align records, e.g. opportunityid ↔ OpportunityID.');
      const options = { keyPairs: pairs.filter((p) => p.key).map(({ A, B }) => ({ A, B })),
        valuePairs: pairs.map(({ A, B }) => ({ A, B })), absolute: Number(absolute), percentage: Number(percentage),
        filtersA: filters.A, filtersB: filters.B };
      result = await new Promise((resolve, reject) => {
        const worker = new Worker('file-worker.js');
        worker.onmessage = ({ data: message }) => {
          worker.terminate();
          message.error ? reject(new Error(message.error)) : resolve(message.result);
        };
        worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || 'File comparison worker failed.')); };
        worker.postMessage({ a: data('A'), b: data('B'), options });
      });
      pages.A = pages.B = 0; status = 'all'; renderResults();
    } catch (e) { $('#fileError').textContent = e.message; }
    finally { $('#fileControls').disabled = false; $('#fileProgress').textContent = ''; }
  }
  async function exportResult(button) {
    button.disabled = true;
    try {
      const sheets = FileCompare.sheets(result, data('A'), data('B'));
      const res = await fetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sheets, filename: 'file-comparison' }) });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || res.statusText);
      }
      const url = URL.createObjectURL(await res.blob());
      const link = h('a', { href: url, download: 'file-comparison.xlsx' });
      document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
      toast('File comparison exported.');
    } catch (e) { $('#fileError').textContent = `Export failed: ${e.message}`; }
    finally { button.disabled = false; }
  }
  function missingList(status, title) {
    const keys = result.records.filter((r) => r.status === status).map((r) => FileCompare.keyText(r.key));
    if (!keys.length) return h('p', { class: 'muted' }, `${title}: none`);
    const shown = keys.slice(0, 20);
    return h('details', { class: 'file-warning' },
      h('summary', {}, `${title}: ${keys.length.toLocaleString()} record(s)`),
      h('ul', {}, shown.map((k) => h('li', {}, k))),
      keys.length > shown.length ? h('p', { class: 'muted' }, `Showing first 20. Export includes all ${keys.length.toLocaleString()}.`) : null);
  }
  function renderResults() {
    const root = $('#fileResults');
    root.hidden = false;
    const s = result.summary;
    const scope = select([['all', 'All records'], ...Object.entries(FileCompare.statuses).map(([k, v]) => [k, named(v)])], status, 'File result status');
    scope.addEventListener('change', () => { status = scope.value; pages.A = pages.B = 0; renderResults(); });
    const tables = SIDES.map((side) => {
      const source = FileCompare.sourceTable(result, data(side), side);
      const records = source.rows.filter((r) => status === 'all' || r.status === status);
      const count = 100, totalPages = Math.max(1, Math.ceil(records.length / count));
      return h('section', { class: 'source-result' }, h('h3', {}, `${label(side)} - Comparison Results`),
        h('div', { class: 'file-scroll' }, h('table', { class: 'file-table', 'aria-label': `${sideName(side)} comparison results` },
          h('thead', {}, h('tr', {}, source.headers.map((c) => h('th', {}, c)))),
          h('tbody', {}, records.slice(pages[side] * count, (pages[side] + 1) * count).map((r) =>
            h('tr', {}, r.values.map((v, i) => h('td', { class: r.differences.includes(result.columns[i - 2]) || v === '(missing column)' ? 'file-difference' : '' },
              display(i === r.values.length - 3 || i === r.values.length - 1 ? named(v) : v)))))))),
        h('div', { class: 'runrow' },
          h('button', { disabled: pages[side] === 0, onclick: () => { pages[side]--; renderResults(); } }, 'Previous'),
          h('span', {}, `${records.length.toLocaleString()} records - page ${pages[side] + 1} of ${totalPages}`),
          h('button', { disabled: pages[side] + 1 >= totalPages, onclick: () => { pages[side]++; renderResults(); } }, 'Next')));
    });
    root.replaceChildren(h('h2', {}, 'File comparison results'),
      h('div', { class: 'file-summary' },
        `${s.matched.toLocaleString()} matched | ${s.mismatched.toLocaleString()} value mismatches | ${s.missingA.toLocaleString()} missing in ${label('A')} | ${s.missingB.toLocaleString()} missing in ${label('B')} | ${s.missingColumn.toLocaleString()} Missing Column status`),
      h('p', { class: s.duplicateGroups || s.nullKeyA || s.nullKeyB ? 'file-warning' : 'muted' },
        `Ambiguous duplicate keys: ${s.duplicateGroups} groups (${s.duplicateRowsA} File 1 records, ${s.duplicateRowsB} File 2 records). Null/blank keys: ${s.nullKeyA} in File 1, ${s.nullKeyB} in File 2. These records are not included in matching/mismatching counts.`),
      h('p', { class: 'muted' }, `After filters: File 1 ${s.comparedA}/${s.inputA} records; File 2 ${s.comparedB}/${s.inputB} records. Row numbers identify source records (header is record 1). Export includes every result, not just this page or status.`),
      missingList('missingA', `Missing in ${label('A')} (only in ${label('B')})`),
      missingList('missingB', `Missing in ${label('B')} (only in ${label('A')})`),
      h('div', { class: 'runrow' }, scope, h('button', { class: 'primary', onclick: (e) => exportResult(e.currentTarget) }, 'Export results to Excel')),
      h('p', { class: 'muted' }, 'Each table contains only its own source records, with the same mapped-column schema. Missing columns are listed on every affected record. Value Mismatch takes priority when common values also differ; otherwise an aligned record with a column gap has Missing Column status.'),
      h('div', { class: 'grid2' }, ...tables));
  }
  renderUploads();
  renderCriteria();
})();
