'use strict';
/* Turns raw sign-in / PowerShell errors into short, actionable help, and turns a prerequisite scan into a checklist. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SetupHelp = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const INSTALL_AZ = 'Install-Module Az.Accounts -Scope CurrentUser -Repository PSGallery -Force';
  const INSTALL_SQL = 'Install-Module SqlServer -Scope CurrentUser -Repository PSGallery -AllowClobber -Force';
  const GALLERY_NOTE = 'If PowerShell Gallery is blocked by your organisation, ask IT to allow it, or copy the module folder from a computer where it works into Documents\\WindowsPowerShell\\Modules.';

  // Returns { kind, title, summary, steps: [{ text, command? }], note? }, or null when the message needs no special help.
  function explain(message) {
    const text = String(message || '');
    const lower = text.toLowerCase();
    const tokenFailure = /could not obtain a token/i.test(text);
    const azModuleMissing = /az\.accounts[^|]*(was not loaded|no valid module|was not found|not found)/i.test(text);
    const cliMissing = /\baz\b[^|]*(is not recognized|cannot be found|not found)/i.test(text);

    if (/Fabric API (401|403)\b/i.test(text)) {
      const unauthorized = /Fabric API 401\b/i.test(text);
      return {
        kind: unauthorized ? 'fabric-signin' : 'fabric-permission',
        title: unauthorized ? 'Fabric rejected the sign-in (401)' : 'Fabric denied definition access (403)',
        summary: 'Listing a workspace does not prove permission to read notebook or pipeline definitions. These items were not compared successfully.',
        steps: [
          { text: 'For 401, sign in with the correct account and tenant, then disconnect and reconnect both workspace cards:', command: 'az login' },
          { text: 'If you pasted a token, replace it with a fresh token for https://api.fabric.microsoft.com. A Power BI token cannot be used for Fabric.' },
          { text: 'Ask the workspace owner to verify definition-read permissions and Notebook.ReadWrite.All, DataPipeline.ReadWrite.All or Item.ReadWrite.All as appropriate.' },
          { text: 'After correcting access, use Compare all matched content to retry failed items, or compare offline notebook exports.' },
        ],
      };
    }
    if (tokenFailure && azModuleMissing && cliMissing) {
      return {
        kind: 'signin-tools-missing',
        title: 'No sign-in tool is installed on this computer',
        summary: 'Power BI models need a Microsoft sign-in. Neither the Az.Accounts PowerShell module nor the Azure CLI was found. Use any one of these:',
        steps: [
          { text: 'Option 1 — install the Az.Accounts module (run in Windows PowerShell), then sign in once:', command: INSTALL_AZ },
          { text: 'Then sign in once:', command: 'Connect-AzAccount' },
          { text: 'Option 2 — install the Azure CLI, reopen PowerShell, then sign in once:', command: 'winget install -e --id Microsoft.AzureCLI' },
          { text: 'Then sign in once:', command: 'az login' },
          { text: 'Option 3 — no install: paste an access token under “Advanced: sign-in / token” on this card (kept in memory only).' },
          { text: 'Afterwards press Connect to Live Server again.' },
        ],
        note: GALLERY_NOTE,
      };
    }
    if (/sign-in timed out/i.test(text)) {
      return {
        kind: 'signin-timeout',
        title: 'The sign-in window was not completed',
        summary: 'No sign-in finished within 5 minutes.',
        steps: [
          { text: 'Sign in once from PowerShell, then press Connect to Live Server again:', command: 'Connect-AzAccount' },
          { text: 'Or paste an access token under “Advanced: sign-in / token”.' },
        ],
      };
    }
    if (tokenFailure) {
      return {
        kind: 'signin',
        title: 'Sign-in is needed',
        summary: 'A token could not be obtained for this server.',
        steps: [
          { text: 'Sign in once from Windows PowerShell:', command: 'Connect-AzAccount' },
          { text: 'Or, if you use the Azure CLI:', command: 'az login' },
          { text: 'Then press Connect to Live Server again, or paste an access token under “Advanced: sign-in / token”.' },
        ],
      };
    }
    if (/sqlserver powershell module not found|module 'sqlserver'|sqlserver module/i.test(lower)) {
      return {
        kind: 'sqlserver-missing',
        title: 'The SqlServer PowerShell module is not installed',
        summary: 'GPSHUBAS and other Analysis Services servers are queried through this module. Install it once (run in Windows PowerShell):',
        steps: [
          { text: 'Install the module:', command: INSTALL_SQL },
          { text: 'Then press Connect to Live Server again. If it still fails, close and restart the simulator.' },
        ],
        note: `${GALLERY_NOTE} You also need to be on the corporate network or VPN and have access to the model.`,
      };
    }
    return null;
  }

  // scan: { node, powershell, azAccounts, azCli, sqlServer }. Returns [{ label, ok, detail }].
  function checklist(scan) {
    const signIn = !!(scan.azAccounts || scan.azCli);
    return [
      { label: 'Node.js', ok: !!scan.node, detail: scan.node || 'not detected' },
      { label: 'Windows PowerShell', ok: !!scan.powershell, detail: scan.powershell ? `version ${scan.powershell}` : 'not found — required for sign-in and GPSHUBAS' },
      { label: 'Power BI sign-in (Az.Accounts or Azure CLI)', ok: signIn,
        detail: signIn ? [scan.azAccounts && 'Az.Accounts', scan.azCli && 'Azure CLI'].filter(Boolean).join(' + ') : 'neither found — install one or paste a token under Advanced' },
      { label: 'SqlServer module (GPSHUBAS / Analysis Services)', ok: !!scan.sqlServer, detail: scan.sqlServer ? 'installed' : 'not found — needed for GPSHUBAS' },
    ];
  }

  return { explain, checklist, INSTALL_AZ, INSTALL_SQL };
});
