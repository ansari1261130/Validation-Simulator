'use strict';
const live = require('./live');
const discovery = require('./single-flight')();
const API = 'https://api.fabric.microsoft.com/v1';
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function workspaceLink(value) {
  if (!/^https?:\/\//i.test(value || '')) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || !/^(?:app|msit)\.powerbi\.com$|^app\.fabric\.microsoft\.com$/i.test(url.hostname))
    throw new Error('Use a Microsoft Fabric or Power BI workspace/folder link.');
  const workspace = /\/(?:groups|workspaces)\/([0-9a-f-]{36})(?:\/|$)/i.exec(url.pathname)?.[1];
  if (!workspace || !guid.test(workspace)) throw new Error('The workspace link must contain its workspace ID.');
  return { workspace, folderId: url.searchParams.get('folderId') || url.searchParams.get('subfolderId') || '' };
}
async function request(token, relative, method = 'GET') {
  let response;
  for (let attempt = 0; attempt < 3; attempt++) {
    response = await fetch(API + relative, { method, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
    if (response.status !== 429 || attempt === 2) break;
    await sleep(Math.min(30, Math.max(1, Number(response.headers.get('Retry-After')) || 2)) * 1000);
  }
  if (!response.ok) throw new Error(`Fabric API ${response.status}: ${(await response.text()).slice(0, 500)}`);
  return response;
}
function listPages(token, relative) {
  return discovery(JSON.stringify([token, relative]), () => readPages(token, relative));
}
async function readPages(token, relative) {
  const values = [], seen = new Set();
  let next = relative;
  while (next) {
    if (seen.has(next)) throw new Error('Fabric returned a repeated continuation token.');
    seen.add(next);
    const page = await (await request(token, next)).json();
    if (!Array.isArray(page.value)) throw new Error('Fabric returned an invalid item list.');
    values.push(...page.value);
    if (values.length > 10000) throw new Error('Fabric inventory exceeds 10,000 entries. Select a narrower scope.');
    next = page.continuationToken ? `${relative}${relative.includes('?') ? '&' : '?'}continuationToken=${encodeURIComponent(page.continuationToken)}` : null;
  }
  return values;
}
async function context(source) {
  const link = workspaceLink(source.folder) || workspaceLink(source.workspace);
  const value = link?.workspace || source.workspace?.trim();
  if (!value) throw new Error('Enter a Fabric workspace name, ID or link.');
  const auth = await live.getToken('https://api.fabric.microsoft.com', source.token);
  if (guid.test(value)) return { token: auth.token, workspace: value };
  const workspaces = await listPages(auth.token, '/workspaces');
  const found = workspaces.filter((w) => w.displayName.toLowerCase() === value.toLowerCase());
  if (found.length !== 1) throw new Error(`Workspace "${value}" was not found or is ambiguous. Enter its workspace ID.`);
  return { token: auth.token, workspace: found[0].id };
}
async function folderTree(token, workspace) {
  const rows = await listPages(token, `/workspaces/${workspace}/folders`);
  const byId = new Map(rows.map((folder) => [String(folder.id), folder]));
  function fullPath(id, seen = new Set()) {
    if (!id) return '';
    id = String(id);
    if (seen.has(id) || !byId.has(id)) throw new Error('Fabric folder hierarchy is incomplete or cyclic.');
    seen.add(id);
    const folder = byId.get(id), parent = fullPath(folder.parentFolderId, seen);
    return parent ? `${parent}\\${folder.displayName}` : folder.displayName;
  }
  return rows.map((folder) => ({ id: String(folder.id), name: folder.displayName, parentId: folder.parentFolderId || '',
    path: fullPath(folder.id) })).sort((a, b) => a.path.localeCompare(b.path));
}
async function folders(source) {
  const { token, workspace } = await context(source);
  return { workspaceId: workspace, folders: await folderTree(token, workspace) };
}
async function list(source, type) {
  if (!['Notebook', 'DataPipeline'].includes(type)) throw new Error('Unsupported Fabric comparison type.');
  const { token, workspace } = await context(source);
  const link = workspaceLink(source.folder) || workspaceLink(source.workspace);
  const typed = link ? '' : String(source.folder || '').replace(/[\\/]+/g, '\\').replace(/^\\|\\$/g, '');
  const treeRequest = folderTree(token, workspace);
  const scoped = Boolean(link?.folderId || typed);
  const rowsRequest = (async () => {
    let root = null;
    if (scoped) {
      const tree = await treeRequest;
      if (link?.folderId) {
        root = tree.find((folder) => folder.id === link.folderId);
        if (!root) throw new Error('This link uses a folder ID that Fabric did not return (possibly a legacy Power BI folder ID). Use Browse folders and select its full hierarchy instead.');
      } else {
        const matches = tree.filter((folder) => folder.path === typed || folder.id === typed);
        if (matches.length !== 1) throw new Error(`Folder "${typed}" was not found or is ambiguous. Use Browse folders to select an existing folder.`);
        root = matches[0];
      }
    }
    return { root, rows: await listPages(token, `/workspaces/${workspace}/items?type=${type}&recursive=true${root ? `&rootFolderId=${encodeURIComponent(root.id)}` : ''}`) };
  })();
  const [tree, { root, rows }] = await Promise.all([treeRequest, rowsRequest]);
  const paths = new Map(tree.map((folder) => [folder.id, folder.path]));
  const items = rows.map((item) => {
    const folder = item.folderId ? paths.get(String(item.folderId)) : '';
    if (folder === undefined) throw new Error(`Folder metadata is missing for "${item.displayName}".`);
    return { id: item.id, name: item.displayName, folder, path: folder ? `${folder}\\${item.displayName}` : item.displayName,
      format: type === 'Notebook' ? '.ipynb' : '.json' };
  });
  return { items, folders: tree, workspaceId: workspace, folderPath: root?.path || '' };
}
async function definition(source, id, type) {
  if (!guid.test(id || '') || !['Notebook', 'DataPipeline'].includes(type)) throw new Error('Choose a valid Fabric notebook or pipeline.');
  const { token, workspace } = await context(source);
  const resource = type === 'Notebook' ? 'notebooks' : 'dataPipelines';
  let response = await request(token, `/workspaces/${workspace}/${resource}/${id}/getDefinition${type === 'Notebook' ? '?format=ipynb' : ''}`, 'POST');
  let result;
  if (response.status === 202) {
    const operation = response.headers.get('x-ms-operation-id');
    if (!guid.test(operation || '')) throw new Error('Fabric did not return a valid operation ID.');
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      await sleep(Math.min(30, Math.max(1, Number(response.headers.get('Retry-After')) || 2)) * 1000);
      response = await request(token, `/operations/${operation}`);
      const state = await response.json();
      if (['Failed', 'Cancelled'].includes(state.status)) throw new Error(`Fabric definition retrieval ${state.status}: ${JSON.stringify(state.error || {})}`);
      if (state.status === 'Succeeded') { result = await (await request(token, `/operations/${operation}/result`)).json(); break; }
    }
    if (!result) throw new Error('Fabric definition retrieval timed out.');
  } else result = await response.json();
  const filename = type === 'Notebook' ? 'notebook-content.ipynb' : 'pipeline-content.json';
  const part = result.definition?.parts?.find((entry) => entry.path === filename);
  if (!part || part.payloadType !== 'InlineBase64' || typeof part.payload !== 'string') throw new Error(`Fabric did not return an inline ${filename} definition.`);
  if (part.payload.length > Math.ceil(2 * 1024 * 1024 / 3) * 4) throw new Error('Definition exceeds 2 MB.');
  return Buffer.from(part.payload, 'base64').toString('utf8');
}
async function lakehouse(source, reference) {
  if (!guid.test(reference.id)) throw new Error('Lakehouse name cannot be resolved: its ID is not a Fabric UUID.');
  if (reference.workspaceId && !guid.test(reference.workspaceId)) throw new Error('Lakehouse workspace ID is not a Fabric UUID.');
  const { token, workspace } = await context({ ...source, folder: '', workspace: reference.workspaceId || source.workspace });
  const relative = `/workspaces/${workspace}/lakehouses/${reference.id}`;
  return discovery(JSON.stringify([token, relative]), async () => {
    const item = await (await request(token, relative)).json();
    if (typeof item.displayName !== 'string' || !item.displayName) throw new Error('Fabric returned no lakehouse name.');
    return { name: item.displayName, workspaceId: workspace };
  });
}
module.exports = { folders, list, definition, lakehouse, workspaceLink };
