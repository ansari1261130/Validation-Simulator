import * as http from 'http';
import * as vscode from 'vscode';
import { ChildProcess, spawn } from 'child_process';
import * as path from 'path';

export class ServerManager implements vscode.Disposable {
    private process: ChildProcess | undefined;
    private starting: Promise<boolean> | undefined;
    private startedByExtension = false;

    constructor(
        private readonly extensionRoot: string,
        private readonly output: vscode.OutputChannel
    ) {}

    public async start(): Promise<boolean> {
        if (await this.isHealthy()) {
            this.startedByExtension = true;
            return true;
        }
        if (this.starting) return this.starting;

        this.starting = this.startProcess();
        try {
            return await this.starting;
        } finally {
            this.starting = undefined;
        }
    }

    public async stop(): Promise<void> {
        if (!this.process) {
            this.startedByExtension = false;
            return;
        }
        const processToStop = this.process;
        this.process = undefined;
        this.startedByExtension = false;
        processToStop.kill();
        await this.waitForExit(processToStop, 3000);
    }

    public isRunning(): boolean {
        return this.startedByExtension;
    }

    public dispose(): void {
        void this.stop();
    }

    public async isHealthy(): Promise<boolean> {
        const port = this.getPort();
        return new Promise((resolve) => {
            const request = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 600 }, (response) => {
                response.resume();
                resolve(response.statusCode === 200);
            });
            request.on('timeout', () => {
                request.destroy();
                resolve(false);
            });
            request.on('error', () => resolve(false));
        });
    }

    public getUrl(): string {
        return `http://localhost:${this.getPort()}`;
    }

    public getPort(): number {
        return vscode.workspace.getConfiguration('validationSimulator').get<number>('port', 5179);
    }

    private getNodeExecutable(): string {
        const configured = vscode.workspace.getConfiguration('validationSimulator').get<string>('nodePath', '').trim();
        return configured || (process.platform === 'win32' ? 'node.exe' : 'node');
    }

    private async startProcess(): Promise<boolean> {
        const port = this.getPort();
        const nodeExecutable = this.getNodeExecutable();
        const serverPath = path.join(this.extensionRoot, 'server.js');
        const env = { ...process.env, PORT: String(port) };

        this.output.appendLine(`Starting Validation Simulator at ${this.getUrl()} using ${nodeExecutable}`);
        const child = spawn(nodeExecutable, ['--use-system-ca', serverPath], {
            cwd: this.extensionRoot,
            env,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        this.process = child;

        child.stdout?.on('data', (data) => this.output.append(data.toString()));
        child.stderr?.on('data', (data) => this.output.append(data.toString()));
        child.on('error', (error) => {
            this.output.appendLine(`Server process error: ${error.message}`);
            void vscode.window.showErrorMessage(
                `Could not start Validation Simulator: ${error.message}. Configure validationSimulator.nodePath if Node.js is not on PATH.`,
                'Open Settings'
            ).then((selection) => {
                if (selection === 'Open Settings') {
                    void vscode.commands.executeCommand('workbench.action.openSettings', 'validationSimulator.nodePath');
                }
            });
        });
        child.on('exit', (code, signal) => {
            if (this.process === child) this.process = undefined;
            const reason = signal ? `signal ${signal}` : `code ${code}`;
            this.output.appendLine(`Server exited (${reason})`);
        });

        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
            if (await this.isHealthy()) {
                this.output.appendLine('Validation Simulator is ready.');
                this.startedByExtension = true;
                return true;
            }
            await new Promise((resolve) => setTimeout(resolve, 200));
        }

        await this.stop();
        void vscode.window.showErrorMessage('Validation Simulator did not become ready within 15 seconds. Check the Output panel.');
        return false;
    }

    private waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
        return new Promise((resolve) => {
            if (child.exitCode !== null) return resolve();
            const timer = setTimeout(resolve, timeoutMs);
            child.once('exit', () => {
                clearTimeout(timer);
                resolve();
            });
        });
    }
}
