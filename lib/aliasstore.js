'use strict';
const fs = require('fs');
const path = require('path');
const Aliases = require('../public/aliases');

function read(file) {
  try { return Aliases.clean(JSON.parse(fs.readFileSync(file, 'utf8'))); }
  catch { return []; }
}

// Validates, then replaces the file in one step so an interrupted write can never leave a half-written list.
function save(file, groups) {
  const cleaned = Aliases.clean(groups);
  const temp = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temp, `${JSON.stringify(cleaned, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, file);
  return cleaned;
}

module.exports = { read, save };
