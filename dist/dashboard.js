"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.DashboardViewProvider = exports.Dashboard = void 0;
const vscode = __importStar(require("vscode"));
function isComparisonModule(value) {
    return typeof value === 'string' && ['pivot', 'files', 'semantic', 'notebooks', 'pipelines'].includes(value);
}
class Dashboard {
    context;
    server;
    panel;
    utilityPanel;
    utilityReady = false;
    moduleChange = new vscode.EventEmitter();
    onDidChangeModule = this.moduleChange.event;
    activeModule;
    constructor(context, server) {
        this.context = context;
        this.server = server;
        context.subscriptions.push(this.moduleChange);
    }
    handleUtilityMessage(message) {
        if (!message || typeof message !== 'object' || !('type' in message) ||
            message.type !== 'moduleChanged' || !('module' in message) || !isComparisonModule(message.module))
            return;
        this.utilityReady = true;
        this.activeModule = message.module;
        this.moduleChange.fire(message.module);
    }
    showWelcome() {
        if (!this.utilityPanel) {
            this.utilityPanel = vscode.window.createWebviewPanel('validationSimulatorUtility', 'Validation Simulator', vscode.ViewColumn.Two, { enableScripts: true, retainContextWhenHidden: true });
            this.utilityPanel.onDidDispose(() => { this.utilityPanel = undefined; this.utilityReady = false; });
            this.utilityPanel.webview.onDidReceiveMessage((message) => this.handleUtilityMessage(message));
        }
        const nonce = String(Date.now());
        this.utilityPanel.title = 'Validation Simulator';
        this.utilityPanel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <style>
    html, body { width:100%; height:100%; margin:0; }
    body {
      display:flex; align-items:center; justify-content:center;
      background:var(--vscode-editor-background);
      color:var(--vscode-foreground);
      font-family:var(--vscode-font-family);
    }
    .brand { text-align:center; }
    .mark {
      width:128px; height:128px; margin:0 auto 20px;
      border-radius:28px;
      display:flex; align-items:center; justify-content:center;
      background:linear-gradient(145deg,#2457a6,#17396f);
      box-shadow:0 16px 36px rgba(0,0,0,.24);
      color:#fff; font-size:82px; font-weight:800; line-height:1;
    }
    h1 { margin:0 0 8px; font-size:22px; }
    p { margin:0; color:var(--vscode-descriptionForeground); font-size:13px; }
  </style>
</head>
<body>
  <main class="brand" role="main" aria-label="Validation Simulator">
    <div class="mark" aria-hidden="true">V</div>
    <h1>Validation Simulator</h1>
    <p>Select a comparison module in the Validation Simulator panel</p>
  </main>
</body>
</html>`;
        this.utilityPanel.reveal(vscode.ViewColumn.Two);
    }
    async show() {
        if (this.panel) {
            this.panel.reveal();
            await this.refresh();
            return;
        }
        this.panel = vscode.window.createWebviewPanel('validationSimulatorDashboard', 'Validation Simulator', vscode.ViewColumn.One, { enableScripts: true, retainContextWhenHidden: true });
        this.panel.onDidDispose(() => { this.panel = undefined; });
        this.panel.webview.onDidReceiveMessage(async (message) => {
            switch (message.command) {
                case 'open':
                    await vscode.commands.executeCommand('validationSimulator.open');
                    break;
                case 'pivot':
                    await vscode.commands.executeCommand('validationSimulator.openPivot');
                    break;
                case 'files':
                    await vscode.commands.executeCommand('validationSimulator.openFiles');
                    break;
                case 'semantic':
                    await vscode.commands.executeCommand('validationSimulator.openSemantic');
                    break;
                case 'notebooks':
                    await vscode.commands.executeCommand('validationSimulator.openNotebooks');
                    break;
                case 'pipelines':
                    await vscode.commands.executeCommand('validationSimulator.openPipelines');
                    break;
                case 'check':
                    await vscode.commands.executeCommand('validationSimulator.checkPrerequisites');
                    break;
            }
        });
        await this.refresh();
    }
    async openUtility(module = 'pivot') {
        const ready = await this.server.start();
        if (!ready)
            return;
        this.activeModule = module;
        this.moduleChange.fire(module);
        if (this.utilityPanel && this.utilityReady) {
            await this.utilityPanel.webview.postMessage({ type: 'selectModule', module });
            this.utilityPanel.reveal(vscode.ViewColumn.Beside);
            return;
        }
        if (!this.utilityPanel) {
            this.utilityPanel = vscode.window.createWebviewPanel('validationSimulatorUtility', 'Validation Simulator', vscode.ViewColumn.Beside, {
                enableScripts: true,
                retainContextWhenHidden: true,
            });
            this.utilityPanel.onDidDispose(() => { this.utilityPanel = undefined; this.utilityReady = false; });
            this.utilityPanel.webview.onDidReceiveMessage((message) => this.handleUtilityMessage(message));
        }
        const url = `${this.server.getUrl()}/?module=${module}`;
        const nonce = String(Date.now());
        this.utilityPanel.title = 'Validation Simulator';
        this.utilityPanel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src http://127.0.0.1:* http://localhost:*; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <style>
    html, body, iframe { width:100%; height:100%; margin:0; padding:0; border:0; overflow:hidden; background:#fff; }
  </style>
</head>
<body>
  <iframe src="${url}" title="Validation Simulator"></iframe>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const iframe = document.querySelector('iframe');
    const origin = ${JSON.stringify(new URL(this.server.getUrl()).origin)};
    const modules = ['pivot', 'files', 'semantic', 'notebooks', 'pipelines'];
    window.addEventListener('message', (event) => {
      const message = event.data;
      if (event.source === iframe.contentWindow && event.origin === origin &&
          message?.type === 'validationSimulator.moduleChanged' && modules.includes(message.module)) {
        vscode.postMessage({ type: 'moduleChanged', module: message.module });
      } else if (message?.type === 'selectModule' && modules.includes(message.module)) {
        iframe.contentWindow.postMessage({ type: 'validationSimulator.selectModule', module: message.module }, origin);
      }
    });
  </script>
</body>
</html>`;
        this.utilityPanel.reveal(vscode.ViewColumn.Beside);
    }
    async refresh() {
        if (!this.panel)
            return;
        const healthy = this.server.isRunning();
        this.panel.webview.html = this.render(healthy);
    }
    render(healthy) {
        const nonce = String(Date.now());
        const url = this.server.getUrl();
        const status = healthy ? 'Running' : 'Stopped';
        const statusClass = healthy ? 'running' : 'stopped';
        return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <style>
    body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 24px; }
    h1 { margin-bottom: 4px; } .muted { color: var(--vscode-descriptionForeground); }
    .grid { display:grid; grid-template-columns: repeat(auto-fit,minmax(220px,1fr)); gap:16px; margin-top:24px; }
    .card { border:1px solid var(--vscode-panel-border); border-radius:8px; padding:16px; background:var(--vscode-editor-background); }
    .status { display:inline-block; border-radius:999px; padding:4px 10px; font-size:12px; }
    .running { background:rgba(45,164,78,.18); color:var(--vscode-testing-iconPassed); }
    .stopped { background:rgba(176,176,176,.18); color:var(--vscode-descriptionForeground); }
    button { margin:8px 8px 0 0; padding:8px 12px; border:0; border-radius:4px; background:var(--vscode-button-background); color:var(--vscode-button-foreground); cursor:pointer; }
    button.secondary { background:var(--vscode-button-secondaryBackground); color:var(--vscode-button-secondaryForeground); }
    code { color:var(--vscode-textPreformat-foreground); }
  </style>
</head>
<body>
  <h1>Validation Simulator</h1>
  <div class="muted">Local pivot, file, and semantic-model comparison utility</div>
  <p>Status: <span class="status ${statusClass}">${status}</span></p>
  <button id="check" class="secondary">Check Prerequisites</button>
  <button id="open" class="secondary">Open Utility</button>
  <div class="grid">
    <div class="card"><h2>Pivot Validation</h2><p>Compare two semantic models using a pivot-style layout.</p></div>
    <div class="card"><h2>Excel / CSV</h2><p>Compare uploaded spreadsheets and CSV extracts.</p></div>
    <div class="card"><h2>Semantic Models</h2><p>Compare BIM or live measure definitions and model structure.</p></div>
    <div class="card"><h2>Notebooks</h2><p>Compare Fabric or local notebook inventories and source lines.</p></div>
    <div class="card"><h2>Pipelines</h2><p>Compare Fabric Data Factory pipeline activities and settings.</p></div>
  </div>
  <p class="muted">Server: <code>${url}</code></p>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    for (const id of ['check','open']) {
      document.getElementById(id).addEventListener('click', () => vscode.postMessage({ command: id }));
    }
  </script>
</body>
</html>`;
    }
}
exports.Dashboard = Dashboard;
class DashboardViewProvider {
    server;
    dashboard;
    constructor(server, dashboard) {
        this.server = server;
        this.dashboard = dashboard;
    }
    async resolveWebviewView(webviewView) {
        webviewView.webview.options = { enableScripts: true };
        const subscription = this.dashboard.onDidChangeModule(() => { void this.refresh(webviewView); });
        webviewView.onDidDispose(() => subscription.dispose());
        webviewView.webview.onDidReceiveMessage(async (message) => {
            switch (message.command) {
                case 'pivot':
                    await this.dashboard.openUtility('pivot');
                    await this.refresh(webviewView);
                    break;
                case 'files':
                    await this.dashboard.openUtility('files');
                    await this.refresh(webviewView);
                    break;
                case 'semantic':
                    await this.dashboard.openUtility('semantic');
                    await this.refresh(webviewView);
                    break;
                case 'notebooks':
                    await this.dashboard.openUtility('notebooks');
                    await this.refresh(webviewView);
                    break;
                case 'pipelines':
                    await this.dashboard.openUtility('pipelines');
                    await this.refresh(webviewView);
                    break;
                case 'check':
                    await vscode.commands.executeCommand('validationSimulator.checkPrerequisites');
                    break;
            }
        });
        await this.refresh(webviewView);
    }
    async refresh(webviewView) {
        const healthy = this.server.isRunning();
        const nonce = String(Date.now());
        const status = healthy ? 'Running' : 'Stopped';
        const statusClass = healthy ? 'running' : 'stopped';
        webviewView.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <style>
    body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 12px; }
    h2 { margin: 8px 0; font-size: 15px; } .muted { color: var(--vscode-descriptionForeground); line-height: 1.4; }
    .status { display:inline-block; border-radius:999px; padding:3px 8px; font-size:11px; }
    .running { background:rgba(45,164,78,.18); color:var(--vscode-testing-iconPassed); }
    .stopped { background:rgba(176,176,176,.18); color:var(--vscode-descriptionForeground); }
    button { width:100%; box-sizing:border-box; margin:5px 0; padding:7px 10px; border:0; border-radius:4px;
      background:var(--vscode-button-background); color:var(--vscode-button-foreground); cursor:pointer; }
    button.secondary { background:var(--vscode-button-secondaryBackground); color:var(--vscode-button-secondaryForeground); }
    button.active {
      background:var(--vscode-button-background);
      color:var(--vscode-button-foreground);
      box-shadow: inset 3px 0 0 var(--vscode-focusBorder);
      font-weight:600;
    }
    button.secondary.active {
      background:var(--vscode-button-background);
      color:var(--vscode-button-foreground);
    }
  </style>
</head>
<body>
  <h2>Validation Simulator</h2>
  <p class="muted">Pivot, CSV/XLSX, model, notebook and pipeline comparison</p>
  <p>Status: <span class="status ${statusClass}">${status}</span></p>
  <button id="check" class="secondary">Check Prerequisites</button>
  <button id="pivot" class="secondary${this.dashboard.activeModule === 'pivot' ? ' active' : ''}" aria-pressed="${this.dashboard.activeModule === 'pivot'}">Pivot Validation</button>
  <button id="files" class="secondary${this.dashboard.activeModule === 'files' ? ' active' : ''}" aria-pressed="${this.dashboard.activeModule === 'files'}">Excel / CSV Comparison</button>
  <button id="semantic" class="secondary${this.dashboard.activeModule === 'semantic' ? ' active' : ''}" aria-pressed="${this.dashboard.activeModule === 'semantic'}">Semantic Model Comparison</button>
  <button id="notebooks" class="secondary${this.dashboard.activeModule === 'notebooks' ? ' active' : ''}" aria-pressed="${this.dashboard.activeModule === 'notebooks'}">Notebook Comparison</button>
  <button id="pipelines" class="secondary${this.dashboard.activeModule === 'pipelines' ? ' active' : ''}" aria-pressed="${this.dashboard.activeModule === 'pipelines'}">Pipeline Comparison</button>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    for (const id of ['pivot','files','semantic','notebooks','pipelines','check']) {
      document.getElementById(id).addEventListener('click', () => vscode.postMessage({ command: id }));
    }
  </script>
</body>
</html>`;
    }
}
exports.DashboardViewProvider = DashboardViewProvider;
//# sourceMappingURL=dashboard.js.map