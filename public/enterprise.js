'use strict';

// The existing local workflow stays in charge when an organization session is absent.
const enterprise = globalThis.validationSimulatorEnterprise = {};
(function () {
  const root = $('#enterpriseConnections');
  if (!root) return;
  const profilePath = '/api/identity/profile';
  const discovery = '/api/v1/discovery';
  const connections = '/api/v1/connections';
  const message = h('p', { role: 'status', class: 'muted' });
  const consent = h('div');
  const provider = h('select', { 'aria-label': 'Workspace provider' },
    h('option', { value: 'power-bi' }, 'Power BI'), h('option', { value: 'fabric' }, 'Fabric'));
  const workspaces = h('select', { 'aria-label': 'Workspace' });
  const models = h('select', { 'aria-label': 'Semantic model' });
  const saved = h('select', { 'aria-label': 'Saved connections' });
  const otherItems = h('div', { class: 'muted' });
  let savedRows = [];
  let selection = 0;
  let savedSelection = '';

  async function request(path, options = {}) {
    const res = await fetch(path, { redirect: 'manual', ...options, headers: apiHeaders({ Accept: 'application/json' }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.type === 'opaqueredirect' || res.status === 401) throw new Error('Your session expired. Sign in again.');
      if (res.status === 403) throw new Error('Microsoft or the application denied access.');
      if (res.status === 409 && /^\/oauth2\/authorization\/(?:fabric|power-bi)$/.test(data.authorizationUrl || '')) {
        consent.append(h('a', { href: data.authorizationUrl }, data.authorizationUrl.endsWith('/fabric') ? 'Authorize Fabric' : 'Authorize Power BI'), ' ');
      }
      throw new Error(data.error || res.statusText || 'Request failed.');
    }
    return data;
  }

  function options(control, entries, placeholder, label) {
    control.replaceChildren(h('option', { value: '' }, placeholder),
      ...entries.map((entry) => h('option', { value: entry.id }, label(entry))));
  }

  async function loadWorkspaces(wanted = '') {
    const revision = ++selection;
    savedSelection = '';
    options(workspaces, [], 'Choose a workspace', () => '');
    options(models, [], 'Choose a model', () => '');
    otherItems.textContent = '';
    const selectedProvider = provider.value;
    const rows = await request(`${discovery}/${selectedProvider}/workspaces`);
    if (revision !== selection) return;
    options(workspaces, rows, 'Choose a workspace', (entry) => entry.displayName || entry.name);
    if (rows.some((entry) => entry.id === wanted)) workspaces.value = wanted;
  }

  async function loadModels(wanted = '') {
    const revision = ++selection;
    options(models, [], 'Choose a model', () => '');
    otherItems.textContent = '';
    if (!workspaces.value) return;
    const selectedProvider = provider.value;
    const path = `${discovery}/${selectedProvider}/workspaces/${encodeURIComponent(workspaces.value)}`;
    if (selectedProvider === 'power-bi') {
      const rows = await request(`${path}/models`);
      if (revision !== selection) return;
      options(models, rows, 'Choose a model', (entry) => entry.name);
      if (rows.some((entry) => entry.id === wanted)) models.value = wanted;
    } else {
      const [semantic, notebooks, pipelines] = await Promise.allSettled([
        request(`${path}/items/SemanticModel`), request(`${path}/items/Notebook`), request(`${path}/items/DataPipeline`),
      ]);
      if (revision !== selection) return;
      const rows = semantic.status === 'fulfilled' ? semantic.value : [];
      options(models, rows, 'Choose a model', (entry) => entry.displayName);
      if (rows.some((entry) => entry.id === wanted)) models.value = wanted;
      otherItems.replaceChildren(...[[notebooks, 'Notebooks'], [pipelines, 'Pipelines']].map(([result, title]) =>
        h('details', {}, h('summary', {}, title), result.status === 'fulfilled'
          ? h('ul', {}, ...result.value.map((item) => h('li', {}, item.displayName)))
          : h('p', {}, result.reason.message))));
    }
  }

  async function loadSaved() {
    savedRows = await request(connections);
    options(saved, savedRows, 'Choose a saved connection', (entry) => entry.displayName);
  }

  const selectedModel = () => models.selectedOptions[0]?.textContent;
  const post = (path, input) => request(path, { method: 'POST', body: JSON.stringify(input) });
  const act = (fn) => async () => {
    message.textContent = '';
    consent.replaceChildren();
    try { await fn(); } catch (failure) { message.textContent = failure.message; }
  };

  provider.addEventListener('change', act(() => loadWorkspaces()));
  workspaces.addEventListener('change', act(() => { savedSelection = ''; return loadModels(); }));
  models.addEventListener('change', () => { savedSelection = ''; });
  saved.addEventListener('change', act(async () => {
    const entry = savedRows.find((row) => row.id === saved.value);
    if (!entry) return;
    provider.value = entry.provider === 'POWER_BI' ? 'power-bi' : 'fabric';
    await loadWorkspaces(entry.workspaceId);
    if (workspaces.value !== entry.workspaceId) throw new Error('The saved workspace is no longer available.');
    await loadModels(entry.semanticModelId);
    if (entry.semanticModelId && models.value !== entry.semanticModelId) throw new Error('The saved model is no longer available.');
    savedSelection = entry.id;
  }));

  function button(label, select) { return h('button', { type: 'button', class: 'ghost', onclick: act(select) }, label); }

  function apply(side) {
    return async () => {
      if (provider.value !== 'power-bi' || !workspaces.value || !models.value)
        throw new Error('Choose a Power BI workspace and semantic model for XMLA.');
      if (!sectionReady()) return;
      const revision = selection, model = models.value, name = selectedModel(), savedId = savedSelection;
      const resolved = await post('/api/v1/analysis-services/catalogs', { workspaceId: workspaces.value });
      if (selection !== revision || models.value !== model) return;
      if (resolved.catalogs.filter((catalog) => catalog === name).length !== 1)
        throw new Error('The selected model could not be uniquely matched to an accessible XMLA catalog.');
      state.sides[side].bim = null;
      changeConnection(side, 'token', '');
      changeConnection(side, 'server', resolved.server);
      changeConnection(side, 'catalog', name);
      renderConnections();
      if (savedId) await post(`${connections}/${encodeURIComponent(savedId)}/recent`, {});
      message.textContent = 'XMLA catalog resolved and selected. Schema and pivot execution still require a migrated provider path.';
    };
  }

  enterprise.ready = (async () => {
    try {
      const response = await fetch(profilePath, { headers: { Accept: 'application/json' }, redirect: 'manual' });
      if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) return;
      const profile = await response.json();
      if (!profile.tenantId || !profile.userId) return;
      enterprise.profile = profile;
      enterprise.csrf = await request('/api/identity/csrf');
      root.append(h('h2', {}, 'Microsoft workspace connections'), h('p', {}, profile.displayName || 'Signed in'),
        h('div', { class: 'actions' }, provider, workspaces, models, saved,
          button('Refresh workspaces', async () => { const id = workspaces.value; await loadWorkspaces(id); await loadModels(); }),
          button('Save connection', async () => {
            if (!workspaces.value) throw new Error('Choose a workspace first.');
            await post(connections, { provider: provider.value === 'power-bi' ? 'POWER_BI' : 'FABRIC',
              workspaceId: workspaces.value, semanticModelId: models.value || null,
              displayName: models.value ? selectedModel() : workspaces.selectedOptions[0].textContent });
            await loadSaved();
          }), button('Use as Source', apply('A')), button('Use as Target', apply('B')),
          button('Sign out', async () => { await fetch('/logout', { method: 'POST', headers: apiHeaders() }); location.reload(); })),
        message, consent, otherItems);
      root.hidden = false;
      const outcomes = await Promise.allSettled([loadSaved(), loadWorkspaces()]);
      const failure = outcomes.find((outcome) => outcome.status === 'rejected');
      if (failure) message.textContent = failure.reason.message;
    } catch (error) {
      if (enterprise.profile) {
        root.replaceChildren(h('p', { role: 'alert' }, error.message));
        root.hidden = false;
      }
    }
  })();
})();
