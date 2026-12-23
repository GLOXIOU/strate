import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest, LATEST_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { bus } from '../core/bus.js';
import { log } from '../core/log.js';
import { userDir } from '../core/paths.js';
import { readJson, uid, writeJson } from '../core/util.js';
import * as store from '../project/store.js';
import { INSTRUCTIONS } from './guide.js';
import { TOOLS } from './tools.js';

const VERSION = '1.0.0';
const sessions = new Map();
const activity = [];
let server = null;
let port = null;
let current = () => null;

export const setCurrent = (fn) => { current = fn; };
export const url = (project = null) => `http://127.0.0.1:${port}/mcp${project ? `/${project}` : ''}`;

const NAMES = [[/claude-code/, 'Claude Code', 'claude-code'], [/claude/, 'Claude', 'claude-desktop'], [/codex/, 'Codex', 'codex'], [/cursor/, 'Cursor', 'cursor'], [/gemini/, 'Gemini', 'gemini'], [/vscode|visual studio/, 'VS Code', 'vscode'], [/chatgpt|openai/, 'ChatGPT', 'chatgpt']];
const who = (info) => NAMES.find(([r]) => r.test(String(info?.name || '').toLowerCase()));
const nice = (info) => who(info)?.[1] || info?.name || 'IA';

const streaming = (s) => !!s.transport?._webStandardTransport?._streamMapping?.has('_GET_stream');

export function clients() {
  const now = Date.now();
  for (const [id, s] of sessions) if (!streaming(s) && now - s.seen > 24 * 3600e3) { sessions.delete(id); s.transport?.close(); }
  return [...sessions.values()].filter((s) => !s.internal && !s.probe).map((s) => ({ id: s.id, name: s.name, kind: who(s.info)?.[2] || null, calls: s.calls, active: streaming(s) || now - s.seen < 600e3, at: s.seen }));
}

export const history = () => activity.slice(-60);

function known() { return readJson(userDir('cache', 'sessions.json'), {}); }

function remember(s) {
  const k = known();
  k[s.id] = { info: s.info, project: s.project, at: Date.now() };
  for (const id of Object.keys(k).sort((a, b) => k[b].at - k[a].at).slice(30)) delete k[id];
  writeJson(userDir('cache', 'sessions.json'), k, false);
}

function context(s) {
  const id = () => {
    const p = s.internal ? s.bound : s.project && store.has(s.project) ? s.project : current();
    if (!p || !store.has(p)) throw new Error('No project open in Strate: call new_project or open_project first.');
    return p;
  };
  return { internal: s.internal, name: s.name, id, project: () => store.get(id()), use: (p) => { s.project = p; remember(s); } };
}

export async function call(name, args, s) {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`Unknown tool ${name}`);
  const ctx = context(s);
  const entry = { id: uid('a', 6), tool: name, title: args?.title || t.title, client: s.name, internal: s.internal, project: null, at: Date.now(), state: 'run' };
  if (!t.free) entry.project = ctx.id();
  activity.push(entry);
  if (activity.length > 200) activity.splice(0, 100);
  bus.emit('activity', entry);
  try {
    const r = await t.run(z.object(t.schema).parse(args || {}), ctx);
    entry.state = r.error ? 'error' : 'done';
    return r;
  } catch (e) {
    entry.state = 'error';
    entry.error = e.issues ? e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : e.message;
    throw new Error(entry.error);
  } finally {
    entry.ms = Date.now() - entry.at;
    bus.emit('activity', entry);
  }
}

function content(r) {
  const out = [];
  if (r.text) out.push({ type: 'text', text: r.text });
  if (r.json !== undefined) out.push({ type: 'text', text: JSON.stringify(r.json) });
  out.push(...(r.images || []));
  return out.length ? out : [{ type: 'text', text: 'ok' }];
}

function make(s) {
  const m = new McpServer({ name: 'strate', version: VERSION, title: 'Strate' }, s.internal ? {} : { instructions: INSTRUCTIONS });
  for (const t of TOOLS) {
    if (s.internal && t.free && t.name !== 'find_printer') continue;
    m.registerTool(t.name, { title: t.title, description: t.description, inputSchema: t.schema, annotations: { readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false } }, async (args, extra) => {
      s.calls++;
      s.seen = Date.now();
      s.probe = false;
      const token = extra?._meta?.progressToken;
      const timer = token === undefined ? null : setInterval(() => extra.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: Math.round((Date.now() - s.seen) / 1000) } }).catch(() => {}), 10000);
      try {
        const r = await call(t.name, args, s);
        return { content: content(r), ...(r.error ? { isError: true } : {}) };
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: e.message }] };
      } finally {
        clearInterval(timer);
      }
    });
  }
  m.server.oninitialized = () => {
    s.info = m.server.getClientVersion() || s.info;
    if (!s.internal) s.name = nice(s.info);
    if (!s.internal && s.id) remember(s);
    setTimeout(() => { if (!s.closed && s.probe) { s.probe = false; bus.emit('clients'); } }, 2500).unref();
  };
  return m;
}

async function create({ info = null, id = null, bound = null, project = null } = {}) {
  const s = { id, info, bound, internal: !!bound, name: bound ? 'Strate' : nice(info), project, seen: Date.now(), calls: 0, probe: !id, closed: false };
  const t = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => id || randomUUID(),
    onsessioninitialized: (sid) => { s.id = sid; sessions.set(sid, s); },
    onsessionclosed: (sid) => { s.closed = true; sessions.delete(sid); bus.emit('clients'); },
    enableDnsRebindingProtection: true, allowedHosts: [`127.0.0.1:${port}`, `localhost:${port}`],
  });
  t.onclose = () => { s.closed = true; if (sessions.get(s.id) === s) { sessions.delete(s.id); bus.emit('clients'); } };
  s.transport = t;
  s.server = make(s);
  await s.server.connect(t);
  return s;
}

async function revive(sid, bound) {
  const old = known()[sid];
  const s = await create({ info: old?.info, id: sid, bound, project: old?.project });
  const t = s.transport._webStandardTransport;
  t.sessionId = sid;
  t._initialized = true;
  sessions.set(sid, s);
  s.probe = false;
  return s;
}

const json = (res, code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
const rpc = (res, code, n, message) => json(res, code, { jsonrpc: '2.0', error: { code: n, message }, id: null });

async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
}

async function handle(req, res) {
  const o = req.headers.origin;
  if (o && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) return json(res, 403, { error: 'origin not allowed' });
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  if (path === '/health') return json(res, 200, { ok: true, app: 'Strate', version: VERSION });
  const m = path.match(/^\/mcp(?:\/([\w-]+))?$/);
  if (!m) return json(res, 404, { error: 'not found' });
  const bound = m[1] && store.has(m[1]) ? m[1] : null;
  const sid = req.headers['mcp-session-id'];
  const existing = async () => { const s = sessions.get(sid) || await revive(sid, bound); s.seen = Date.now(); return s; };
  if (req.method === 'POST') {
    let data;
    try { data = await body(req); } catch { return rpc(res, 400, -32700, 'Parse error'); }
    if (isInitializeRequest(data)) return (await create({ info: data.params?.clientInfo, bound })).transport.handleRequest(req, res, data);
    if (!sid) return rpc(res, 400, -32000, 'Mcp-Session-Id header is required');
    return (await existing()).transport.handleRequest(req, res, data);
  }
  if (req.method === 'GET') {
    if (!sid) return rpc(res, 400, -32000, 'Mcp-Session-Id header is required');
    res.on('close', () => setTimeout(() => bus.emit('clients'), 50));
    setTimeout(() => bus.emit('clients'), 50);
    return (await existing()).transport.handleRequest(req, res);
  }
  if (req.method === 'DELETE') {
    const s = sessions.get(sid);
    if (!s) return res.writeHead(200).end();
    return s.transport.handleRequest(req, res);
  }
  return res.writeHead(405).end();
}

export function start(wanted) {
  const listen = (p) => new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => handle(req, res).catch((e) => { log.error('mcp', e); if (!res.headersSent) json(res, 500, { error: e.message }); }));
    srv.requestTimeout = 0;
    srv.on('error', reject);
    srv.listen(p, '127.0.0.1', () => { server = srv; port = srv.address().port; resolve(port); });
  });
  return listen(wanted).catch((e) => {
    log.warn('mcp port', wanted, e.code);
    return listen(0);
  });
}

export async function publish(app, env = {}) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const s = { id: null, info: null, internal: false, calls: 0, seen: Date.now(), probe: false, closed: true };
  const c = new Client({ name: 'strate', version: VERSION });
  await make(s).connect(b);
  await c.connect(a);
  const { tools } = await c.listTools();
  writeJson(userDir('mcp.json'), {
    url: url(), app, env, versions: SUPPORTED_PROTOCOL_VERSIONS, tools,
    initialize: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: c.getServerCapabilities(), serverInfo: c.getServerVersion(), instructions: c.getInstructions() },
  }, false);
  await c.close();
}

export async function stop() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await Promise.race([Promise.allSettled([...sessions.values()].map((s) => s.transport.close())), wait(700)]);
  sessions.clear();
  if (server) { server.closeAllConnections(); server.close(); }
  server = null;
}

export const status = () => ({ port, url: port ? url() : null, clients: clients() });
