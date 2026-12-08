import * as http from 'http';
import * as vscode from 'vscode';
import { ChildProcess, spawn } from 'child_process';
import * as path from 'path';
import { stat } from 'fs/promises';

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
        const config = vscode.workspace.getConfiguration('validationSimulator');
        return this.getSpringJar() ? config.get<number>('springPort', 8080) : config.get<number>('port', 5179);
    }

    private getSpringJar(): string {
        return vscode.workspace.getConfiguration('validationSimulator').get<string>('springBootJar', '').trim();
    }

    private getNodeExecutable(): string {
        const configured = vscode.workspace.getConfiguration('validationSimulator').get<string>('nodePath', '').trim();
        return configured || (process.platform === 'win32' ? 'node.exe' : 'node');
    }

    private async startProcess(): Promise<boolean> {
        const port = this.getPort();
        const config = vscode.workspace.getConfiguration('validationSimulator');
        const jar = this.getSpringJar();
        const spring = Boolean(jar);
        if (spring && (!path.isAbsolute(jar) || !jar.toLowerCase().endsWith('.jar')
                || !await stat(jar).then((file) => file.isFile(), () => false))) {
            void vscode.window.showErrorMessage('Configure validationSimulator.springBootJar with the absolute path to the packaged backend.');
            return false;
        }
        const javaName = process.platform === 'win32' ? 'java.exe' : 'java';
        const executable = spring
            ? config.get<string>('javaPath', '').trim() || (process.env.JAVA_HOME
                ? path.join(process.env.JAVA_HOME, 'bin', javaName) : javaName)
            : this.getNodeExecutable();
        const args = spring
            ? ['-jar', jar, '--spring.profiles.active=local', '--server.address=127.0.0.1', `--server.port=${port}`]
            : ['--use-system-ca', path.join(this.extensionRoot, 'server.js')];
        const env = { ...process.env, PORT: String(port) };

        this.output.appendLine(`Starting Validation Simulator at ${this.getUrl()} using ${spring ? 'Spring Boot' : 'Node.js'}`);
        const child = spawn(executable, args, {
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
            const setting = spring ? 'validationSimulator.javaPath' : 'validationSimulator.nodePath';
            void vscode.window.showErrorMessage(
                `Could not start Validation Simulator: ${error.message}. Check ${setting}.`,
                'Open Settings'
            ).then((selection) => {
                if (selection === 'Open Settings') {
                    void vscode.commands.executeCommand('workbench.action.openSettings', setting);
                }
            });
        });
        child.on('exit', (code, signal) => {
            if (this.process === child) {
                this.process = undefined;
                this.startedByExtension = false;
            }
            const reason = signal ? `signal ${signal}` : `code ${code}`;
            this.output.appendLine(`Server exited (${reason})`);
        });

        const waitSeconds = spring ? 60 : 15;
        const deadline = Date.now() + waitSeconds * 1000;
        while (Date.now() < deadline) {
            if (child.exitCode !== null || child.signalCode !== null || !child.pid) break;
            if (await this.isHealthy()) {
                this.output.appendLine('Validation Simulator is ready.');
                this.startedByExtension = true;
                return true;
            }
            await new Promise((resolve) => setTimeout(resolve, 200));
        }

        await this.stop();
        void vscode.window.showErrorMessage(`Validation Simulator did not start successfully within ${waitSeconds} seconds. Check the Output panel.`);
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
