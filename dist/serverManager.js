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
exports.ServerManager = void 0;
const http = __importStar(require("http"));
const vscode = __importStar(require("vscode"));
const child_process_1 = require("child_process");
const path = __importStar(require("path"));
class ServerManager {
    extensionRoot;
    output;
    process;
    starting;
    startedByExtension = false;
    constructor(extensionRoot, output) {
        this.extensionRoot = extensionRoot;
        this.output = output;
    }
    async start() {
        if (await this.isHealthy()) {
            this.startedByExtension = true;
            return true;
        }
        if (this.starting)
            return this.starting;
        this.starting = this.startProcess();
        try {
            return await this.starting;
        }
        finally {
            this.starting = undefined;
        }
    }
    async stop() {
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
    isRunning() {
        return this.startedByExtension;
    }
    dispose() {
        void this.stop();
    }
    async isHealthy() {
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
    getUrl() {
        return `http://localhost:${this.getPort()}`;
    }
    getPort() {
        return vscode.workspace.getConfiguration('validationSimulator').get('port', 5179);
    }
    getNodeExecutable() {
        const configured = vscode.workspace.getConfiguration('validationSimulator').get('nodePath', '').trim();
        return configured || (process.platform === 'win32' ? 'node.exe' : 'node');
    }
    async startProcess() {
        const port = this.getPort();
        const nodeExecutable = this.getNodeExecutable();
        const serverPath = path.join(this.extensionRoot, 'server.js');
        const env = { ...process.env, PORT: String(port) };
        this.output.appendLine(`Starting Validation Simulator at ${this.getUrl()} using ${nodeExecutable}`);
        const child = (0, child_process_1.spawn)(nodeExecutable, ['--use-system-ca', serverPath], {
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
            void vscode.window.showErrorMessage(`Could not start Validation Simulator: ${error.message}. Configure validationSimulator.nodePath if Node.js is not on PATH.`, 'Open Settings').then((selection) => {
                if (selection === 'Open Settings') {
                    void vscode.commands.executeCommand('workbench.action.openSettings', 'validationSimulator.nodePath');
                }
            });
        });
        child.on('exit', (code, signal) => {
            if (this.process === child)
                this.process = undefined;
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
    waitForExit(child, timeoutMs) {
        return new Promise((resolve) => {
            if (child.exitCode !== null)
                return resolve();
            const timer = setTimeout(resolve, timeoutMs);
            child.once('exit', () => {
                clearTimeout(timer);
                resolve();
            });
        });
    }
}
exports.ServerManager = ServerManager;
//# sourceMappingURL=serverManager.js.map