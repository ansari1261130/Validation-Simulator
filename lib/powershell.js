'use strict';

function resolvePowerShell() {
  if (process.env.POWERSHELL_EXECUTABLE) return process.env.POWERSHELL_EXECUTABLE;
  if (process.platform === 'win32') return 'powershell.exe';
  return 'pwsh';
}

module.exports = { resolvePowerShell };
