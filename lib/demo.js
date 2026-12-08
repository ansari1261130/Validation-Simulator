'use strict';
const Pivot = require('../public/pivot');
// Offline demo models that mimic the two sides (naming differs on purpose, like the real models).

function rng(seed) {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

const MONTHS = [
  ['FY27 Jul', 'July, 2026'],
  ['FY27 Aug', 'August, 2026'],
  ['FY27 Sep', 'September, 2026'],
  ['FY27 Oct', 'October, 2026'],
];
const GEOS = ['UK & Ireland', 'France', 'Germany'];
const SEGS = [
  { unit: 'SMB', sub: 'SMB', b: 'SME&C - SMB' },
  { unit: 'SME&C-C', sub: 'Corporate', b: 'SME&C - Corporate' },
  { unit: 'Enterprise', sub: 'Enterprise', b: 'Enterprise' },
];
const PARTNERS = [
  ['Arrow Electronics HQ', 'Channel Managed', 'Yes'],
  ['Ingram Micro Inc', 'Channel Managed', 'Yes'],
  ['TD SYNNEX', 'Channel Managed', 'Yes'],
  ['Crayon Group', 'Channel Managed', 'Yes'],
  ['Softcat Ltd', 'Direct Managed', 'No'],
  ['Bechtle AG', 'Direct Managed', 'No'],
];

function buildRecords() {
  const r = rng(42);
  const recs = [];
  for (const m of MONTHS) for (const g of GEOS) for (const s of SEGS) PARTNERS.forEach((p, pi) => {
    if (r() < 0.12) return;
    const acr = Math.round((20000 + r() * 480000) * (1 + pi * 0.15) * 1000) / 1000;
    const u = r();
    let b;
    if (u < 0.03) b = null;
    else if (u < 0.73) b = acr;
    else if (u < 0.95) b = acr * (1 + (r() - 0.5) * 0.012);
    else b = acr * (1 + (r() - 0.5) * 0.08);
    recs.push({ m, g, s, p, acr, plan: acr * 1.1, bAcr: b, bPlan: b == null ? null : b * 1.1 });
  });
  return recs;
}

const RECS = buildRecords();

const MODELS = {
  'demo:ours': {
    catalog: 'PAF Reporting (demo)',
    rows: RECS,
    tables: {
      Date: { 'Fiscal Month Short': (r) => r.m[0] },
      Field: { 'Field Accountability Unit': (r) => `${r.g} - ${r.s.unit}` },
      Segment: { 'Custom Summary Sub Segment': (r) => r.s.sub },
      Partner: {
        'PartnerOne Name': (r) => r.p[0],
        'Custom Partner Segment': (r) => r.p[1],
        'Is CSP': (r) => r.p[2],
      },
    },
    measures: { ACR: (r) => r.acr, 'ACR Plan': (r) => r.plan },
    measureTable: 'Reporting Measures',
  },
  'demo:gpshub': {
    catalog: 'GPSHUB (demo)',
    rows: RECS.filter((r) => r.bAcr != null),
    tables: {
      Date: { 'Fiscal Month': (r) => r.m[1] },
      'Geography - Field Geography': { 'Field Geography Area': (r) => r.g },
      Segment: { 'Field Super Summary Segment': (r) => r.s.b },
      'Reporting PartnerOne': { 'PartnerOne Name': (r) => r.p[0] },
      Partner: {
        'Custom Partner Segment': (r) => r.p[1],
        'Partner Attribution Type': (r) => (r.p[2] === 'Yes' ? 'CSP Tier 1' : 'Direct'),
        'PAL Admin Type': (r) => (r.p[2] === 'Yes' ? 'Contributor' : 'Owner'),
      },
    },
    measures: { 'Azure Consumed Revenue Actual': (r) => r.bAcr, 'Azure Consumed Revenue Budget': (r) => r.bPlan },
    measureTable: 'Measures',
  },
};

const model = (server) => {
  const m = MODELS[server];
  if (!m) throw new Error(`Unknown demo server "${server}".`);
  return m;
};

const isDemo = (server) => typeof server === 'string' && server.startsWith('demo:');

function catalogs(server) {
  return [model(server).catalog];
}

function schema(server) {
  const m = model(server);
  return {
    cube: 'Model',
    tables: Object.entries(m.tables).map(([name, cols]) => ({ name, columns: Object.keys(cols) })),
    measures: Object.keys(m.measures).map((name) => ({ name, table: m.measureTable, folder: '' })),
  };
}

function field(m, table, column) {
  const get = m.tables[table] && m.tables[table][column];
  if (!get) throw new Error(`Column ${table}[${column}] not found in demo model.`);
  return get;
}

function values(server, table, column, search, limit) {
  const m = model(server);
  const get = field(m, table, column);
  let vals = [...new Set(m.rows.map(get))].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
  if (search) vals = vals.filter((v) => String(v).toLowerCase().includes(String(search).toLowerCase()));
  const truncated = vals.length > limit;
  return { type: 'string', values: vals.slice(0, limit), truncated };
}

function pivot(server, spec) {
  const m = model(server);
  let rows = m.rows;
  for (const f of spec.filters || []) {
    if (f.matchNone) { rows = []; break; }
    if (!f.values || !f.values.length) continue;
    const get = field(m, f.table, f.column);
    const set = new Set(f.values.map(String));
    rows = rows.filter((r) => f.exclude ? !set.has(String(get(r))) : set.has(String(get(r))));
  }
  const rules = spec.pivotFilters || [];
  rules.forEach(Pivot.validate);
  const labelFor = (r, rule) => Pivot.display(rule.fields.map((f) => field(m, f.table, f.column)(r)), rule.valueMap);
  rows = rows.filter((r) => rules.every((rule) => Pivot.labelMatches(labelFor(r, rule), rule)));
  const valueSets = rules.filter((rule) => rule.value).map((rule) => {
    const measure = m.measures[rule.value.measure];
    if (!measure) throw new Error(`Measure [${rule.value.measure}] not found in demo model.`);
    const key = (r) => JSON.stringify(rule.fields.map((f) => field(m, f.table, f.column)(r)));
    const groups = new Map();
    for (const r of rows) {
      const k = key(r);
      const value = measure(r);
      if (!groups.has(k)) groups.set(k, { key: k, value: null });
      if (value != null) groups.get(k).value = (groups.get(k).value ?? 0) + value;
    }
    return { key, allowed: Pivot.valueKeys([...groups.values()], rule.value) };
  });
  rows = rows.filter((r) => valueSets.every((set) => set.allowed.has(set.key(r))));
  const gb = [...(spec.rows || []), ...(spec.cols || [])];
  const getters = gb.map((g) => field(m, g.table, g.column));
  const meas = (spec.values || []).map((v) => {
    if (!m.measures[v.measure]) throw new Error(`Measure [${v.measure}] not found in demo model.`);
    return m.measures[v.measure];
  });
  const groups = new Map();
  for (const r of rows) {
    const keys = getters.map((g) => g(r));
    const k = JSON.stringify(keys);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { keys, sums: meas.map(() => null) }));
    meas.forEach((fn, i) => {
      const v = fn(r);
      if (v != null) g.sums[i] = (g.sums[i] || 0) + v;
    });
  }
  const out = [...groups.values()]
    .filter((g) => g.sums.some((s) => s !== null))
    .sort((a, b) => {
      for (let i = 0; i < a.keys.length; i++) {
        const c = String(a.keys[i]).localeCompare(String(b.keys[i]), undefined, { numeric: true });
        if (c) return c;
      }
      return 0;
    });
  return {
    columns: [
      ...gb.map((g) => ({ name: `${g.table}[${g.column}]`, type: 'String' })),
      ...meas.map((_, i) => ({ name: `V${i + 1}`, type: 'Double' })),
    ],
    rows: out.map((g) => [...g.keys, ...g.sums]),
    truncated: false,
  };
}

module.exports = { isDemo, catalogs, schema, values, pivot };
