'use strict';
/* Name matches ("aliases"): groups of names that mean the same field/measure in different models. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Aliases = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MAX_GROUPS = 2000, MAX_NAMES = 30, MAX_LENGTH = 200;
  const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

  // Validates and normalizes groups; groups that share any name are merged (so "A = B" and "B = C" become one group).
  function clean(groups) {
    if (!Array.isArray(groups)) throw new Error('Name matches must be a list of groups.');
    if (groups.length > MAX_GROUPS) throw new Error(`At most ${MAX_GROUPS} name-match groups are supported.`);
    const merged = [];
    for (const [index, group] of groups.entries()) {
      if (!Array.isArray(group)) throw new Error(`Group ${index + 1} must be a list of names.`);
      const names = [];
      for (const raw of group) {
        if (typeof raw !== 'string') throw new Error(`Group ${index + 1} contains a name that is not text.`);
        const name = raw.trim().replace(/\s+/g, ' ');
        if (!name) continue;
        if (name.length > MAX_LENGTH) throw new Error(`A name in group ${index + 1} is longer than ${MAX_LENGTH} characters.`);
        if (!squash(name)) throw new Error(`“${name}” has no letters or digits to match on.`);
        if (!names.some((n) => squash(n) === squash(name))) names.push(name);
      }
      if (names.length < 2) throw new Error(`Group ${index + 1} needs at least two different names.`);
      if (names.length > MAX_NAMES) throw new Error(`Group ${index + 1} has more than ${MAX_NAMES} names.`);
      const keys = new Set(names.map(squash));
      const target = merged.filter((m) => m.keys.some((k) => keys.has(k)));
      if (!target.length) { merged.push({ names, keys: [...keys] }); continue; }
      const first = target[0];
      for (const other of target.slice(1)) {
        first.names.push(...other.names.filter((n) => !first.names.some((x) => squash(x) === squash(n))));
        merged.splice(merged.indexOf(other), 1);
      }
      first.names.push(...names.filter((n) => !first.names.some((x) => squash(x) === squash(n))));
      first.keys = first.names.map(squash);
      if (first.names.length > MAX_NAMES) throw new Error(`Merged group "${first.names[0]}" has more than ${MAX_NAMES} names.`);
    }
    return merged.map((m) => m.names);
  }

  const learn = (groups, a, b) => clean([...groups, [a, b]]);

  const sameGroup = (groups, a, b) => {
    const x = squash(a), y = squash(b);
    return groups.some((g) => g.some((n) => squash(n) === x) && g.some((n) => squash(n) === y));
  };

  // One group per line, names separated by "=": `ACR = Azure Consumed Revenue Actual = Azure Consumed Revenue Actual MTD`.
  function parse(text) {
    const groups = [];
    String(text || '').split(/\r?\n/).forEach((line, i) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const names = trimmed.split('=').map((n) => n.trim()).filter(Boolean);
      if (names.length < 2) throw new Error(`Line ${i + 1}: write at least two names separated by “=”.`);
      groups.push(names);
    });
    return clean(groups);
  }

  const format = (groups) => groups.map((g) => g.join(' = ')).join('\n');

  return { clean, learn, sameGroup, parse, format, squash };
});
