#!/usr/bin/env node
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = os.homedir();
const roaming = { win32: process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), darwin: path.join(home, 'Library', 'Application Support') }[process.platform] || process.env.XDG_CONFIG_HOME || path.join(home, '.config');
const CARD = path.join(process.env.STRATE_HOME || path.join(roaming, 'Strate'), 'mcp.json');
const DOWN = 'Strate is not running and could not be started. Ask the user to open the Strate app, then try again.';

let session = null;
let version = null;
let first = null;
let joining = null;
let waking = null;

const card = () => { try { return JSON.parse(fs.readFileSync(CARD, 'utf8')); } catch { return null; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const write = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);

function alive() {
  const c = card();
  if (!c?.url) return Promise.resolve(false);
  return fetch(new URL('/health', c.url), { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
}

function wake() {
  waking ||= (async () => {
    const c = card();
    if (!c?.app?.length) return false;
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|NODE_OPTIONS$)/.test(k)));
    const p = spawn(c.app[0], c.app.slice(1), { detached: true, stdio: 'ignore', env: { ...env, ...c.env } });
    p.on('error', () => {});
    p.unref();
    for (let i = 0; i < 140; i++) {
      await sleep(250);
      if (await alive()) return true;
    }
    return false;
  })().finally(() => { waking = null; });
  return waking;
}

async function stream(res) {
  const out = [];
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
      const data = buf.slice(0, i).split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      buf = buf.slice(i + 2);
      if (!data) continue;
      const m = JSON.parse(data);
      if (m.method) write(m); else out.push(m);
    }
  }
  return out;
}

async function send(msg) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (session && msg.method !== 'initialize') headers['mcp-session-id'] = session;
  if (version && msg.method !== 'initialize') headers['mcp-protocol-version'] = version;
  const res = await fetch(card().url, { method: 'POST', headers, body: JSON.stringify(msg) });
  session = res.headers.get('mcp-session-id') || session;
  if (res.status === 202 || res.status === 204) return [];
  if ((res.headers.get('content-type') || '').includes('text/event-stream')) return stream(res);
  const text = await res.text();
  return text ? [].concat(JSON.parse(text)) : [];
}

function join() {
  if (session) return Promise.resolve();
  joining ||= (async () => {
    const params = first?.params || { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'strate-mcp', version: '1.0.0' } };
    const [r] = await send({ jsonrpc: '2.0', id: `strate-${Date.now()}`, method: 'initialize', params });
    version = r?.result?.protocolVersion || null;
    await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  })().finally(() => { joining = null; });
  return joining;
}

async function answer(msg) {
  if (msg.method === 'ping') return [{ jsonrpc: '2.0', id: msg.id, result: {} }];
  if (msg.method === 'initialize') first = msg;
  const up = await alive();
  if (msg.id === undefined) return up && session && msg.method !== 'notifications/initialized' ? send(msg) : [];
  if (!up) {
    const c = card();
    if (msg.method === 'initialize' && c?.initialize) return [{ jsonrpc: '2.0', id: msg.id, result: { ...c.initialize, protocolVersion: c.versions.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : c.initialize.protocolVersion } }];
    if (msg.method === 'tools/list' && c?.tools) return [{ jsonrpc: '2.0', id: msg.id, result: { tools: c.tools } }];
    if (msg.method !== 'tools/call' || !(await wake())) throw new Error(DOWN);
  }
  if (msg.method === 'initialize') {
    const out = await send(msg);
    version = out[0]?.result?.protocolVersion || null;
    await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return out;
  }
  await join();
  return send(msg);
}

async function handle(msg) {
  try {
    for (const r of await answer(msg)) write(r);
  } catch (e) {
    if (msg.id !== undefined) write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: e.cause ? `Strate: ${e.cause.code || e.cause.message}` : e.message } });
  }
}

let rest = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  rest += d;
  for (let i = rest.indexOf('\n'); i >= 0; i = rest.indexOf('\n')) {
    const line = rest.slice(0, i).trim();
    rest = rest.slice(i + 1);
    if (line) for (const m of [].concat(JSON.parse(line))) handle(m);
  }
});
process.stdin.on('end', async () => {
  if (session) await fetch(card().url, { method: 'DELETE', headers: { 'mcp-session-id': session }, signal: AbortSignal.timeout(2000) }).catch(() => {});
  setTimeout(() => process.exit(0), 150);
});
setInterval(async () => { if (session && await alive()) send({ jsonrpc: '2.0', id: `ping-${Date.now()}`, method: 'ping' }).catch(() => {}); }, 60000).unref();
