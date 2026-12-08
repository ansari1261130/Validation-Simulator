'use strict';
function initDefinitionComparison(prefix, kind) {
  const pipeline = kind === 'pipeline', noun = pipeline ? 'pipeline' : 'notebook', plural = `${noun}s`;
  const el = (suffix) => $(`#${prefix}${suffix}`);
  const button = $(`#btnCompare${pipeline ? 'Pipelines' : 'Notebooks'}`);
  const endpoint = `/api/${plural}`;
  const sources = Object.fromEntries(SIDES.map((side) => [side, {
    kind: 'fabric', workspace: '', resolvedWorkspace: '', folder: '', token: '', items: null, documents: [], folders: null, busy: false, action: '', error: '', selected: '',
  }]));
  let inventory = null, version = 0, comparing = false, cancelled = false, updateRows = () => {};
  const connection = (source, ids = []) => source.kind === 'upload' ?
    { kind: 'upload', documents: source.documents.filter((entry) => ids.includes(entry.id)) } :
    { kind: source.kind, workspace: source.resolvedWorkspace || source.workspace, folder: source.folder, token: source.token };
  const role = (side) => side === 'A' ? 'Source' : 'Target';
  const name = (side) => `${sources[side].kind === 'upload' ? 'Uploaded notebooks' :
    sources[side].kind === 'fabric' ? sources[side].workspace || 'Workspace' : sources[side].folder || 'Folder'} - ${role(side)}`;
  const showContent = pipeline ? 'Show definitions' : 'Show Notebooks';
  const hideContent = pipeline ? 'Collapse definitions' : 'Hide Notebooks';
  const labels = { present: 'Not compared', ambiguous: 'Duplicate name - choose a pair', missingA: 'Missing in Source',
    missingB: 'Missing in Target', identical: 'In sync (definition)', changed: 'Not in sync', error: 'Comparison failed' };
  const pairKey = (a, b) => JSON.stringify([a?.id || '', b?.id || '']);
  const results = new Map();
  const queued = new Set(), active = new Set();
  let bulkRunning = false, updateInventoryControls = () => {}, selectionButton = null;
  function loading(message) {
    return h('div', { class: 'comparison-loading', role: 'status' },
      h('span', { class: 'comparison-spinner', 'aria-hidden': true }), h('span', {}, message));
  }
  function comparisonError(message, guidance = false) {
    const help = SetupHelp.explain(message);
    if (!help) return h('p', { class: 'mapping-error', role: 'alert' }, message);
    return h('div', { class: 'comparison-error' }, h('p', { class: 'mapping-error' }, help.title),
      guidance ? h('div', {}, h('p', {}, help.summary),
        h('ol', {}, help.steps.map((step) => h('li', {}, step.text, step.command ? h('code', {}, ` ${step.command}`) : null)))) : null,
      h('details', { class: 'help-tech' }, h('summary', {}, 'Technical details'), h('pre', {}, message)));
  }
  function invalidate() {
    version++; inventory = null; results.clear();
    for (const suffix of ['Results', 'Diff']) { el(suffix).hidden = true; el(suffix).replaceChildren(); }
    el('Error').textContent = '';
    updateRows = () => {};
    queued.clear(); active.clear(); updateInventoryControls = () => {};
  }
  function tree(side, h) {
    const source = sources[side];
    if (source.folders === null) return null;
    const children = new Map();
    for (const folder of source.folders) {
      const parent = String(folder.parentId || '');
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(folder);
    }
    const branch = (parent) => h('ul', {}, (children.get(parent) || []).map((folder) => h('li', {},
      h('button', { disabled: source.items !== null || source.busy || comparing, title: folder.path, onclick: () => {
        source.folder = folder.path; source.error = ''; renderConnections();
      } }, folder.name), children.has(folder.id) ? branch(folder.id) : null)));
    return h('details', { class: 'folder-tree', open: true }, h('summary', {}, `${source.workspace || 'Workspace'} > folders`),
      h('button', { disabled: source.items !== null || source.busy || comparing, onclick: () => { source.folder = ''; renderConnections(); } }, 'Entire workspace'),
      source.folders.length ? branch('') : h('p', { class: 'muted' }, 'No workspace folders.'));
  }
  function renderConnections() {
    ConnectionCards.clear(el('Connections'));
    el('Connections').replaceChildren(...SIDES.map((side) => {
      const h = ConnectionCards.element;
      const source = sources[side], locked = source.busy || source.items !== null || comparing;
      const field = (key, title, type = 'text') => h('label', { class: 'file-sheet' }, h('span', {}, title),
        h('input', { type, value: source[key], disabled: locked, autocomplete: key === 'token' ? 'off' : undefined,
          'aria-label': `${role(side)} ${title}`, oninput: (e) => {
            source[key] = e.target.value;
            source.resolvedWorkspace = '';
            if (key === 'workspace') source.folders = null;
          } }));
      return ConnectionCards.mount({ class: `conn side${side} artifact-connection` },
        modelConnectionHeader(side, h('div', { class: 'artifact-connection-name', title: name(side) }, name(side).replace(/ - (Source|Target)$/, '')), h),
        h('fieldset', { class: 'file-controls model-connection-body' },
        pipeline ? null : h('label', { class: 'file-sheet' }, h('span', {}, 'Connection type'), h('select', { disabled: locked,
          'aria-label': `${role(side)} connection type`, onchange: (e) => {
            source.kind = e.target.value; source.folders = null; source.documents = []; renderConnections();
          } }, ['fabric', 'local', 'upload'].map((value) => h('option', { value, selected: source.kind === value },
            value === 'fabric' ? 'Microsoft Fabric workspace' : value === 'local' ? 'Local folder' : 'Offline notebook upload')))),
        source.kind === 'fabric' ? field('workspace', 'Workspace name, ID or link') : null,
        source.kind !== 'upload' ? field('folder', source.kind === 'fabric' ? 'Folder path or link (blank = workspace)' : 'Absolute folder path') : null,
        source.kind === 'upload' ? h('label', { class: 'file-sheet' }, h('span', {}, 'Upload offline notebooks'),
          h('input', { type: 'file', multiple: true, accept: '.ipynb,.py', disabled: locked,
            'aria-label': `${role(side)} offline notebooks`, onchange: (e) => {
              const files = Array.from(e.target.files); e.target.value = '';
              if (files.length) return uploadFiles(side, files);
            } })) : null,
        source.kind === 'upload' ? h('p', { class: 'muted' }, 'Choose one or more .ipynb or .py files (2 MB each). Imported in batches of ten; kept in memory only. Disconnect to replace the upload.') : null,
        source.kind === 'fabric' ? h('details', {}, h('summary', {}, 'Advanced: Fabric access token (memory only)'), field('token', 'Access token', 'password')) : null,
        source.kind === 'fabric' ? h('div', { class: 'connection-actions' },
          h('button', { disabled: locked, onclick: () => browse(side) }, 'Browse folders')) : null,
        tree(side, h),
        h('div', { class: 'status', role: 'status' }, source.busy ? source.action : source.items !== null ?
          `Connected - ${source.items.length} ${plural} (including subfolders)` : 'Not connected'),
        h('div', { class: 'connection-actions' },
          source.items === null && source.kind !== 'upload' ? h('button', { disabled: locked, onclick: () => connect(side) }, `Connect and list ${plural}`) : null,
          h('button', { disabled: source.items === null || source.busy || comparing, onclick: () => {
            source.items = null; source.selected = ''; source.token = ''; source.error = ''; source.resolvedWorkspace = '';
            source.documents = [];
            invalidate(); renderConnections();
          } }, 'Disconnect')),
        source.error ? h('div', { role: 'alert' },
          SetupHelp.explain(source.error) ? ConnectionCards.help(SetupHelp.explain(source.error), source.error) :
            h('p', { class: 'mapping-error' }, source.error)) : null));
    }));
    button.disabled = comparing || SIDES.some((side) => sources[side].items === null || sources[side].busy);
    updateInventoryControls();
  }
  async function uploadFiles(side, files) {
    const source = sources[side];
    source.busy = true; source.error = ''; source.action = 'Importing offline notebooks...'; invalidate(); renderConnections();
    try {
      if (files.length > 10000) throw new Error('Upload at most 10,000 notebooks per side.');
      for (const file of files) {
        if (!/\.(ipynb|py)$/i.test(file.name)) throw new Error(`${file.name}: upload an .ipynb or .py file.`);
        if (file.size > 2 * 1024 * 1024) throw new Error(`${file.name}: notebook exceeds 2 MB.`);
      }
      const items = [], documents = [];
      for (let offset = 0; offset < files.length; offset += 10) {
        source.action = `Importing offline notebooks ${offset + 1}-${Math.min(offset + 10, files.length)} of ${files.length}...`;
        renderConnections();
        const batch = await Promise.all(files.slice(offset, offset + 10).map(async (file) => ({ name: file.name, text: await file.text() })));
        const response = await api('/api/notebooks/import', { files: batch });
        items.push(...response.items); documents.push(...response.documents);
      }
      source.items = items.sort((a, b) => a.name.localeCompare(b.name));
      source.documents = documents;
    } catch (e) { source.error = e.message; }
    finally { source.busy = false; renderConnections(); }
  }
  async function browse(side) {
    const source = sources[side];
    source.busy = true; source.error = ''; source.action = 'Loading workspace folder hierarchy...'; renderConnections();
    try {
      const response = await api('/api/fabric/folders', { source: connection(source) });
      source.folders = response.folders;
      if (!source.workspace || /^https:/i.test(source.workspace)) source.workspace = response.workspaceId;
    } catch (e) { source.error = e.message; }
    finally { source.busy = false; renderConnections(); }
  }
  async function connect(side) {
    const source = sources[side];
    if (source.busy) return;
    source.busy = true; source.error = ''; source.action = `Loading all ${plural}...`; invalidate(); renderConnections();
    try {
      const response = await api(`${endpoint}/list`, { source: connection(source) });
      source.items = response.items.sort((a, b) => (a.path || a.name).localeCompare(b.path || b.name));
      source.resolvedWorkspace = response.workspaceId || '';
      source.folders = response.folders || null;
      if (response.workspaceId && (!source.workspace || /^https:/i.test(source.workspace))) source.workspace = response.workspaceId;
      if (response.folderPath !== undefined) source.folder = response.folderPath;
    } catch (e) { source.error = e.message; }
    finally { source.busy = false; renderConnections(); }
  }
  function selections() {
    selectionButton = h('button', { class: 'primary', disabled: comparing, onclick: (e) => compareSelected(e.currentTarget) },
      `Compare selected ${noun} content`);
    return h('div', {}, h('h3', {}, `Select ${plural} to compare`),
      h('div', { class: 'grid2 artifact-selectors' }, SIDES.map((side) => h('label', { class: 'file-sheet' }, h('span', {}, role(side)),
        h('select', { 'aria-label': `${role(side)} ${noun}`, onchange: (e) => { sources[side].selected = e.target.value; } },
          h('option', { value: '', selected: !sources[side].selected }, `(No ${noun} / missing on this side)`),
          sources[side].items.map((item) => h('option', { value: item.id, selected: item.id === sources[side].selected },
            `${item.name}${item.folder ? ` [${item.folder}]` : ''}`)))))),
      h('div', { class: 'connection-actions' }, selectionButton));
  }
  function recordResult(record) { return record.status === 'ambiguous' ? undefined : results.get(pairKey(record.A, record.B)); }
  async function expandRecord(record, control, container, refreshStatus) {
    if (comparing) return;
    if (!container.hidden) { container.hidden = true; container.replaceChildren(); control.textContent = showContent; return; }
    const selected = { A: record.A, B: record.B };
    if (record.status === 'ambiguous') return;
    const snapshot = version;
    comparing = true; renderConnections(); control.disabled = true; container.hidden = false;
    container.replaceChildren(loading(`Loading Source and Target ${noun} definitions...`));
    try {
      const result = await readPair(record.A, record.B);
      if (snapshot !== version) return;
      results.set(pairKey(record.A, record.B), { status: result.status });
      renderDiff(result, selected, container);
      control.textContent = hideContent;
    } catch (e) {
      results.set(pairKey(record.A, record.B), { status: 'error', error: e.message });
      container.replaceChildren(comparisonError(e.message, true));
      control.textContent = hideContent;
    } finally { comparing = false; control.disabled = false; refreshStatus(); renderConnections(); }
  }
  function renderInventory() {
    const root = el('Results'), s = inventory.summary;
    root.hidden = false;
    const body = h('tbody'), pager = h('div', { class: 'runrow' }), summary = h('div', { class: 'summary-cards' });
    const search = h('input', { type: 'search', class: 'wide-search', placeholder: `Search ${noun} name or folder...`, 'aria-label': `Search ${plural}` });
    const filter = h('select', { 'aria-label': `${pipeline ? 'Pipeline' : 'Notebook'} comparison status` }, h('option', { value: 'all' }, 'All statuses'),
      Object.entries(labels).map(([value, text]) => h('option', { value }, text)));
    const selector = h('div', {}, selections());
    const progress = {
      status: h('p', { role: 'status', 'aria-live': 'polite' }),
      meter: h('progress', { max: 1, value: 0, 'aria-label': `${noun} comparison completion` }),
      percent: h('strong', {}, '0%'), elapsed: h('span', { class: 'muted' }),
      spinner: h('span', { class: 'comparison-spinner', 'aria-hidden': true }),
    };
    progress.element = h('div', { class: 'comparison-progress', hidden: true },
      h('div', { class: 'comparison-progress-heading' }, progress.spinner, progress.status, progress.percent),
      progress.meter, progress.elapsed);
    const all = h('button', { onclick: () => compareAll(all, progress) }, 'Compare all matched content');
    const nextBatch = h('button', { onclick: () => compareAll(nextBatch, progress, true) }, 'Compare next 10');
    const cancel = h('button', { disabled: true, onclick: () => {
      cancelled = true; cancel.disabled = true;
      progress.status.textContent = 'Cancelling - waiting for the active batch to finish. No further batches will start.';
    }, 'aria-label': `Cancel ${noun} content comparisons` }, 'Cancel content comparisons');
    let actionButtons = [];
    updateInventoryControls = () => {
      const matched = inventory?.records.filter((record) => record.status === 'present') || [];
      all.disabled = comparing || !matched.length;
      nextBatch.disabled = comparing || !matched.some((record) => !recordResult(record));
      cancel.disabled = !bulkRunning || cancelled;
      if (selectionButton) selectionButton.disabled = comparing;
      for (const { button, unavailable } of actionButtons) button.disabled = comparing || unavailable;
    };
    let page = 0;
    const status = (record) => active.has(pairKey(record.A, record.B)) ? 'comparing' :
      queued.has(pairKey(record.A, record.B)) ? 'queued' : recordResult(record)?.status || record.status;
    const statusLabel = (record) => status(record) === 'comparing' ? 'Comparing definitions...' :
      status(record) === 'queued' ? 'Queued for comparison' : labels[status(record)];
    function refreshSummary() {
      const counts = { identical: 0, changed: 0, error: 0 };
      for (const record of inventory.records) if (Object.hasOwn(counts, status(record))) counts[status(record)]++;
      summary.replaceChildren(...[
        [`Source ${plural}`, s.totalA], [`Target ${plural}`, s.totalB], ['Matched names', s.present],
        ['Missing in Source', s.missingA], ['Missing in Target', s.missingB], ['Duplicate names', s.ambiguous],
        [labels.identical, counts.identical], [labels.changed, counts.changed], ['Failed', counts.error],
      ].map(([title, value]) => h('div', { class: 'summary-card' }, h('strong', {}, value), h('span', {}, title))));
    }
    function rows() {
      const records = inventory.records.filter((record) => `${record.name} ${record.choices.A.map((item) => item.folder || item.path || '').join(' ')} ${record.choices.B.map((item) => item.folder || item.path || '').join(' ')}`.toLowerCase().includes(search.value.toLowerCase()) &&
        (filter.value === 'all' || status(record) === filter.value));
      const pages = Math.max(1, Math.ceil(records.length / 50));
      page = Math.min(page, pages - 1);
      actionButtons = [];
      body.replaceChildren(...records.slice(page * 50, (page + 1) * 50).flatMap((record) => {
        const detail = h('div', { hidden: true });
        const badge = h('span', { class: `comparison-status status-${status(record)}` }, statusLabel(record));
        const statusCell = h('td', {}, badge,
          !['queued', 'comparing'].includes(status(record)) && recordResult(record)?.error ? comparisonError(recordResult(record).error) : null);
        const open = h('button', { disabled: record.status === 'ambiguous', onclick: () => expandRecord(record, open, detail, () => {
          badge.className = `comparison-status status-${status(record)}`; badge.textContent = labels[status(record)];
          statusCell.replaceChildren(badge, ...(recordResult(record)?.error ?
            [comparisonError(recordResult(record).error)] : []));
          refreshSummary();
        }) }, showContent);
        actionButtons.push({ button: open, unavailable: record.status === 'ambiguous' });
        const select = h('button', { onclick: () => {
          for (const side of SIDES) sources[side].selected = record[side]?.id || '';
          selector.replaceChildren(selections()); selector.scrollIntoView({ block: 'nearest' });
        } }, record.status === 'ambiguous' ? 'Choose pair manually' : 'Select this pair');
        actionButtons.push({ button: select, unavailable: false });
        return [h('tr', {},
        h('th', { scope: 'row' }, record.name),
        ...SIDES.map((side) => h('td', {}, record.choices[side].length ? record.choices[side].map((item) => item.folder || '(workspace root)').join('; ') : 'Missing')),
        statusCell,
        h('td', {}, h('div', { class: 'artifact-actions' }, open, select))),
        h('tr', {}, h('td', { colSpan: 5 }, detail))];
      }));
      pager.replaceChildren(h('button', { disabled: page === 0, onclick: () => { page--; rows(); } }, 'Previous'),
        h('span', {}, `${records.length} ${plural} - page ${page + 1} of ${pages}`),
        h('button', { disabled: page + 1 >= pages, onclick: () => { page++; rows(); } }, 'Next'));
      refreshSummary();
      updateInventoryControls();
    }
    updateRows = rows;
    search.addEventListener('input', () => { page = 0; rows(); });
    filter.addEventListener('change', () => { page = 0; rows(); });
    root.replaceChildren(h('h2', {}, `${name('A')} vs ${name('B')}`), summary,
      h('p', { class: 'muted' }, `Match by exact ${noun} name, regardless of folder differences. Duplicate names require manual pairing. Content status is set after comparison; presence alone does not mean identical. Compare all matched content reads each definition and may take several minutes.`),
      h('div', { class: 'runrow' }, search, filter, nextBatch, all,
        cancel),
      progress.element, h('div', { class: 'file-scroll' }, h('table', { class: 'file-table' },
        h('thead', {}, h('tr', {}, [`${pipeline ? 'Pipeline' : 'Notebook'} name`, 'Source folder', 'Target folder', 'Content status', 'Action'].map((title) => h('th', {}, title)))), body)),
      pager, selector);
    rows();
  }
  async function readPair(a, b) {
    const documents = await Promise.all([a, b].map((item, i) => {
      if (!item) return Promise.resolve(null);
      const source = sources[SIDES[i]];
      if (source.kind === 'upload') {
        const uploaded = source.documents.find((entry) => entry.id === item.id);
        if (!uploaded) throw new Error('Uploaded notebook is unavailable. Upload the files again.');
        return Promise.resolve(uploaded.document);
      }
      return api(`${endpoint}/read`, { source: connection(source), id: item.id, ...(!pipeline ? { resolveLakehouses: true } : {}) });
    }));
    return api(`${endpoint}/compare`, { a: documents[0], b: documents[1] });
  }
  async function compareAll(control, progress, nextOnly = false) {
    if (comparing) return;
    const snapshot = version;
    const matched = inventory.records.filter((record) => record.status === 'present' && (!nextOnly || !recordResult(record)));
    const records = nextOnly ? matched.slice(0, 10) : matched;
    comparing = true; bulkRunning = true; cancelled = false;
    records.forEach((record) => queued.add(pairKey(record.A, record.B)));
    progress.element.hidden = false; progress.meter.max = Math.max(1, records.length); progress.meter.value = 0;
    progress.spinner.hidden = false; el('Results').setAttribute('aria-busy', 'true');
    renderConnections(); updateRows();
    let completed = 0, failed = 0;
    const started = Date.now(), streamErrors = [];
    let batchNumber = 0;
    function paint() {
      progress.meter.value = completed;
      progress.percent.textContent = `${records.length ? Math.floor(completed / records.length * 100) : 0}%`;
      progress.elapsed.textContent = `Elapsed: ${Math.floor((Date.now() - started) / 1000)}s. Progress counts completed notebook/pipeline pairs, not downloaded bytes.`;
      progress.status.textContent = `${cancelled ? 'Cancelling - waiting for the active batch. ' : 'Comparing. '}${completed} of ${records.length} completed; ` +
        `batch ${batchNumber} of ${Math.ceil(records.length / 10)}; ${active.size} loading, ${queued.size} queued; ${failed} failed.`;
    }
    paint();
    const timer = setInterval(paint, 1000);
    el('Error').textContent = '';
    try {
      for (let offset = 0; offset < records.length; offset += 10) {
        if (cancelled || snapshot !== version) break;
        const batch = records.slice(offset, offset + 10);
        batchNumber = Math.floor(offset / 10) + 1; paint();
        const keys = new Set(batch.map((record) => pairKey(record.A, record.B))), delivered = new Set();
        try {
          const response = await apiStream(`${endpoint}/compare-batch`, { A: connection(sources.A, batch.map((record) => record.A.id)),
            B: connection(sources.B, batch.map((record) => record.B.id)),
            pairs: batch.map((record) => ({ A: record.A.id, B: record.B.id })) }, (event) => {
              if (snapshot !== version) return;
              const key = pairKey({ id: event.A }, { id: event.B });
              if (!keys.has(key) || delivered.has(key)) throw new Error('Invalid live comparison progress.');
              queued.delete(key);
              if (event.type === 'started') active.add(key);
              else {
                if (!['identical', 'changed', 'error'].includes(event.status)) throw new Error('Invalid live comparison status.');
                delivered.add(key); active.delete(key); completed++;
                results.set(key, { status: event.status, error: event.error });
                if (event.status === 'error') failed++;
              }
              paint(); updateRows();
            });
          if (snapshot !== version) break;
          if (response.results.length !== batch.length || delivered.size !== batch.length)
            throw new Error('Live progress did not confirm every comparison result.');
        } catch (e) {
          streamErrors.push(e.message);
          for (const record of batch) {
            const key = pairKey(record.A, record.B);
            if (delivered.has(key)) continue;
            failed++; queued.delete(key); active.delete(key);
            results.set(key, { status: 'error', error: e.message });
          }
          paint(); updateRows();
          break;
        }
        paint(); updateRows();
      }
      progress.status.textContent = `${cancelled ? 'Cancelled. ' : ''}${streamErrors.length ? 'Progress connection failed. ' : ''}` +
        `${completed} of ${records.length} matched definitions compared; ${failed} failed.`;
      if (failed || streamErrors.length) {
        const error = records.map(recordResult).find((result) => result?.error && SetupHelp.explain(result.error))?.error || streamErrors[0];
        el('Error').replaceChildren(h('p', {}, failed ? `${failed} ${noun} comparisons failed. Failed items are not classified as in sync.` :
          'Results were received, but live progress could not confirm completion.'),
          error ? comparisonError(error, true) : null);
      }
    } finally {
      clearInterval(timer); queued.clear(); active.clear(); progress.spinner.hidden = true;
      el('Results').setAttribute('aria-busy', 'false');
      comparing = false; bulkRunning = false; updateRows(); renderConnections();
    }
  }
  async function compareSelected(control) {
    if (comparing) return;
    const selected = Object.fromEntries(SIDES.map((side) => [side, sources[side].items.find((item) => item.id === sources[side].selected) || null]));
    if (!selected.A && !selected.B) { el('Error').textContent = `Select at least one ${noun}.`; return; }
    const snapshot = version;
    comparing = true; control.disabled = true; renderConnections(); el('Error').textContent = '';
    const target = el('Diff');
    target.hidden = false; target.replaceChildren(loading(`Loading Source and Target ${noun} definitions...`));
    try {
      const result = await readPair(selected.A, selected.B);
      if (snapshot !== version) return;
      results.set(pairKey(selected.A, selected.B), { status: result.status }); updateRows();
      renderDiff(result, selected, target);
    } catch (e) {
      target.replaceChildren(comparisonError(e.message, true));
      el('Error').textContent = `${pipeline ? 'Pipeline' : 'Notebook'} comparison failed. See the details below.`;
      results.set(pairKey(selected.A, selected.B), { status: 'error', error: e.message }); updateRows();
    } finally { comparing = false; control.disabled = false; renderConnections(); }
  }
  function renderDiff(result, selected, target) {
    const changes = [], details = [];
    const list = h('div', { class: 'artifact-diff' });
    const showSame = h('input', { type: 'checkbox', checked: result.status === 'identical' });
    const view = pipeline ? null : h('select', { 'aria-label': 'Notebook view' },
      h('option', { value: 'changes' }, 'Changed cells'), h('option', { value: 'whole' }, 'Whole notebook'));
    let current = -1;
    result.cells.forEach((cell, cellIndex) => {
      const code = h('div', { class: 'cell-code-grid' });
      const rowTargets = [];
      let rendered = false;
      function renderCode() {
        if (rendered) return;
        rendered = true;
        for (const row of cell.rows) {
          const changed = row.A?.change || row.B?.change;
          const pair = h('div', { class: `diff-line-pair${changed ? ' is-changed' : ''}`, tabindex: changed ? -1 : undefined },
            ...SIDES.map((side) => h('div', { class: `diff-code-line${row[side]?.change ? ` diff-${row[side].change}` : ''}` },
              h('span', { class: 'notebook-line-number' }, row[side]?.number ?? ''),
              h('code', {}, row[side]?.text.replace(/\n$/, '') || ' '))));
          rowTargets.push(pair); code.append(pair);
        }
      }
      const titles = [
        `${pipeline ? 'Definition' : 'Source cell'} ${cell.sourceCell?.number ?? '(missing)'}${pipeline ? '' : ` (${cell.sourceCell?.type || '-'})`}`,
        `${pipeline ? 'Target definition' : 'Target cell'} ${cell.targetCell?.number ?? '(missing)'}${pipeline ? '' : ` (${cell.targetCell?.type || '-'})`}`,
      ];
      const detail = h('details', { class: `diff-cell status-${cell.status}`, hidden: cell.status === 'identical' && !showSame.checked,
        ontoggle: () => { if (detail.open) renderCode(); } },
        h('summary', {}, `${titles.join(' / ')} - ${labels[cell.status]}`), code);
      details.push({ element: detail, status: cell.status, renderCode, rowTargets });
      const cellChanges = cell.rows.map((row, rowIndex) => ({ row, rowIndex })).filter(({ row }) => row.A?.change || row.B?.change);
      if (cell.status !== 'identical' && !cellChanges.length) changes.push({ cellIndex, rowIndex: -1, title: titles.join(' / ') });
      for (const { row, rowIndex } of cellChanges) changes.push({ cellIndex, rowIndex,
        title: `${titles.join(' / ')}: Source line ${row.A?.number ?? '-'}, Target line ${row.B?.number ?? '-'}` });
      list.append(detail);
    });
    const navigation = h('select', { 'aria-label': `${pipeline ? 'Pipeline' : 'Notebook'} changed cell and line`, onchange: (e) => jump(Number(e.target.value)) },
      h('option', { value: '-1' }, `${changes.length} changed locations`),
      changes.map((change, i) => h('option', { value: String(i) }, change.title)));
    function jump(index) {
      if (!changes.length) return;
      current = (index + changes.length) % changes.length;
      navigation.value = String(current);
      const change = changes[current], entry = details[change.cellIndex];
      entry.element.hidden = false; entry.element.open = true; entry.renderCode();
      const line = entry.rowTargets[change.rowIndex] || entry.element;
      line.scrollIntoView({ block: 'center', behavior: 'smooth' }); line.focus({ preventScroll: true });
    }
    function applyView() {
      const whole = view?.value === 'whole';
      list.className = `artifact-diff${whole ? ' whole-notebook' : ''}`;
      showSame.disabled = whole;
      for (const detail of details) {
        if (detail.status === 'identical') detail.element.hidden = !whole && !showSame.checked;
        if (whole) { detail.element.open = true; detail.renderCode(); }
      }
    }
    showSame.addEventListener('change', applyView);
    if (view) view.addEventListener('change', applyView);
    function lakehouseInfo(side) {
      const references = result.lakehouses?.[side] || [];
      return h('section', {}, h('h4', {}, `${role(side)} lakehouses`),
        !selected[side] ? h('p', { class: 'muted' }, 'Notebook missing on this side.') :
          !references.length ? h('p', { class: 'muted' }, 'No lakehouse association recorded in this notebook.') :
            references.map((reference) => h('div', { class: 'lakehouse-info' },
              h('p', {}, h('strong', {}, reference.isDefault ? 'Default lakehouse' : 'Attached lakehouse')),
              h('p', {}, 'Lakehouse Name: ', reference.name || 'Unavailable - name not included in notebook metadata'),
              h('p', {}, 'Lakehouse ID: ', h('code', {}, reference.id)),
              reference.workspaceId ? h('p', {}, 'Workspace ID: ', h('code', {}, reference.workspaceId)) : null,
              reference.nameError ? h('p', { class: 'mapping-error', role: 'alert' }, `Name lookup failed: ${reference.nameError}`) : null)));
    }
    function notebookComparison() {
      const summary = result.notebookSummary;
      const rows = result.notebooks.map((notebook) => h('tr', {},
        h('th', { scope: 'row' }, notebook.name),
        h('td', {}, notebook.status === 'missingA' ? 'Missing' : 'Present'),
        h('td', {}, notebook.status === 'missingB' ? 'Missing' : 'Present'),
        h('td', {}, h('span', { class: `comparison-status status-${notebook.status}` }, labels[notebook.status]))));
      return h('section', {},
        h('h3', {}, 'Notebook activity synchronization'),
        h('p', { class: `comparison-status status-${result.notebookStatus}`, role: 'status' },
          `Notebook activities: ${result.notebookStatus === 'changed' ? 'Not in sync' : labels[result.notebookStatus]}. ` +
          `Source: ${summary.totalA}; Target: ${summary.totalB}; in both: ${summary.identical}; ` +
          `missing in Source: ${summary.missingA}; missing in Target: ${summary.missingB}.`),
        h('p', { class: 'muted' }, 'Notebook activities are matched by exact activity name only. Notebook IDs, workspace IDs, timeout and policy settings do not affect this synchronization status. Nested notebook activities are included.'),
        !result.notebooks.length ? h('p', {}, 'No notebook activities are configured in either available pipeline definition.') :
          h('div', { class: 'file-scroll' }, h('table', { class: 'file-table', 'aria-label': 'Pipeline notebook activity comparison' },
            h('thead', {}, h('tr', {}, ['Notebook activity', 'Source', 'Target', 'Synchronization status'].map((title) => h('th', {}, title)))),
            h('tbody', {}, rows))));
    }
    target.replaceChildren(h('h2', {}, `${pipeline ? 'Pipeline definition' : 'Notebook cell and line'} comparison`),
      h('p', { class: `comparison-status status-${pipeline ? result.definitionStatus : result.status}`, role: 'status' },
        `${pipeline ? 'Whole pipeline definition' : 'Whole notebook source'}: ${labels[pipeline ? result.definitionStatus : result.status]}. ${result.changedCells} changed/missing ${pipeline ? 'definitions' : 'cells'}; ${result.removed} removed/updated Source lines; ${result.added} added/updated Target lines.`),
      h('div', { class: 'grid2 comparison-titles' }, ...SIDES.map((side) => h('section', {},
        h('h3', {}, `${selected[side]?.name || `(missing ${noun})`} - ${role(side)}`),
        h('p', { class: 'muted' }, selected[side]?.folder || '(workspace root)')))),
      ...(!pipeline ? [h('div', { class: 'grid2 lakehouse-comparison' }, ...SIDES.map(lakehouseInfo)),
        h('p', { class: 'muted' }, 'Lakehouse associations are informational and do not change the code sync status. Offline names come from the file metadata; unavailable Fabric names require lakehouse read permissions.')] : []),
      h('p', { class: 'muted' }, pipeline ?
        'Definitions are compared with JSON object keys sorted; all activity settings, dependencies, parameters and reference IDs are retained. No pipeline is run. Array order remains significant in the JSON diff; activity rows match names within each parent/branch.' :
        'Compares all cell source text and cell types, excluding outputs and execution metadata. Source/Target cells are aligned; line numbers restart within each original cell. Red: removed Source lines. Green: added Target lines.'),
      ...(pipeline && result.notebooks ? [notebookComparison()] : []),
      h('div', { class: 'runrow' }, h('button', { disabled: !changes.length, onclick: () => jump(current - 1) }, 'Previous change'),
        h('button', { disabled: !changes.length, onclick: () => jump(current + 1) }, 'Next change'), navigation,
        view ? h('label', {}, 'View ', view) : null,
        h('label', {}, showSame, ' Show identical cells')), list);
    if (changes.length) jump(0);
    else if (details.length) { details[0].element.open = true; details[0].renderCode(); }
  }
  button.addEventListener('click', async () => {
    if (comparing) return;
    comparing = true; renderConnections(); el('Error').textContent = '';
    try {
      inventory = await api(`${endpoint}/inventory`, { A: sources.A.items, B: sources.B.items });
      renderInventory();
    } catch (e) { el('Error').textContent = e.message; }
    finally { comparing = false; renderConnections(); }
  });
  if (typeof window !== 'undefined') window.addEventListener('validationSimulator.reset', () => {
    version++;
    inventory = null;
    comparing = false;
    bulkRunning = false;
    cancelled = true;
    results.clear();
    queued.clear();
    active.clear();
    for (const side of SIDES) {
      Object.assign(sources[side], {
        kind: 'fabric', workspace: '', resolvedWorkspace: '', folder: '', token: '',
        items: null, documents: [], folders: null, busy: false, action: '', error: '', selected: '',
      });
    }
    el('Results').hidden = true;
    el('Results').replaceChildren();
    el('Diff').hidden = true;
    el('Diff').replaceChildren();
    el('Error').textContent = '';
    renderConnections();
  });
  renderConnections();
}
initDefinitionComparison('notebook', 'notebook');
initDefinitionComparison('pipeline', 'pipeline');
