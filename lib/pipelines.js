'use strict';
const fabric = require('./fabric');
const notebooks = require('./notebooks');
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
function document(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 2 * 1024 * 1024) throw new Error('Pipeline definition exceeds 2 MB.');
  const definition = JSON.parse(text);
  if (!Array.isArray(definition?.properties?.activities)) throw new Error('Pipeline definition must contain properties.activities.');
  const source = JSON.stringify(canonical(definition), null, 2);
  return { cells: [{ number: 1, type: 'code', text: source }], text: source };
}
async function list(source) {
  if (source?.kind !== 'fabric') throw new Error('Pipeline comparison requires a Fabric workspace.');
  return fabric.list(source, 'DataPipeline');
}
async function read(source, id) {
  if (source?.kind !== 'fabric') throw new Error('Pipeline comparison requires a Fabric workspace.');
  return document(await fabric.definition(source, id, 'DataPipeline'));
}
function pointer(value) {
  return String(value).replace(/~/g, '~0').replace(/\//g, '~1');
}
function activityMap(doc) {
  const map = new Map();
  function visit(activities, scope) {
    if (!Array.isArray(activities)) throw new Error(`Pipeline activity collection ${scope} must be an array.`);
    const names = new Set();
    for (const activity of activities) {
      if (!activity || typeof activity.name !== 'string' || !activity.name.trim() || names.has(activity.name))
        throw new Error(`Pipeline activities must have unique non-empty names within ${scope}.`);
      names.add(activity.name);
      const path = `${scope}/${pointer(activity.name)}`;
      map.set(path, activity);
      const properties = activity.typeProperties;
      if (!properties || typeof properties !== 'object') continue;
      for (const key of ['activities', 'ifTrueActivities', 'ifFalseActivities', 'defaultActivities']) {
        if (Object.hasOwn(properties, key)) visit(properties[key], `${path}/typeProperties/${key}`);
      }
      if (Object.hasOwn(properties, 'cases')) {
        if (!Array.isArray(properties.cases)) throw new Error(`Pipeline activity ${path} cases must be an array.`);
        properties.cases.forEach((branch, index) => {
          if (branch && Object.hasOwn(branch, 'activities'))
            visit(branch.activities, `${path}/typeProperties/cases/${index}/activities`);
        });
      }
    }
  }
  if (doc) visit(JSON.parse(doc.text).properties.activities, '/activities');
  return map;
}
function differences(source, target, path = '') {
  if (JSON.stringify(source) === JSON.stringify(target)) return [];
  if (source && target && !Array.isArray(source) && !Array.isArray(target) &&
      typeof source === 'object' && typeof target === 'object') {
    return [...new Set([...Object.keys(source), ...Object.keys(target)])].sort()
      .flatMap((key) => differences(source[key], target[key], `${path}/${pointer(key)}`));
  }
  return [{ path: path || '/', sourceExists: source !== undefined, targetExists: target !== undefined,
    sourceValue: source, targetValue: target }];
}
function isNotebookActivity(activity) {
  return typeof activity?.type === 'string' && /(notebook|sparkjob)$/i.test(activity.type);
}
function notebookMap(doc) {
  const map = new Map();
  if (!doc) return map;
  function visit(activities) {
    if (!Array.isArray(activities)) throw new Error('Pipeline activity collection must be an array.');
    for (const activity of activities) {
      if (!activity) continue;
      if (isNotebookActivity(activity)) {
        if (typeof activity.name !== 'string' || !activity.name.trim())
          throw new Error('Notebook activities must have a non-empty name.');
        if (map.has(activity.name)) throw new Error(`Pipeline notebook activity name must be unique: ${activity.name}`);
        map.set(activity.name, activity);
      }
      const properties = activity.typeProperties;
      if (!properties || typeof properties !== 'object') continue;
      for (const key of ['activities', 'ifTrueActivities', 'ifFalseActivities', 'defaultActivities']) {
        if (Object.hasOwn(properties, key)) visit(properties[key]);
      }
      if (Array.isArray(properties.cases)) {
        for (const branch of properties.cases) {
          if (branch && Object.hasOwn(branch, 'activities')) visit(branch.activities);
        }
      }
    }
  }
  visit(JSON.parse(doc.text).properties.activities);
  return map;
}
function compare(a, b) {
  const A = a === null ? null : document(a.text), B = b === null ? null : document(b.text);
  const result = notebooks.compare(A, B);
  const definitionStatus = result.status;
  const notebooksA = notebookMap(A), notebooksB = notebookMap(B);
  result.notebooks = [...new Set([...notebooksA.keys(), ...notebooksB.keys()])].sort().map((name) => ({
    name,
    status: !notebooksA.has(name) ? 'missingA' : !notebooksB.has(name) ? 'missingB' : 'identical',
  }));
  result.notebookSummary = { totalA: notebooksA.size, totalB: notebooksB.size, identical: 0, missingA: 0, missingB: 0 };
  for (const notebook of result.notebooks) result.notebookSummary[notebook.status]++;
  result.notebookStatus = A === null ? 'missingA' : B === null ? 'missingB' :
    result.notebooks.every((notebook) => notebook.status === 'identical') ? 'identical' : 'changed';
  result.definitionStatus = definitionStatus;
  const am = activityMap(A), bm = activityMap(B);
  result.activities = [...new Set([...am.keys(), ...bm.keys()])].sort().map((path) => {
    const source = am.get(path), target = bm.get(path), changes = differences(source, target);
    return { name: (source || target).name, path, sourceType: source?.type || '', targetType: target?.type || '',
      status: !source ? 'missingA' : !target ? 'missingB' : changes.length ? 'changed' : 'identical', differences: changes };
  });
  result.activitySummary = { totalA: am.size, totalB: bm.size, identical: 0, changed: 0, missingA: 0, missingB: 0 };
  for (const activity of result.activities) result.activitySummary[activity.status]++;
  result.activityStatus = A === null ? 'missingA' : B === null ? 'missingB' :
    result.activities.every((activity) => activity.status === 'identical') ? 'identical' : 'changed';
  result.status = result.notebookStatus;
  return result;
}
module.exports = { list, read, compare, document };
