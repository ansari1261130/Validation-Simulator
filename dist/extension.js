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
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const serverManager_1 = require("./serverManager");
const dashboard_1 = require("./dashboard");
async function activate(context) {
    const output = vscode.window.createOutputChannel('Validation Simulator');
    const server = new serverManager_1.ServerManager(context.extensionPath, output);
    const dashboard = new dashboard_1.Dashboard(context, server);
    const openModule = async (module) => {
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Opening Validation Simulator' }, async () => {
            const ready = await server.start();
            if (!ready)
                return;
            const url = `${server.getUrl()}/?module=${module}`;
            const openInBrowser = vscode.workspace.getConfiguration('validationSimulator')
                .get('openInBrowser', true);
            if (openInBrowser) {
                await vscode.env.openExternal(vscode.Uri.parse(url));
            }
            else {
                await dashboard.openUtility(module);
            }
        });
    };
    context.subscriptions.push(output, server);
    dashboard.showWelcome();
    await vscode.commands.executeCommand('workbench.view.extension.validationSimulator');
    context.subscriptions.push(vscode.window.registerWebviewViewProvider('validationSimulator.sidebar', new dashboard_1.DashboardViewProvider(server, dashboard)));
    context.subscriptions.push(vscode.commands.registerCommand('validationSimulator.showDashboard', () => dashboard.show()), vscode.commands.registerCommand('validationSimulator.start', async () => {
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Starting Validation Simulator' }, async () => {
            const ready = await server.start();
            if (ready) {
                void vscode.window.showInformationMessage(`Validation Simulator is running at ${server.getUrl()}`);
            }
        });
    }), vscode.commands.registerCommand('validationSimulator.stop', async () => {
        await server.stop();
        void vscode.window.showInformationMessage('Validation Simulator server stopped.');
    }), vscode.commands.registerCommand('validationSimulator.openPivot', () => openModule('pivot')), vscode.commands.registerCommand('validationSimulator.openFiles', () => openModule('files')), vscode.commands.registerCommand('validationSimulator.openSemantic', () => openModule('semantic')), vscode.commands.registerCommand('validationSimulator.openNotebooks', () => openModule('notebooks')), vscode.commands.registerCommand('validationSimulator.openPipelines', () => openModule('pipelines')), vscode.commands.registerCommand('validationSimulator.open', async () => {
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Opening Validation Simulator' }, async () => {
            const ready = await server.start();
            if (!ready)
                return;
            const openInBrowser = vscode.workspace.getConfiguration('validationSimulator')
                .get('openInBrowser', true);
            if (openInBrowser) {
                await vscode.env.openExternal(vscode.Uri.parse(server.getUrl()));
            }
            else {
                await vscode.commands.executeCommand('simpleBrowser.show', server.getUrl());
            }
        });
    }), vscode.commands.registerCommand('validationSimulator.checkPrerequisites', async () => {
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Checking Validation Simulator prerequisites' }, async () => {
            try {
                const ready = await server.start();
                if (!ready)
                    return;
                const response = await fetch(`${server.getUrl()}/api/prereqs`, { method: 'POST' });
                if (!response.ok)
                    throw new Error(`Prerequisite check failed with HTTP ${response.status}`);
                const result = await response.json();
                const lines = [
                    `Node.js: ${result.node || 'not detected'}`,
                    `PowerShell: ${result.powershell || 'not detected'}`,
                    `Az.Accounts: ${result.azAccounts ? 'installed' : 'not detected'}`,
                    `Azure CLI: ${result.azCli ? 'installed' : 'not detected'}`,
                    `SqlServer module: ${result.sqlServer ? 'installed' : 'not detected'}`
                ];
                output.appendLine(lines.join('\n'));
                output.show(true);
                void vscode.window.showInformationMessage(result.powershell
                    ? 'Prerequisite scan completed. See the Validation Simulator output channel.'
                    : 'Prerequisite scan completed. PowerShell was not detected; demo and file workflows may still work.');
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                output.appendLine(`Prerequisite check error: ${message}`);
                output.show(true);
                void vscode.window.showErrorMessage(`Could not check prerequisites: ${message}`);
            }
        });
    }));
}
async function deactivate() {
    // Server disposal is registered through the extension context.
}
//# sourceMappingURL=extension.js.map