/* Portable configuration and BIM metadata parsing; never retains connection secrets or data sources. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ValidationConfig = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const sides = ['A', 'B'];
  const areas = ['filters', 'cols', 'rows', 'values'];
  const defaults = { okPct: 0.1, failPct: 1, maxRows: 50000 };
  const object = (v, name) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${name} must be an object.`);
    return v;
  };
  const text = (v, name, empty = false) => {
    if (typeof v !== 'string' || (!empty && !v.trim())) throw new Error(`${name} must be ${empty ? 'a string' : 'a non-empty string'}.`);
    return v;
  };
  const array = (v, name) => {
    if (!Array.isArray(v)) throw new Error(`${name} must be an array.`);
    return v;
  };
  function unique(values, name) {
    if (new Set(values.map((v) => v.toLowerCase())).size !== values.length) throw new Error(`Duplicate ${name}.`);
  }
  function selection(value = { values: [], type: 'string' }) {
    object(value, 'Selection');
    const values = array(value.values, 'Selected values').map((v) => {
      if (v !== null && !['string', 'number', 'boolean'].includes(typeof v)) throw new Error('Selected values must be strings, numbers, booleans or null.');
      if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('Selected numbers must be finite.');
      return v;
    });
    const type = value.type || 'string';
    if (!['string', 'number', 'boolean', 'date'].includes(type)) throw new Error(`Unsupported selection type: ${type}.`);
    if (value.mode !== undefined && !['include', 'exclude'].includes(value.mode)) throw new Error('Invalid bulk filter mode.');
    return { values, type, ...(value.mode ? { mode: value.mode } : {}) };
  }
  function field(f, area) {
    object(f, 'Field');
    if (f.kind !== (area === 'values' ? 'measure' : 'column')) throw new Error(`Invalid field kind in ${area}.`);
    return { kind: f.kind, table: text(f.table, 'Field table'), name: text(f.name, 'Field name') };
  }
  function layout(input) {
    object(input, 'Layout');
    const out = {};
    for (const area of areas) {
      out[area] = array(input[area], `Layout ${area}`).map((p) => {
        object(p, 'Field pair');
        const pair = { id: text(p.id, 'Pair id'), label: text(p.label ?? '', 'Pair label', true),
          valueMap: {}, filter: {}, selections: {}, auto: {} };
        for (const s of sides) {
          pair[s] = array(p[s], `Pair ${s} fields`).map((f) => field(f, area));
          unique(pair[s].map((f) => `${f.table}|${f.name}`), 'fields in pair');
          if (['filters', 'values'].includes(area) && pair[s].length > 1) throw new Error(`${area} pairs accept one field per source.`);
          pair.filter[s] = selection(p.filter?.[s]);
          pair.selections[s] = Object.fromEntries(Object.entries(object(p.selections?.[s] || {}, 'Field selections'))
            .map(([key, value]) => [key, selection(value)]));
          pair.auto[s] = p.auto?.[s] === true;
        }
        pair.valueMap = Object.fromEntries(Object.entries(object(p.valueMap || {}, 'Value map'))
          .map(([key, value]) => [text(key, 'Mapped source member'), text(value, 'Mapped target member')]));
        return pair;
      });
    }
    unique(areas.flatMap((a) => out[a].map((p) => p.id)), 'pair ids');
    for (const key of ['pivotFilters', 'pivotSort']) {
      out[key] = array(input[key] || [], key).map((rule) => {
        object(rule, 'Pivot rule');
        const result = {};
        for (const name of ['view', 'area', 'pairId', 'side', 'fieldKey', 'kind', 'direction', 'measureId', 'scoreSide']) {
          if (rule[name] !== undefined) result[name] = text(rule[name], `Pivot ${name}`);
        }
        if (rule.canonical !== undefined) {
          if (typeof rule.canonical !== 'boolean') throw new Error('Pivot canonical must be boolean.');
          result.canonical = rule.canonical;
        }
        for (const name of ['members', 'excluded']) {
          if (rule[name] !== undefined) result[name] = name === 'members' && rule[name] === null ? null :
            array(rule[name], name).map((v) => text(v, 'Pivot member', true));
        }
        for (const name of ['label', 'value']) {
          if (rule[name] != null) {
            object(rule[name], name);
            result[name] = Object.fromEntries(['op', 'first', 'second', 'measureId']
              .filter((k) => rule[name][k] !== undefined).map((k) => {
                const v = rule[name][k];
                if (!['string', 'number'].includes(typeof v) || (typeof v === 'number' && !Number.isFinite(v)))
                  throw new Error(`Invalid pivot ${name} ${k}.`);
                return [k, v];
              }));
          }
        }
        return result;
      });
    }
    return out;
  }
  function options(input = {}) {
    object(input, 'Comparison settings');
    const out = { ...defaults };
    for (const key of Object.keys(defaults)) {
      if (input[key] !== undefined) {
        if (typeof input[key] !== 'number' || !Number.isFinite(input[key])) throw new Error(`${key} must be a finite number.`);
        out[key] = input[key];
      }
    }
    if (out.okPct < 0 || out.failPct < out.okPct || out.maxRows < 100 || !Number.isInteger(out.maxRows))
      throw new Error('Invalid tolerances or Max rows (minimum 100 whole rows).');
    return out;
  }
  function schema(input) {
    object(input, 'BIM schema');
    const tables = array(input.tables, 'BIM tables').map((t) => ({
      name: text(t.name, 'Table name'),
      columns: array(t.columns, 'Table columns').map((c) => text(c, 'Column name')),
    }));
    unique(tables.map((t) => t.name), 'table names');
    tables.forEach((t) => unique(t.columns, `column names in ${t.name}`));
    const measures = array(input.measures, 'BIM measures').map((m) => ({
      table: text(m.table, 'Measure table'), name: text(m.name, 'Measure name'),
      folder: text(m.folder || '', 'Display folder', true),
      expression: text(m.expression || '', 'DAX expression', true),
      description: text(m.description || '', 'Measure description', true),
      formatString: text(m.formatString || '', 'Measure format', true),
    }));
    unique(measures.map((m) => m.name), 'measure names');
    const names = new Set(tables.map((t) => t.name));
    if (measures.some((m) => !names.has(m.table))) throw new Error('A BIM measure references an unknown table.');
    if (!tables.length || !tables.some((t) => t.columns.length) && !measures.length) throw new Error('BIM contains no usable fields or measures.');
    return { cube: text(input.cube || 'Model', 'Model name'), tables, measures };
  }
  function parseBim(input) {
    object(input, 'BIM document');
    const model = object(input.model, 'BIM model');
    const tables = [], measures = [];
    for (const table of array(model.tables, 'BIM model tables')) {
      object(table, 'BIM table');
      const name = text(table.name, 'Table name');
      if (table.isHidden === true) continue;
      tables.push({ name, columns: array(table.columns || [], 'BIM columns')
        .filter((c) => c.isHidden !== true && c.type !== 'rowNumber').map((c) => text(c.name, 'Column name')) });
      for (const m of array(table.measures || [], 'BIM measures')) {
        if (m.isHidden === true) continue;
        const joined = (value, label) => Array.isArray(value) ? value.map((line) => text(line, label, true)).join('\n') : value || '';
        measures.push({ name: m.name, table: name, folder: joined(m.displayFolder, 'Display folder'),
          expression: joined(m.expression, 'DAX line'),
          description: joined(m.description, 'Measure description'), formatString: joined(m.formatString, 'Measure format') });
      }
    }
    return schema({ cube: input.name || model.name || 'Model', tables, measures });
  }
  function project(input) {
    object(input, 'Validation configuration');
    if (input.version !== undefined && ![1, 2, 3].includes(input.version)) throw new Error('Unsupported configuration version.');
    object(input.sides, 'Connections');
    const sources = {};
    for (const s of sides) {
      const source = object(input.sides[s], `Connection ${s}`);
      sources[s] = { label: text(source.label || '', 'Connection label', true),
        server: text(source.server || '', 'Server', true), catalog: text(source.catalog || '', 'Database', true) };
      if (source.bim != null) {
        object(source.bim, 'Imported BIM');
        sources[s].bim = { name: text(source.bim.name, 'BIM filename'), schema: schema(source.bim.schema) };
      }
    }
    const version = input.version === undefined ? 1 : input.version;
    const raw = version === 1 ? [] : array(input.sections ?? [], 'Validation sections');
    const normalized = raw.map((s) => ({
      id: text(s.id, 'Section id'), name: text(s.name, 'Section name').trim(),
      layout: layout(s.layout), opts: options(s.opts),
    }));
    unique(normalized.map((s) => s.id), 'section ids');
    unique(normalized.map((s) => s.name), 'section names');
    let working, sourceId = null;
    if (version === 2) {
      if (!normalized.length) throw new Error('At least one validation section is required.');
      sourceId = input.activeSectionId || normalized[0].id;
      const active = normalized.find((s) => s.id === sourceId);
      if (!active) throw new Error('Active section does not exist.');
      working = { layout: JSON.parse(JSON.stringify(active.layout)), opts: { ...active.opts } };
    } else {
      working = { layout: layout(input.layout), opts: options(input.opts) };
      if (version === 3 && input.sourceId != null) {
        sourceId = text(input.sourceId, 'Linked section');
        if (!normalized.some((s) => s.id === sourceId)) throw new Error('Linked section does not exist.');
      }
    }
    return { version: 3, sides: sources, layout: working.layout, opts: working.opts, sections: normalized, sourceId };
  }
  return { project, parseBim, schema };
});
