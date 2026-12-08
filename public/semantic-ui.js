'use strict';
(() => {
  const sources = Object.fromEntries(SIDES.map((side) => [side, {
    server: '', catalog: '', token: '', model: null, mode: '', busy: false, error: '', catalogs: [], label: '',
  }]));
  let result = null, page = 0, search = '', status = 'all';
  const diffs = new Map();
  let structure = null, structureFilter = { text: '', type: 'all', status: 'all', page: 0 };
  const FIELD_LABELS = { dataType: 'data type', isKey: 'key flag', hidden: 'hidden', calculated: 'calculated', active: 'active',
    crossFilter: 'cross-filter', fromCardinality: 'from cardinality', toCardinality: 'to cardinality' };
  const name = (side) => ModelCompare.sideName(sources[side].model?.name || sources[side].catalog.trim() || sources[side].label, side);
  const label = (text) => text.replace(/Model ([12])/g, (_, n) => (n === '1' ? name('A') : name('B')));
  function invalidate() {
    result = null; diffs.clear();
    structure = null;
    $('#semanticResults').hidden = true; $('#semanticResults').replaceChildren();
    $('#semanticError').textContent = '';
  }
  function resetAll() {
    for (const side of SIDES) {
      Object.assign(sources[side], {
        server: '', catalog: '', token: '', model: null, mode: '', busy: false,
        error: '', catalogs: [], label: '',
      });
    }
    result = null;
    diffs.clear();
    page = 0;
    search = '';
    status = 'all';
    structure = null;
    structureFilter = { text: '', type: 'all', status: 'all', page: 0 };
    $('#semanticResults').hidden = true;
    $('#semanticResults').replaceChildren();
    $('#semanticError').textContent = '';
    renderConnections();
  }
  if (typeof window !== 'undefined') window.addEventListener('validationSimulator.reset', resetAll);
  function readiness() {
    $('#btnCompareModels').disabled = SIDES.some((s) => !sources[s].model || sources[s].busy);
  }
  function renderConnections() {
    ConnectionCards.clear($('#semanticConnections'));
    $('#semanticConnections').replaceChildren(...SIDES.map((side) => {
      const h = ConnectionCards.element;
      const source = sources[side], locked = !!source.model || source.busy;
      const ready = !!source.server.trim() && !!source.catalog.trim();
      const input = (key, title, type = 'text') => h('label', { class: 'row' }, title,
        h('input', { type, value: source[key], disabled: locked, autocomplete: key === 'token' ? 'off' : undefined,
          list: key === 'catalog' ? `semantic-cat-${side}` : undefined,
          'aria-label': `${name(side)} ${title}`, oninput: (e) => {
            source[key] = e.target.value;
            if (key === 'server') source.catalogs = [];
            const hasModel = !!source.server.trim() && !!source.catalog.trim();
            $(`#semantic-connect-${side}`).disabled = locked || !hasModel;
            $(`#semantic-load-${side}`).disabled = source.busy || !hasModel || source.mode === 'BIM file';
            $(`#semantic-find-${side}`).disabled = locked || !source.server.trim();
          }, onchange: key === 'server' ? () => { if (source.server.trim()) load(side, 'catalogs'); } : undefined }));
      const saved = savedConnections();
      const fieldset = h('fieldset', { class: 'file-controls model-connection-body', disabled: source.busy },
        saved.length ? h('label', { class: 'row' }, 'Saved', h('select', { disabled: locked,
          'aria-label': `${name(side)} saved connections`, onchange: (e) => {
            const entry = saved[Number(e.target.value)];
            if (e.target.value === '' || !entry) return;
            source.server = entry.server; source.catalog = entry.catalog || ''; source.catalogs = []; source.error = '';
            load(side, source.catalog.trim() ? 'live' : 'catalogs');
          } }, h('option', { value: '' }, 'Choose a previously used connection...'),
          saved.map((entry, i) => h('option', { value: String(i) }, `${entry.server} - ${entry.catalog || ''}`)))) : null,
        input('server', 'Server'), input('catalog', 'Database'),
        h('datalist', { id: `semantic-cat-${side}` }, source.catalogs.map((catalog) => h('option', { value: catalog }))),
        h('div', { class: 'conn-actions' },
          h('span', { class: 'muted' }, 'Read-only: model definitions and schema only.'),
          h('button', { id: `semantic-connect-${side}`, disabled: locked || !ready, class: 'primary', onclick: () => load(side, 'live') }, 'Connect to Live Server'),
          h('button', { id: `semantic-load-${side}`, disabled: source.busy || !ready || source.mode === 'BIM file', onclick: () => load(side, 'live') }, 'Load definitions')),
        h('div', { class: 'runrow' }, h('button', { id: `semantic-find-${side}`, disabled: locked || !source.server.trim(), onclick: () => load(side, 'catalogs') }, 'Find models'),
          h('button', { disabled: locked, onclick: () => usePivotConnection(side) }, `Use Pivot Validation ${side} settings`)),
        source.catalogs.length && !source.model ? h('select', { 'aria-label': `${name(side)} discovered models`,
          onchange: (e) => { source.catalog = e.target.value; renderConnections(); } },
        h('option', { value: '' }, 'Choose model...'), source.catalogs.map((catalog) =>
          h('option', { value: catalog, selected: catalog === source.catalog }, catalog))) : null,
        h('div', { class: 'conn-or' }, h('span', {}, 'or')),
        h('div', { class: 'bim-controls' },
          h('button', { disabled: locked, onclick: () => $(`#semantic-bim-${side}`).click() }, 'Connect BIM File'),
          h('input', { id: `semantic-bim-${side}`, hidden: true, type: 'file', accept: '.bim,application/json', disabled: locked, 'aria-label': `${name(side)} BIM file`,
            onchange: (e) => { load(side, 'bim', e.target.files[0]); e.target.value = ''; } }),
          h('span', { class: 'muted' }, 'Compare .bim definitions without a live server.')),
        h('details', {}, h('summary', {}, 'Advanced: sign-in / token'), input('token', 'Access token', 'password')),
        h('div', { class: `status${source.error ? ' fail' : source.model ? ' ok' : ''}`, role: 'status' },
          source.busy ? 'Loading metadata...' : source.model ?
          h('span', { class: 'chip connected ok' }, `Connected - ${name(side)} (${source.mode}), ${source.model.measures.length} measures, ${source.model.tables.length} tables, ${source.model.relationships.length} relationships`) : 'Not connected',
        source.model ? h('button', { class: 'disconnect', onclick: () => {
          source.model = null; source.mode = ''; source.token = ''; source.error = ''; invalidate(); renderConnections();
        } }, 'Disconnect') : null),
        source.error ? h('div', { role: 'alert' },
          SetupHelp.explain(source.error) ? ConnectionCards.help(SetupHelp.explain(source.error), source.error) :
            h('div', { class: 'mapping-error' }, source.error)) : null);
      return ConnectionCards.mount({ class: `conn side${side}${source.model ? ' active' : ''}` },
        modelConnectionHeader(side, h('input', { class: 'conn-name', value: name(side).replace(/ - (Source|Target)$/, ''),
          readOnly: !!source.catalog.trim() || !!source.model, disabled: source.busy,
          oninput: (e) => { source.label = e.target.value; },
          'aria-label': `${name(side)} display name` }), h), fieldset);
    }));
    readiness();
  }
  function usePivotConnection(side) {
    const source = sources[side], pivot = state.sides[side], conn = connOf(side);
    source.server = conn.server; source.catalog = conn.catalog; source.token = conn.token || '';
    source.catalogs = []; source.error = '';
    if (!source.server.trim()) { renderConnections(); return; }
    if (pivot.connected && pivot.schema && !pivot.bim && conn.catalog && !isDemoServer(conn.server)) {
      source.catalogs = [...pivot.catalogs];
      return load(side, 'live');
    }
    return load(side, 'catalogs');
  }
  async function load(side, method, file) {
    const source = sources[side];
    if (source.busy || method === 'bim' && !file) return;
    source.busy = true; source.error = ''; renderConnections();
    try {
      let model;
      if (method === 'bim') {
        if (file.size > 25 * 1024 * 1024) throw new Error('BIM file exceeds 25 MB.');
        model = ModelCompare.parseBim(JSON.parse(await file.text()), file.name);
      } else {
        const conn = serverConnection(source);
        if (!conn.server) throw new Error('Enter a server/workspace first.');
        if (method === 'catalogs') {
          const found = await connectServer(conn);
          source.catalogs = found.catalogs;
          if (!found.catalogs.length) throw new Error('No models were returned. Check permissions or enter the exact model name.');
          return;
        }
        model = ModelCompare.model(await api('/api/models/metadata', { conn }));
      }
      source.model = model; source.mode = method === 'bim' ? 'BIM file' : 'Live server';
      if (method !== 'bim') rememberConnection(side, source);
      invalidate();
    } catch (e) { source.error = e.message; }
    finally { source.busy = false; renderConnections(); }
  }
  $('#btnCompareModels').addEventListener('click', () => {
    try {
      result = ModelCompare.compare(sources.A.model, sources.B.model);
      structure = ModelCompare.compareStructure(sources.A.model, sources.B.model);
      structureFilter = { text: '', type: 'all', status: 'all', page: 0 };
      page = 0; search = ''; status = 'all'; diffs.clear();
      $('#semanticError').textContent = '';
      renderResults();
    } catch (e) { $('#semanticError').textContent = e.message; }
  });
  async function definition(record, target) {
    const snapshot = result;
    target.replaceChildren();
    const makeOriginal = () => h('div', { class: 'grid2' }, ...SIDES.map((side) =>
      h('div', {}, h('h4', {}, name(side)), h('pre', { class: 'definition-diff' }, record[side]?.expression || '(missing measure)'))));
    target.append(h('p', { class: 'muted' }, 'Loading exact changes...'), makeOriginal());
    try {
      if (!diffs.has(record.name)) {
        const changes = await Promise.all(['expression', 'description'].map((field) =>
          api('/api/models/diff', { a: record.A?.[field] || '', b: record.B?.[field] || '' })));
        if (result !== snapshot || !target.isConnected) return;
        diffs.set(record.name, changes);
      }
      const changes = diffs.get(record.name);
      const metadata = ['table', 'folder', 'formatString', 'dataType'];
      target.replaceChildren(
        h('p', { class: 'muted' }, `Red: removed from ${name('A')}. Green: added/updated in ${name('B')}. Unchanged text is not highlighted.`),
        ...['expression', 'description'].map((field, i) => h('div', {},
          h('h4', {}, field === 'expression' ? 'DAX Expression' : 'Business Description'),
          h('div', { class: 'grid2' }, ...SIDES.map((side) => h('section', {},
            h('strong', {}, name(side)),
            h('pre', { class: 'definition-diff' }, changes[i][side].map((run) =>
              h('span', { class: run.change ? `diff-${run.change}` : '' }, run.text)))))))),
        h('div', { class: 'file-scroll' }, h('table', { class: 'file-table' },
          h('thead', {}, h('tr', {}, ['Metadata', name('A'), name('B')].map((v) => h('th', {}, v)))),
          h('tbody', {}, metadata.map((field) => h('tr', {}, h('th', {}, field), ...SIDES.map((side) =>
            h('td', { class: record.changedMetadata.includes(field) ? 'file-difference' : '' },
              record[side] ? record[side][field] ?? '(unavailable)' : '(missing measure)'))))))));
    } catch (e) {
      target.replaceChildren(h('p', { class: 'mapping-error', role: 'alert' }, e.message),
        h('button', { onclick: () => definition(record, target) }, 'Retry diff'), makeOriginal(),
        h('div', { class: 'grid2' }, ...SIDES.map((side) => h('pre', { class: 'definition-diff' }, record[side]?.description || '(no description)'))));
    }
  }
  async function exportResult(button) {
    button.disabled = true;
    try {
      const response = await fetch('/api/models/export', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ A: result.A, B: result.B }) });
      if (!response.ok) throw new Error((await response.json()).error || response.statusText);
      const url = URL.createObjectURL(await response.blob());
      const link = h('a', { href: url, download: 'semantic-model-comparison.xlsx' });
      document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
      toast('Model definition comparison exported.');
    } catch (e) { $('#semanticError').textContent = `Export failed: ${e.message}`; }
    finally { button.disabled = false; }
  }
  function renderResults() {
    const root = $('#semanticResults');
    root.hidden = false;
    const summary = result.summary;
    const searchBox = h('input', { type: 'search', class: 'wide-search', value: search, 'aria-label': 'Search measures', placeholder: 'Search complete measure names...' });
    const filter = h('select', { 'aria-label': 'Measure comparison status' },
      [['all', 'All statuses'], ...Object.entries(ModelCompare.statuses)].map(([key, text]) =>
        h('option', { value: key, selected: status === key }, label(text))));
    const body = h('tbody'), table = h('table', { class: 'file-table', 'aria-label': 'Measure definition comparisons' },
      h('thead', {}, h('tr', {}, ['Measure Name', `${name('A')} Status`, `${name('B')} Status`, 'Comparison Status', 'Details'].map((v) => h('th', {}, v)))), body);
    const pagination = h('div', { class: 'runrow' });
    function renderRows() {
      const records = result.records.filter((r) => (status === 'all' || r.status === status) &&
        r.name.toLowerCase().includes(search.toLowerCase()));
      const count = 50, totalPages = Math.max(1, Math.ceil(records.length / count));
      body.replaceChildren(...records.slice(page * count, (page + 1) * count).flatMap((r) => {
        const target = h('div');
        const detailRow = h('tr', { hidden: true }, h('td', { colspan: 5, class: 'measure-details' }, target));
        const toggle = h('button', { 'aria-expanded': 'false', onclick: () => {
          detailRow.hidden = !detailRow.hidden;
          toggle.setAttribute('aria-expanded', String(!detailRow.hidden));
          toggle.textContent = detailRow.hidden ? 'Expand definitions' : 'Collapse definitions';
          if (!detailRow.hidden && !target.childNodes.length) definition(r, target);
        } }, 'Expand definitions');
        return [h('tr', {}, h('th', { scope: 'row' }, r.name),
          ...SIDES.map((side) => h('td', {}, r[side] ? `Available - ${r[side].table}` : 'Missing')),
          h('td', {}, label(ModelCompare.statuses[r.status]),
            r.formattingChanged ? h('div', { class: 'muted' }, 'DAX formatting/comments changed') : null,
            r.changedMetadata.length ? h('div', { class: 'muted' }, `Metadata: ${r.changedMetadata.join(', ')}`) : null),
          h('td', {}, toggle)), detailRow];
      }));
      pagination.replaceChildren(
        h('button', { disabled: page === 0, onclick: () => { page--; renderRows(); } }, 'Previous'),
        h('span', {}, `${records.length} measures - page ${page + 1} of ${totalPages}`),
        h('button', { disabled: page + 1 >= totalPages, onclick: () => { page++; renderRows(); } }, 'Next'));
    }
    searchBox.addEventListener('input', () => { search = searchBox.value; page = 0; renderRows(); });
    filter.addEventListener('change', () => { status = filter.value; page = 0; renderRows(); });
    root.replaceChildren(h('h2', {}, `${name('A')} vs ${name('B')}`),
      h('p', { class: 'comparison-status', role: 'status' },
        result.records.every((record) => record.status === 'identical') &&
        [...structure.tables, ...structure.columns, ...structure.relationships].every((record) => record.status === 'identical') ?
          'In sync (definition): all compared measures and model structure are identical.' :
          'Not in sync: measure definitions, metadata or model structure differ. Review the statuses below.'),
      h('div', { class: 'summary-cards' }, ...[
        [`${name('A')} measures`, summary.totalA], [`${name('B')} measures`, summary.totalB], ['Identical', summary.identical],
        ['DAX updated (including Both)', summary.daxChanged], ['Descriptions updated (including Both)', summary.descriptionChanged],
        [label('Missing in Model 1'), summary.missingA], [label('Missing in Model 2'), summary.missingB],
        ['Formatting/comments only', summary.formatting], ['Metadata only', summary.metadata],
      ].map(([title, value]) => h('div', { class: 'summary-card' }, h('strong', {}, value), h('span', {}, title)))),
      h('p', { class: 'muted' }, 'Type is compared only where available on both sides; no type is inferred. Expand to inspect original definitions. Search/status filters affect only the screen; export includes all measures.'),
      h('div', { class: 'runrow' }, searchBox, filter,
        h('button', { class: 'primary', onclick: (e) => exportResult(e.currentTarget) }, 'Export model comparison')),
      h('div', { class: 'file-scroll semantic-table' }, table), pagination, renderStructure());
    renderRows();
  }
  const structureText = (s) => ({ identical: 'Identical', changed: 'Changed', missingA: `Missing in ${name('A')}`, missingB: `Missing in ${name('B')}` })[s];
  const fieldList = (fields) => fields.map((f) => FIELD_LABELS[f] || f).join(', ');
  function structureRecords() {
    return [
      ...structure.tables.map((t) => ({ type: 'Table', name: t.name, status: t.status, details: fieldList(t.changed) })),
      ...structure.columns.map((c) => ({ type: 'Column', name: c.key, status: c.status, details: fieldList(c.changed) })),
      ...structure.relationships.map((r) => ({ type: 'Relationship', name: r.key, status: r.status, details: fieldList(r.changed) })),
    ];
  }
  function renderStructure() {
    const s = structure.summary;
    const body = h('tbody'), pager = h('div', { class: 'runrow' });
    const searchBox = h('input', { type: 'search', class: 'wide-search', value: structureFilter.text, 'aria-label': 'Search tables, columns and relationships', placeholder: 'Search table, column or relationship name...' });
    const typeSelect = h('select', { 'aria-label': 'Structure object type' },
      [['all', 'All objects'], ['Table', 'Tables'], ['Column', 'Columns'], ['Relationship', 'Relationships']].map(([v, t]) =>
        h('option', { value: v, selected: structureFilter.type === v }, t)));
    const statusSelect = h('select', { 'aria-label': 'Structure status' },
      [['all', 'All statuses'], ['identical', 'Identical'], ['changed', 'Changed'], ['missingA', `Missing in ${name('A')}`], ['missingB', `Missing in ${name('B')}`]].map(([v, t]) =>
        h('option', { value: v, selected: structureFilter.status === v }, t)));
    function rows() {
      const query = structureFilter.text.toLowerCase();
      const records = structureRecords().filter((r) => (structureFilter.type === 'all' || r.type === structureFilter.type) &&
        (structureFilter.status === 'all' || r.status === structureFilter.status) && r.name.toLowerCase().includes(query));
      const count = 50, totalPages = Math.max(1, Math.ceil(records.length / count));
      structureFilter.page = Math.min(structureFilter.page, totalPages - 1);
      body.replaceChildren(...records.slice(structureFilter.page * count, (structureFilter.page + 1) * count).map((r) =>
        h('tr', {}, h('td', {}, r.type), h('th', { scope: 'row' }, r.name), h('td', {}, structureText(r.status)), h('td', {}, r.details || '-'))));
      pager.replaceChildren(
        h('button', { disabled: structureFilter.page === 0, onclick: () => { structureFilter.page--; rows(); } }, 'Previous'),
        h('span', {}, `${records.length.toLocaleString()} objects - page ${structureFilter.page + 1} of ${totalPages}`),
        h('button', { disabled: structureFilter.page + 1 >= totalPages, onclick: () => { structureFilter.page++; rows(); } }, 'Next'));
    }
    searchBox.addEventListener('input', () => { structureFilter.text = searchBox.value; structureFilter.page = 0; rows(); });
    typeSelect.addEventListener('change', () => { structureFilter.type = typeSelect.value; structureFilter.page = 0; rows(); });
    statusSelect.addEventListener('change', () => { structureFilter.status = statusSelect.value; structureFilter.page = 0; rows(); });
    rows();
    const cards = [
      [`${name('A')} tables`, s.tablesA], [`${name('B')} tables`, s.tablesB],
      ['Tables changed', s.tables.changed], ['Columns changed', s.columns.changed],
      ['Relationships identical', s.relationships.identical], ['Relationships changed', s.relationships.changed],
      ['Relationships missing', s.relationships.missingA + s.relationships.missingB],
    ];
    return h('section', { class: 'structure-section', 'aria-label': 'Model structure' },
      h('h3', {}, 'Model structure'),
      h('div', { class: 'summary-cards' }, ...cards.map(([title, value]) => h('div', { class: 'summary-card' }, h('strong', {}, value), h('span', {}, title)))),
      h('p', { class: 'muted' }, 'Tables, columns and relationships are matched by exact name. Calculated column DAX is not compared here; measure DAX is in the table above.'),
      h('h4', {}, 'Structure comparison'),
      h('div', { class: 'runrow' }, searchBox, typeSelect, statusSelect),
      h('div', { class: 'file-scroll semantic-table' }, h('table', { class: 'file-table', 'aria-label': 'Structure comparison' },
        h('thead', {}, h('tr', {}, ['Type', 'Object', 'Status', 'Details'].map((v) => h('th', {}, v)))), body)),
      pager);
  }
  renderConnections();
})();
