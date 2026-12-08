'use strict';
const fs = require('fs/promises');
const path = require('path');
const { diffLines, diffArrays } = require('diff');
const { randomUUID } = require('crypto');
const fabric = require('./fabric');
const MAX_TEXT = 2 * 1024 * 1024;

function lakehouseReferences(metadata) {
  const dependency = metadata?.dependencies?.lakehouse;
  if (!dependency) return [];
  const references = [];
  if (dependency.default_lakehouse) references.push({ id: dependency.default_lakehouse,
    name: dependency.default_lakehouse_name || '', workspaceId: dependency.default_lakehouse_workspace_id || '', isDefault: true });
  if (dependency.known_lakehouses !== undefined && !Array.isArray(dependency.known_lakehouses))
    throw new Error('Notebook known_lakehouses metadata must be an array.');
  const seen = new Set(references.map((reference) => reference.id));
  for (const reference of dependency.known_lakehouses || []) {
    if (!reference || typeof reference.id !== 'string' || !reference.id) throw new Error('Notebook lakehouse metadata needs an ID.');
    if (seen.has(reference.id)) continue;
    seen.add(reference.id);
    references.push({ id: reference.id, name: reference.name || '', workspaceId: reference.workspaceId || '', isDefault: false });
  }
  return validateLakehouses(references);
}
function validateLakehouses(references = []) {
  if (!Array.isArray(references)) throw new Error('Notebook lakehouse references must be an array.');
  return references.map((reference) => {
    if (!reference || typeof reference.id !== 'string' || !reference.id ||
        ['name', 'workspaceId', 'nameError'].some((key) => reference[key] !== undefined && typeof reference[key] !== 'string'))
      throw new Error('Each notebook lakehouse needs a valid ID and text metadata.');
    return { id: reference.id, name: reference.name || '', workspaceId: reference.workspaceId || '',
      isDefault: reference.isDefault === true, ...(reference.nameError ? { nameError: reference.nameError } : {}) };
  });
}
function document(text, format) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_TEXT) throw new Error('Notebook content must be text and no larger than 2 MB.');
  const notebook = format === '.py' ? null : JSON.parse(text);
  let metadata = notebook?.metadata;
  if (format === '.py' && text.startsWith('# Fabric notebook source')) {
    const header = text.split(/^# CELL \*+/m)[0];
    const lines = [...header.matchAll(/^# META (.*)\r?$/gm)].map((match) => match[1]);
    if (lines.length) metadata = JSON.parse(lines.join('\n'));
  }
  const input = format === '.py' ? [{ cell_type: 'code', source: text }] : notebook?.cells;
  if (!Array.isArray(input)) throw new Error('Notebook must contain a cells array.');
  const cells = input.map((cell, i) => {
    if (!cell || !['code', 'markdown', 'raw'].includes(cell.cell_type)) throw new Error(`Unsupported cell type in cell ${i + 1}.`);
    const source = Array.isArray(cell.source) && cell.source.every((line) => typeof line === 'string') ? cell.source.join('') : cell.source;
    if (typeof source !== 'string') throw new Error(`Cell ${i + 1} has no valid source text.`);
    return { number: i + 1, type: cell.cell_type, text: source.replace(/\r\n/g, '\n') };
  });
  return { cells, lakehouses: lakehouseReferences(metadata),
    text: format === '.py' ? cells[0].text : cells.map((cell) => `# --- Cell ${cell.number} (${cell.type}) ---\n${cell.text}`).join('\n\n') };
}
function importNotebooks(files) {
  if (!Array.isArray(files) || !files.length || files.length > 10)
    throw Object.assign(new Error('Upload between 1 and 10 notebook files per batch.'), { status: 400 });
  const items = [], documents = [];
  for (const file of files) {
    if (!file || typeof file.name !== 'string' || !/\.(ipynb|py)$/i.test(file.name))
      throw Object.assign(new Error('Upload .ipynb or .py notebook files.'), { status: 400 });
    const id = randomUUID(), filename = path.basename(file.name), format = path.extname(filename).toLowerCase();
    let parsed;
    try { parsed = document(file.text, format); parsed.cells = validatedCells(parsed); }
    catch (e) { throw Object.assign(new Error(`${filename}: ${e.message}`), { status: 400 }); }
    items.push({ id, name: filename.replace(/\.(ipynb|py)$/i, ''), folder: 'Offline uploads', path: filename, format });
    documents.push({ id, document: parsed });
  }
  return { items, documents };
}
const content = (text, format) => document(text, format).text;
const itemName = (item) => item.name.split(/[\\/]/).pop();
function inventory(A, B) {
  const index = (items) => {
    if (!Array.isArray(items) || items.length > 10000) throw new Error('Compare at most 10,000 notebooks per side.');
    const map = new Map();
    for (const item of items) {
      if (!item || typeof item.name !== 'string' || !item.name) throw new Error('Each notebook needs a name.');
      const name = itemName(item);
      if (!map.has(name)) map.set(name, []);
      map.get(name).push(item);
    }
    return map;
  };
  const a = index(A), b = index(B);
  const records = [...new Set([...a.keys(), ...b.keys()])].sort().map((name) => {
    const choices = { A: a.get(name) || [], B: b.get(name) || [] };
    return { name, choices, A: choices.A.length === 1 ? choices.A[0] : null, B: choices.B.length === 1 ? choices.B[0] : null,
      status: choices.A.length > 1 || choices.B.length > 1 ? 'ambiguous' : !a.has(name) ? 'missingA' : !b.has(name) ? 'missingB' : 'present' };
  });
  return { records, summary: { totalA: A.length, totalB: B.length, present: records.filter((r) => r.status === 'present').length,
    missingA: records.filter((r) => r.status === 'missingA').length, missingB: records.filter((r) => r.status === 'missingB').length,
    ambiguous: records.filter((r) => r.status === 'ambiguous').length } };
}
function lineDiff(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || Buffer.byteLength(a) + Buffer.byteLength(b) > 2 * MAX_TEXT)
    throw new Error('Compare at most 4 MB of combined notebook source.');
  const changes = diffLines(a, b, { timeout: 1500, maxEditLength: 20000 });
  if (!changes) throw new Error('Changes are too large for an inline diff. Compare smaller definitions.');
  const sides = { A: [], B: [] }, numbers = { A: 1, B: 1 }, rows = [], pending = { A: [], B: [] };
  function flush() {
    for (let i = 0; i < Math.max(pending.A.length, pending.B.length); i++) rows.push({ A: pending.A[i] || null, B: pending.B[i] || null });
    pending.A = []; pending.B = [];
  }
  for (const change of changes) {
    if (!change.added && !change.removed) flush();
    const lines = change.value.match(/[^\n]*\n|[^\n]+$/g) || [];
    const current = { A: [], B: [] };
    for (const side of ['A', 'B']) {
      if (side === 'A' && change.added || side === 'B' && change.removed) continue;
      for (const text of lines) {
        const line = { number: numbers[side]++, text, change: change.added ? 'added' : change.removed ? 'removed' : '' };
        sides[side].push(line); current[side].push(line);
      }
    }
    if (change.added || change.removed) { pending.A.push(...current.A); pending.B.push(...current.B); }
    else for (let i = 0; i < current.A.length; i++) rows.push({ A: current.A[i], B: current.B[i] });
  }
  flush();
  return { ...sides, rows, identical: a === b, removed: sides.A.filter((line) => line.change).length, added: sides.B.filter((line) => line.change).length };
}
function validatedCells(input) {
  if (input === null) return [];
  if (!input || !Array.isArray(input.cells) || input.cells.length > 10000) throw new Error('Definition must contain at most 10,000 cells.');
  let size = 0;
  return input.cells.map((cell, i) => {
    if (!cell || !['code', 'markdown', 'raw'].includes(cell.type) || typeof cell.text !== 'string') throw new Error('Each cell needs a valid type and source text.');
    size += Buffer.byteLength(cell.text);
    if (size > MAX_TEXT) throw new Error('Notebook source exceeds 2 MB.');
    return { number: i + 1, type: cell.type, text: cell.text.replace(/\r\n/g, '\n') };
  });
}
function compare(a, b) {
  const A = validatedCells(a), B = validatedCells(b), keys = (cells) => cells.map((cell) => JSON.stringify([cell.type, cell.text]));
  const changes = diffArrays(keys(A), keys(B), { timeout: 1500, maxEditLength: 20000 });
  if (!changes) throw new Error('Notebook cell changes are too complex to align.');
  let ai = 0, bi = 0;
  const cells = [], pending = { A: [], B: [] };
  function add(x, y) {
    const diff = lineDiff(x?.text || '', y?.text || '');
    cells.push({ sourceCell: x, targetCell: y,
      status: !x ? 'missingA' : !y ? 'missingB' : x.type === y.type && diff.identical ? 'identical' : 'changed', ...diff });
  }
  function flush() {
    for (let i = 0; i < Math.max(pending.A.length, pending.B.length); i++) add(pending.A[i] || null, pending.B[i] || null);
    pending.A = []; pending.B = [];
  }
  for (const change of changes) {
    if (change.removed) { pending.A.push(...A.slice(ai, ai + change.count)); ai += change.count; }
    else if (change.added) { pending.B.push(...B.slice(bi, bi + change.count)); bi += change.count; }
    else { flush(); for (let i = 0; i < change.count; i++) add(A[ai++], B[bi++]); }
  }
  flush();
  const status = a === null ? 'missingA' : b === null ? 'missingB' : cells.every((cell) => cell.status === 'identical') ? 'identical' : 'changed';
  return { status, cells, changedCells: cells.filter((cell) => cell.status !== 'identical').length,
    removed: cells.reduce((n, cell) => n + cell.removed, 0), added: cells.reduce((n, cell) => n + cell.added, 0),
    ...(a?.lakehouses || b?.lakehouses ? { lakehouses: { A: validateLakehouses(a?.lakehouses), B: validateLakehouses(b?.lakehouses) } } : {}) };
}
async function localRoot(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Enter an absolute local folder path.');
  const root = await fs.realpath(folder);
  if (!(await fs.stat(root)).isDirectory()) throw new Error('Local path must be a folder.');
  return root;
}
async function localList(folder) {
  const root = await localRoot(folder), items = [];
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && /\.(ipynb|py)$/i.test(entry.name)) {
        const relative = path.relative(root, file), folder = path.dirname(relative);
        items.push({ id: relative, name: path.basename(relative).replace(/\.(ipynb|py)$/i, ''),
          folder: folder === '.' ? '' : folder, path: relative, format: path.extname(file).toLowerCase() });
        if (items.length > 10000) throw new Error('Folder contains more than 10,000 notebooks. Select a narrower folder.');
      }
    }
  }
  await walk(root); return items;
}
async function list(source) {
  if (source?.kind === 'local') return { items: await localList(source.folder) };
  if (source?.kind === 'fabric') return fabric.list(source, 'Notebook');
  throw new Error('Choose a local folder or Fabric workspace.');
}
async function read(source, id, options = {}) {
  if (source?.kind === 'upload') {
    const uploaded = Array.isArray(source.documents) && source.documents.find((entry) => entry?.id === id);
    if (!uploaded?.document) throw new Error('Uploaded notebook is unavailable. Upload the files again.');
    return { ...uploaded.document, cells: validatedCells(uploaded.document), lakehouses: validateLakehouses(uploaded.document.lakehouses) };
  }
  if (source?.kind === 'local') {
    const root = await localRoot(source.folder);
    if (typeof id !== 'string' || !/\.(ipynb|py)$/i.test(id)) throw new Error('Choose a notebook file.');
    const file = await fs.realpath(path.resolve(root, id)), relative = path.relative(root, file);
    if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) throw new Error('Notebook must be inside the selected folder.');
    if ((await fs.stat(file)).size > MAX_TEXT) throw new Error('Notebook exceeds 2 MB.');
    return document(await fs.readFile(file, 'utf8'), path.extname(file).toLowerCase());
  }
  if (source?.kind !== 'fabric') throw new Error('Choose a valid Fabric notebook.');
  const result = document(await fabric.definition(source, id, 'Notebook'), '.ipynb');
  if (options.resolveLakehouses) {
    for (const reference of result.lakehouses) {
      if (reference.name) continue;
      try {
        const resolved = await fabric.lakehouse(source, reference);
        reference.name = resolved.name;
        reference.workspaceId = resolved.workspaceId;
      } catch (e) { reference.nameError = e.message; }
    }
  }
  return result;
}
module.exports = { list, read, importNotebooks, content, document, inventory, lineDiff, compare };
