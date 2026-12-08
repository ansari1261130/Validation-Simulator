'use strict';
const { spawn } = require('child_process');
const { resolvePowerShell } = require('./powershell');

const SCRIPT = "$ErrorActionPreference = 'SilentlyContinue'; " +
  '$r = [ordered]@{ powershell = $PSVersionTable.PSVersion.ToString(); azAccounts = [bool](Get-Module -ListAvailable Az.Accounts); ' +
  'azCli = [bool](Get-Command az); sqlServer = [bool](Get-Module -ListAvailable SqlServer) }; $r | ConvertTo-Json -Compress';

function parse(stdout) {
  const line = String(stdout || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{')).pop();
  if (!line) throw new Error('The scan returned no result.');
  const raw = JSON.parse(line);
  return {
    node: process.version,
    powershell: typeof raw.powershell === 'string' ? raw.powershell : '',
    azAccounts: raw.azAccounts === true,
    azCli: raw.azCli === true,
    sqlServer: raw.sqlServer === true,
  };
}

// Checks only whether tools exist; nothing is installed, signed in or changed.
function check(timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    let proc;
    let executable;
    try {
      executable = resolvePowerShell();
      proc = spawn(executable, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { return reject(e); }
    let out = '';
    const timer = setTimeout(() => { proc.kill(); reject(new Error('The setup check took longer than 60 seconds.')); }, timeoutMs);
    proc.stdout.on('data', (d) => (out += d));
    proc.on('error', () => { clearTimeout(timer); resolve({ node: process.version, powershell: '', azAccounts: false, azCli: false, sqlServer: false }); });
    proc.on('exit', () => {
      clearTimeout(timer);
      try { resolve(parse(out)); } catch (e) { reject(e); }
    });
  });
}

module.exports = { check, parse, SCRIPT };
