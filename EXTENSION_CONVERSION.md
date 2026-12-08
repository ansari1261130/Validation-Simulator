# VS Code Extension Conversion

## Original workflow

`Start-ValidationSimulator.cmd` changed to the project directory, verified Node.js and `exceljs`/`diff`, opened `http://localhost:5179`, and started `node --use-system-ca server.js`. The server binds to `127.0.0.1:5179`, serves `public/`, and routes API calls to modules in `lib/`, `ps/`, and `public/model-compare.js`.

The original utility has three independent workflows:

1. Pivot Validation loads model schemas, builds DAX, queries live or demo models, compares results, and exports Excel workbooks.
2. Excel / CSV Comparison imports spreadsheets on the server and compares datasets in a browser Web Worker.
3. Semantic Model Comparison imports BIM files or reads live metadata, compares definitions and structure, and exports Excel reports.

Live data integration uses PowerShell workers for Azure sign-in and Analysis Services, plus Power BI REST `executeQueries` calls.

## Extension architecture

- `src/extension.ts`: VS Code activation and command registration.
- `src/serverManager.ts`: starts and stops `server.js`, validates the loopback health endpoint, and captures server logs.
- `src/dashboard.ts`: VS Code Webview dashboard with server status and command shortcuts.
- `dist/extension.js`: compiled VS Code extension entry point.
- `server.js`, `public/`, `lib/`, `ps/`, and `config/`: retained implementation and data sources.

The server remains the existing localhost backend. This preserves the original DAX generation, file parsing, Power BI/Analysis Services integration, demo provider, Excel generation, and browser UI instead of duplicating business logic.

## CMD to VS Code mapping

| Original CMD operation | VS Code command/UI |
|---|---|
| Launch server | **Validation Simulator: Start Server** |
| Open browser UI | **Validation Simulator: Open Utility** |
| Stop by closing the Node process | **Validation Simulator: Stop Server** |
| Verify dependencies manually | **Validation Simulator: Check Prerequisites** |
| Browse the utility | **Validation Simulator: Show Dashboard** and the existing browser UI |

## Configuration

| Setting | Purpose |
|---|---|
| `validationSimulator.port` | Local server port; default `5179`. |
| `validationSimulator.openInBrowser` | Open the original utility in the system browser after startup; set to `false` to open it in VS Code's built-in Simple Browser. |
| `validationSimulator.nodePath` | Optional explicit Node.js executable path. |

## Dependencies and platform behavior

- Node.js 22.2 or newer.
- The existing ExcelJS, diff, Cytoscape, and Cytoscape-Dagre packages are retained.
- Power BI REST sign-in can use Az.Accounts, Azure CLI, or a pasted token.
- Analysis Services and on-premises SSAS require Windows PowerShell and, for some routes, the SqlServer module.
- PowerShell discovery now accepts `pwsh` outside Windows and `powershell.exe` on Windows.
- Demo and Excel/CSV workflows do not require live model connectivity.

## Validation

- VS Code TypeScript compilation passed.
- The original test suite passed: 12 core, 61 workflow, 2 diagnosis, and 24 Node test suites.
- The server health endpoint returned HTTP 200 with `{"ok":true,...}` on the default port.
- VSIX packaging produced `validation-simulator-1.0.0.vsix`.

## Known limitations

- Live model connectivity is source-dependent and may require VPN, PowerShell modules, sign-in, or model permissions.
- The Show Dashboard command provides VS Code status and command shortcuts. With `openInBrowser` disabled, Open Utility uses VS Code's built-in Simple Browser.
- Set `publisher` to an actual Marketplace publisher before publishing.
- The existing Analysis Services worker does not enforce read-only behavior inside PowerShell; application routes are read-oriented, but a local process could call worker actions. This existing risk remains documented in `DOCUMENTATION.md`.
