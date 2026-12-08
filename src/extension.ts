import * as vscode from 'vscode';
import { ServerManager } from './serverManager';
import { ComparisonModule, Dashboard, DashboardViewProvider } from './dashboard';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    const output = vscode.window.createOutputChannel('Validation Simulator');
    const server = new ServerManager(context.extensionPath, output);
    const dashboard = new Dashboard(context, server);

    const openModule = async (module: ComparisonModule): Promise<void> => {
        await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Opening Validation Simulator' },
            async () => {
                const ready = await server.start();
                if (!ready) return;
                const url = `${server.getUrl()}/?module=${module}`;
                const openInBrowser = vscode.workspace.getConfiguration('validationSimulator')
                    .get<boolean>('openInBrowser', true);
                if (openInBrowser) {
                    await vscode.env.openExternal(vscode.Uri.parse(url));
                } else {
                    await dashboard.openUtility(module);
                }
            }
        );
    };

    context.subscriptions.push(output, server);
    dashboard.showWelcome();
    await vscode.commands.executeCommand('workbench.view.extension.validationSimulator');

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            'validationSimulator.sidebar',
            new DashboardViewProvider(server, dashboard)
        )
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('validationSimulator.showDashboard', () => dashboard.show()),
        vscode.commands.registerCommand('validationSimulator.start', async () => {
            await vscode.window.withProgress(
                { location: vscode.ProgressLocation.Notification, title: 'Starting Validation Simulator' },
                async () => {
                    const ready = await server.start();
                    if (ready) {
                        void vscode.window.showInformationMessage(`Validation Simulator is running at ${server.getUrl()}`);
                    }
                }
            );
        }),
        vscode.commands.registerCommand('validationSimulator.stop', async () => {
            await server.stop();
            void vscode.window.showInformationMessage('Validation Simulator server stopped.');
        }),
        vscode.commands.registerCommand('validationSimulator.openPivot', () => openModule('pivot')),
        vscode.commands.registerCommand('validationSimulator.openFiles', () => openModule('files')),
        vscode.commands.registerCommand('validationSimulator.openSemantic', () => openModule('semantic')),
        vscode.commands.registerCommand('validationSimulator.openNotebooks', () => openModule('notebooks')),
        vscode.commands.registerCommand('validationSimulator.openPipelines', () => openModule('pipelines')),
        vscode.commands.registerCommand('validationSimulator.open', async () => {
            await vscode.window.withProgress(
                { location: vscode.ProgressLocation.Notification, title: 'Opening Validation Simulator' },
                async () => {
                    const ready = await server.start();
                    if (!ready) return;
                    const openInBrowser = vscode.workspace.getConfiguration('validationSimulator')
                        .get<boolean>('openInBrowser', true);
                    if (openInBrowser) {
                        await vscode.env.openExternal(vscode.Uri.parse(server.getUrl()));
                    } else {
                        await vscode.commands.executeCommand(
                            'simpleBrowser.show',
                            server.getUrl()
                        );
                    }
                }
            );
        }),
        vscode.commands.registerCommand('validationSimulator.checkPrerequisites', async () => {
            await vscode.window.withProgress(
                { location: vscode.ProgressLocation.Notification, title: 'Checking Validation Simulator prerequisites' },
                async () => {
                    try {
                        const ready = await server.start();
                        if (!ready) return;
                        const response = await fetch(`${server.getUrl()}/api/prereqs`, { method: 'POST' });
                        if (!response.ok) throw new Error(`Prerequisite check failed with HTTP ${response.status}`);
                        const result = await response.json() as {
                            node: string;
                            powershell: string;
                            azAccounts: boolean;
                            azCli: boolean;
                            sqlServer: boolean;
                        };
                        const lines = [
                            `Node.js: ${result.node || 'not detected'}`,
                            `PowerShell: ${result.powershell || 'not detected'}`,
                            `Az.Accounts: ${result.azAccounts ? 'installed' : 'not detected'}`,
                            `Azure CLI: ${result.azCli ? 'installed' : 'not detected'}`,
                            `SqlServer module: ${result.sqlServer ? 'installed' : 'not detected'}`
                        ];
                        output.appendLine(lines.join('\n'));
                        output.show(true);
                        void vscode.window.showInformationMessage(
                            result.powershell
                                ? 'Prerequisite scan completed. See the Validation Simulator output channel.'
                                : 'Prerequisite scan completed. PowerShell was not detected; demo and file workflows may still work.'
                        );
                    } catch (error) {
                        const message = error instanceof Error ? error.message : String(error);
                        output.appendLine(`Prerequisite check error: ${message}`);
                        output.show(true);
                        void vscode.window.showErrorMessage(`Could not check prerequisites: ${message}`);
                    }
                }
            );
        })
    );
}

export async function deactivate(): Promise<void> {
    // Server disposal is registered through the extension context.
}
