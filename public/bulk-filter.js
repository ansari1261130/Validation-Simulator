(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BulkFilter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MAX_VALUES = 100000;
  function parse(text, type = 'string') {
    const tokens = [];
    let token = '', quoted = false, started = false, closed = false;
    const push = () => {
      if (started) tokens.push(token);
      if (tokens.length > MAX_VALUES) throw new Error(`Use at most ${MAX_VALUES.toLocaleString()} values per filter.`);
      token = ''; started = closed = false;
    };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') { token += '"'; i++; }
          else { quoted = false; closed = true; }
        } else token += c;
      } else if (/[,\s]/.test(c)) push();
      else if (c === '"' && !started) { quoted = started = true; }
      else {
        if (closed || c === '"') throw new Error('Separate quoted values with a comma, space or new line.');
        started = true; token += c;
      }
    }
    if (quoted) throw new Error('Close the quoted filter value.');
    push();
    return [...new Map(tokens.map((v) => {
      let value = v;
      if (v === '(blank)') value = null;
      else if (type === 'number') {
        if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v)) throw new Error(`Invalid numeric value: ${v}`);
        value = Number(v);
        if (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value))
          throw new Error(`Numeric value is outside the supported precision: ${v}`);
      } else if (type === 'boolean') {
        if (!/^(true|false)$/i.test(v)) throw new Error(`Invalid boolean value: ${v}. Use true or false.`);
        value = v.toLowerCase() === 'true';
      } else if (type === 'date' && (!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(v) || !Number.isFinite(Date.parse(v))))
        throw new Error(`Invalid date: ${v}. Use YYYY-MM-DD.`);
      return [JSON.stringify(value), value];
    })).values()];
  }
  const describe = (s) => `${s.mode === 'exclude' ? 'Exclude' : 'Include'}: ${s.values.map((v) => v == null ? '(blank)' : String(v)).join('; ')}`;
  return { parse, describe, MAX_VALUES };
});
