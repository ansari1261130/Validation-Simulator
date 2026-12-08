'use strict';
const { spawn } = require('child_process');
const path = require('path');
const pbirest = require('./pbirest');
const { resolvePowerShell } = require('./powershell');

const PS_DIR = path.join(__dirname, '..', 'ps');
const POWERSHELL = resolvePowerShell();
const PS_BASE_ARGS = ['-NoProfile', '-ExecutionPolicy', 'Bypass'];
const SIGN_IN_HINT =
  ' Sign in once from a PowerShell window with "Connect-AzAccount" (or "az login"), then press Connect again — or paste an access token under "Advanced: sign-in / token".';

class Worker {
  constructor(key) {
    this.key = key;
    this.proc = null;
    this.pending = new Map();
    this.seq = 0;
    this.buf = '';
    this.stderr = '';
  }

  start() {
    const proc = spawn(POWERSHELL, [...PS_BASE_ARGS, '-NonInteractive', '-File', path.join(PS_DIR, 'asworker.ps1')], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = proc;
    this.buf = '';
    this.stderr = '';
    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      this.buf += chunk;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        const p = this.pending.get(msg.id);
        if (!p) continue;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        msg.ok ? p.resolve(msg.data) : p.reject(new Error(msg.error || 'Worker error'));
      }
    });
    proc.stderr.on('data', (d) => { this.stderr = (this.stderr + d).slice(-4000); });
    proc.on('exit', (code) => {
      if (this.proc === proc) this.proc = null;
      const detail = this.stderr.trim() || `exit code ${code}`;
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(`Analysis Services worker stopped: ${detail}`)); }
      this.pending.clear();
    });
    proc.on('error', (e) => {
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(e); }
      this.pending.clear();
      this.proc = null;
    });
  }

  request(payload, timeoutMs = 300000) {
    if (!this.proc) this.start();
    const id = ++this.seq;
    const line = Buffer.from(JSON.stringify({ id, ...payload }), 'utf8').toString('base64') + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for Analysis Services.`));
        this.stop();
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(line);
    });
  }

  stop() {
    if (this.proc) { try { this.proc.kill(); } catch {} this.proc = null; }
  }
}

const workers = new Map();
function workerFor(server) {
  const key = String(server).toLowerCase();
  if (!workers.has(key)) workers.set(key, new Worker(key));
  return workers.get(key);
}

const tokenCache = new Map(); // resource -> { token, expires: ISO, account, source }

function resourceFor(server) {
  if (server === 'https://api.fabric.microsoft.com') return 'https://api.fabric.microsoft.com';
  if (/^powerbi:\/\//i.test(server)) return 'https://analysis.windows.net/powerbi/api';
  const m = /^asazure:\/\/([^/]+)/i.exec(server);
  return m ? `https://${m[1]}` : null;
}

function jwtExpiry(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    if (payload.exp) return new Date(payload.exp * 1000).toISOString();
  } catch {}
  return new Date(Date.now() + 50 * 60 * 1000).toISOString();
}

function runTokenScript(resource, timeoutMs = 5 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(POWERSHELL, [...PS_BASE_ARGS, '-File', path.join(PS_DIR, 'gettoken.ps1'), '-Resource', resource], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { proc.kill(); reject(new Error(`Sign-in timed out after 5 minutes.${SIGN_IN_HINT}`)); }, timeoutMs);
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('exit', () => {
      clearTimeout(timer);
      const last = out.trim().split(/\r?\n/).filter((l) => l.startsWith('{')).pop();
      if (!last) return reject(new Error(`Could not obtain a token. ${err.trim().slice(-400)}${SIGN_IN_HINT}`));
      try {
        const r = JSON.parse(last);
        r.ok ? resolve(r) : reject(new Error(`Could not obtain a token. ${r.error}.${SIGN_IN_HINT}`));
      } catch (e) { reject(e); }
    });
  });
}

const pendingTokens = new Map();

// Returns null for servers that use Windows integrated auth (on-prem SSAS).
async function getToken(server, userToken) {
  const resource = resourceFor(server);
  if (!resource) return null;
  if (userToken) return { token: userToken.trim(), expires: jwtExpiry(userToken.trim()), source: 'pasted token' };
  const cached = tokenCache.get(resource);
  if (cached && new Date(cached.expires).getTime() - Date.now() > 5 * 60 * 1000) return cached;
  if (!pendingTokens.has(resource)) {
    pendingTokens.set(
      resource,
      runTokenScript(resource)
        .then((r) => {
          const entry = { token: r.token, expires: r.expiresOn, account: r.account, source: r.source };
          tokenCache.set(resource, entry);
          return entry;
        })
        .finally(() => pendingTokens.delete(resource))
    );
  }
  return pendingTokens.get(resource);
}

async function call(conn, action, extra = {}, timeoutMs) {
  const auth = await getToken(conn.server, conn.token);
  if (/^powerbi:\/\//i.test(conn.server) && action !== 'modelQuery') return pbirest.call(conn, auth.token, action, extra);
  return workerFor(conn.server).request(
    { action: action === 'modelQuery' ? 'query' : action, server: conn.server, catalog: conn.catalog || '', token: auth ? auth.token : '', expires: auth ? auth.expires : '', ...extra },
    timeoutMs
  ).catch((e) => {
    if (/connection cannot be made|server is running/i.test(e.message)) {
      throw new Error(`Cannot reach "${conn.server}". Check the server name and that you are on the Microsoft corporate network / VPN (the host must resolve and port 2383 must be open).`);
    }
    throw e;
  });
}

function shutdown() {
  for (const w of workers.values()) w.stop();
}

module.exports = { call, getToken, resourceFor, shutdown };
