import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { bus } from '../core/bus.js';
import { log } from '../core/log.js';
import { tempDir } from '../core/paths.js';
import { killTree, spawnTracked } from '../core/proc.js';
import { saveSettings, settings } from '../core/settings.js';
import { uid, which } from '../core/util.js';
import * as store from '../project/store.js';
import * as S from '../services.js';
import { SYSTEM } from './guide.js';
import { url } from './mcp.js';
import { describe, dropAsks, tool } from './tools.js';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const chats = new Map();
const meta = { models: null, plan: null, model: null, effort: null, usage: [], limited: null, at: 0, signedOut: false };
const HIDDEN = new Set(['get_project', 'get_photos', 'set_project_info']);

export const info = () => ({ available: !!which('claude'), ...meta });

function lines(onEvent) {
  let rest = '';
  return (d) => {
    rest += d;
    for (let i = rest.indexOf('\n'); i >= 0; i = rest.indexOf('\n')) {
      const line = rest.slice(0, i).trim();
      rest = rest.slice(i + 1);
      if (!line.startsWith('{')) continue;
      onEvent(JSON.parse(line));
    }
  };
}

function control(p) {
  const waiting = new Map();
  return {
    ask(subtype, extra = {}, timeout = 20000) {
      const id = `strate-${randomUUID()}`;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`${subtype}: timeout`)); }, timeout);
        waiting.set(id, { resolve, reject, timer });
        p.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: id, request: { subtype, ...extra } })}\n`);
      });
    },
    settle(r) {
      const w = waiting.get(r?.request_id);
      if (!w) return;
      waiting.delete(r.request_id);
      clearTimeout(w.timer);
      if (r.subtype === 'success') w.resolve(r.response || {}); else w.reject(new Error(r.error || 'refused'));
    },
    close() {
      for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new Error('closed')); }
      waiting.clear();
    },
  };
}

const COMMON = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--restricted', '--setting-sources', '', '--disable-slash-commands', '--no-chrome'];
const env = () => {
  const e = { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'strate', MCP_TOOL_TIMEOUT: '7200000' };
  for (const k of Object.keys(e)) if (/^(ELECTRON_|CLAUDECODE$|CLAUDE_CODE_(SSE|SESSION|CHILD|EXECPATH))/.test(k)) delete e[k];
  return e;
};

function choice() {
  const a = [];
  const s = settings().ai;
  if (s.model) a.push('--model', s.model);
  if (EFFORTS.includes(s.effort)) a.push('--effort', s.effort);
  return a;
}

class Chat {
  constructor(id) {
    this.id = id;
    this.proc = null;
    this.channel = null;
    this.busy = false;
    this.message = null;
    this.known = null;
    this.timer = null;
    this.stopping = false;
  }

  get data() { return store.get(this.id).chat; }

  push(m) {
    const msg = { id: uid('m', 8), at: Date.now(), ...m };
    store.update(this.id, (p) => { p.chat.messages.push(msg); return null; }, { quiet: true });
    return msg;
  }

  emit(now = false) {
    if (now) {
      clearTimeout(this.timer);
      this.timer = null;
      bus.emit('chat', this.state());
    } else if (!this.timer) {
      this.timer = setTimeout(() => { this.timer = null; bus.emit('chat', this.state()); }, 50);
    }
  }

  state() { return { project: this.id, busy: this.busy, messages: store.has(this.id) ? this.data.messages.slice(-160) : [] }; }

  reply() {
    if (!this.message) this.message = this.push({ role: 'ai', blocks: [], done: false });
    return this.message;
  }

  start() {
    const exe = which('claude');
    if (!exe) throw new Error('Claude Code n\'est pas installé sur cet ordinateur.');
    const prompt = path.join(tempDir(), 'system.md');
    fs.writeFileSync(prompt, SYSTEM);
    const args = [
      ...COMMON, '--include-partial-messages', '--mcp-config', JSON.stringify({ mcpServers: { strate: { type: 'http', url: url(this.id) } } }),
      '--tools', 'WebSearch,WebFetch', '--allowedTools', 'mcp__strate', 'WebSearch', 'WebFetch', '--permission-prompts', 'none', '--system-prompt-file', prompt, '-n', `Strate · ${store.get(this.id).name}`, ...choice(),
    ];
    if (this.data.session) args.push('--resume', this.data.session);
    else {
      this.data.session = randomUUID();
      this.known = null;
      args.push('--session-id', this.data.session);
    }
    this.picked = choice().join(' ');
    const p = spawnTracked(exe, args, { cwd: store.folder(this.id), env: env() });
    const ch = control(p);
    this.proc = p;
    this.channel = ch;
    p.stdin.on('error', () => {});
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', lines((e) => this.event(e)));
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.on('error', (e) => { err = e.message; });
    p.on('close', (code) => {
      ch.close();
      log.info('chat closed', this.id, code, err.slice(-400));
      if (this.proc !== p) return;
      this.proc = null;
      this.channel = null;
      if (!this.busy) return;
      if (/No conversation found/i.test(err)) {
        this.data.session = null;
        const again = this.last;
        if (again && !this.retried) {
          this.retried = true;
          this.start();
          this.proc.stdin.write(again);
          return;
        }
      }
      this.end(code ? this.explain(err.trim().split('\n').pop() || `Claude s'est arrêté (code ${code})`) : null);
    });
    ch.ask('initialize').then((r) => { learn(r); return ch.ask('get_settings'); }).then((r) => { applied(r); bus.emit('ai'); }).catch((e) => log.warn('chat init', e.message));
  }

  explain(text) {
    if (/login|logged|authenticat|API key|401|credential/i.test(text)) { meta.signedOut = true; bus.emit('ai'); return 'Claude n\'est pas connecté à ton compte'; }
    if (/\blimit\b/i.test(text)) {
      const at = meta.limited?.resetsAt;
      const day = at && new Date(at).toDateString() !== new Date().toDateString();
      return `Ta limite d'utilisation de Claude est atteinte${at ? `, retour ${day ? `${new Date(at).toLocaleDateString('fr-FR', { weekday: 'long' })} ` : ''}à ${new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : ''}`;
    }
    return text;
  }

  async send(text, { photos = [], selection = [] } = {}) {
    const p = store.get(this.id);
    if (this.busy) throw new Error('Claude travaille encore');
    this.push({ role: 'user', text, photos });
    if (p.status === 'idee') store.update(this.id, { status: 'conception' });
    this.message = null;
    this.busy = true;
    this.stopping = false;
    this.retried = false;
    this.emit(true);
    try {
      const content = [];
      for (const f of photos) content.push({ type: 'image', source: { type: 'base64', media_type: f.endsWith('.png') ? 'image/png' : 'image/jpeg', data: fs.readFileSync(store.inside(this.id, f)).toString('base64') } });
      const state = JSON.stringify(await describe(p));
      if (this.proc && this.picked !== choice().join(' ')) this.close();
      if (!this.proc) this.start();
      const parts = [text];
      if (state !== this.known) parts.push(`<project_state>${state}</project_state>`);
      if (selection.length) parts.push(`<selected_parts>${selection.join(', ')}</selected_parts>`);
      this.known = state;
      content.push({ type: 'text', text: parts.join('\n\n') });
      this.last = `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
      this.proc.stdin.write(this.last);
    } catch (e) {
      this.end(e.message);
    }
  }

  event(e) {
    if (e.type === 'control_response') { this.channel?.settle(e.response); return; }
    if (e.type === 'rate_limit_event') { limits(e.rate_limit_info); return; }
    if (e.type === 'system' && e.subtype === 'init') {
      if (e.model) meta.model = e.model;
      const s = (e.mcp_servers || []).find((x) => x.name === 'strate');
      if (s && s.status === 'failed') log.warn('mcp for chat', s.status);
      return;
    }
    if (e.parent_tool_use_id) return;
    if (e.type === 'stream_event') {
      const ev = e.event || {};
      if (ev.type === 'content_block_start' && ev.content_block?.type === 'text') this.reply().blocks.push({ type: 'text', text: '' });
      else if (ev.type === 'content_block_start' && ev.content_block?.type === 'thinking') this.thinking(true);
      else if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use') { this.step(ev.content_block.id, ev.content_block.name, null); this.partial = { id: ev.content_block.id, json: '' }; }
      else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        const b = this.reply().blocks;
        const last = b[b.length - 1];
        if (last?.type === 'text') last.text += ev.delta.text; else b.push({ type: 'text', text: ev.delta.text });
      } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'input_json_delta' && this.partial) {
        this.partial.json += ev.delta.partial_json;
        const t = this.partial.json.match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/);
        if (t && !this.partial.named) { this.partial.named = true; this.step(this.partial.id, null, { title: JSON.parse(`"${t[1]}"`) }); }
      } else if (ev.type === 'content_block_stop') { this.thinking(false); this.partial = null; }
      this.emit();
      return;
    }
    if (e.type === 'assistant') {
      for (const b of e.message?.content || []) if (b.type === 'tool_use') this.step(b.id, b.name, b.input);
      this.emit();
      return;
    }
    if (e.type === 'user') {
      for (const b of Array.isArray(e.message?.content) ? e.message.content : []) {
        if (b.type !== 'tool_result') continue;
        const { blocks } = this.reply();
        for (const s of blocks) if (s.id === b.tool_use_id) { s.state = b.is_error ? (this.stopping ? 'stop' : 'error') : 'done'; s.ms = Date.now() - s.at; }
        const next = blocks.find((s) => s.type === 'step' && s.state === 'run');
        if (next) next.at = Date.now();
      }
      this.emit();
      return;
    }
    if (e.type === 'result') {
      const failed = e.is_error || (e.subtype && e.subtype !== 'success');
      this.end(failed && !this.stopping ? this.explain(String(e.result || e.subtype)) : null);
    }
  }

  thinking(on) {
    const m = this.reply();
    m.thinking = on;
  }

  step(id, name, input) {
    const m = this.reply();
    let s = m.blocks.find((b) => b.id === id);
    if (!s) {
      const short = String(name).replace(/^mcp__strate__/, '');
      if (HIDDEN.has(short)) return;
      s = { type: 'step', id, tool: short, title: tool(short)?.title || { WebSearch: 'Recherche', WebFetch: 'Lecture d\'une page' }[short] || short, state: 'run', at: Date.now() };
      m.blocks.push(s);
    }
    if (input?.title && s.tool === 'build') s.title = input.title;
    if (input?.query && s.tool === 'WebSearch') s.detail = input.query;
  }

  end(error) {
    this.busy = false;
    dropAsks(this.id);
    if (this.message) {
      this.message.done = true;
      this.message.thinking = false;
      this.message.blocks = this.message.blocks.filter((b) => b.type !== 'text' || b.text.trim());
      for (const b of this.message.blocks) if (b.type === 'step' && b.state === 'run') b.state = this.stopping ? 'stop' : 'done';
    }
    if (error) this.push({ role: 'note', text: error, error: true });
    this.message = null;
    if (!store.has(this.id)) return;
    describe(store.get(this.id)).then((d) => { this.known = JSON.stringify(d); });
    store.update(this.id, null, { quiet: false });
    this.emit(true);
    bus.emit('turn', { project: this.id, error });
    S.finish(this.id).catch((e) => log.warn('finish', e.message));
  }

  async stop() {
    if (!this.busy) return;
    this.stopping = true;
    S.stopBuild(this.id);
    dropAsks(this.id);
    const p = this.proc;
    try { await this.channel.ask('interrupt', {}, 4000); } catch { killTree(p); }
    setTimeout(() => { if (this.busy && this.proc === p) { killTree(p); this.proc = null; this.channel = null; this.end(null); } }, 5000);
  }

  close() {
    const p = this.proc;
    this.proc = null;
    this.channel?.close();
    this.channel = null;
    if (p) killTree(p);
  }
}

export function chat(id) {
  if (!chats.has(id)) chats.set(id, new Chat(id));
  return chats.get(id);
}

export const busy = (id) => !!chats.get(id)?.busy;

export function drop(id) {
  chats.get(id)?.close();
  chats.delete(id);
}

export function closeAll() {
  for (const c of chats.values()) c.close();
}

function learn(r) {
  if (Array.isArray(r?.models)) {
    meta.models = r.models.filter((m) => m.value && m.value !== 'default' && !/^claude-/.test(m.value)).map((m) => ({ value: m.value, name: m.displayName || m.value, resolved: m.resolvedModel || m.value, efforts: m.supportsEffort ? (m.supportedEffortLevels || []).filter((e) => EFFORTS.includes(e)) : [] }));
  }
  if (r?.account) { meta.plan = r.account.subscriptionType || null; meta.signedOut = false; }
}

function applied(r) {
  if (r?.applied?.model) meta.model = r.applied.model;
  meta.effort = r?.applied?.effort || null;
}

function limits(i) {
  if (!i) return;
  const w = i.unifiedWindows || {};
  const put = (id, x) => {
    if (!Number.isFinite(x?.utilization)) return;
    meta.usage = [...meta.usage.filter((u) => u.id !== id), { id, pct: Math.round(x.utilization * 100), resetsAt: x.resetsAt ? x.resetsAt * 1000 : null }].sort((a, b) => a.id.localeCompare(b.id));
  };
  put('session', w.five_hour);
  put('week', w.seven_day);
  meta.limited = i.status === 'rejected' ? { resetsAt: i.resetsAt ? i.resetsAt * 1000 : null } : null;
  bus.emit('ai');
}

let probing = null;
export function probe({ maxAge = 600000 } = {}) {
  if (probing) return probing;
  if (Date.now() - meta.at < maxAge) return Promise.resolve(info());
  const exe = which('claude');
  if (!exe) return Promise.resolve(info());
  probing = (async () => {
    const p = spawnTracked(exe, [...COMMON, '--tools', '', '--mcp-config', '{"mcpServers":{}}', '--no-session-persistence', ...choice()], { cwd: tempDir(), env: env() });
    const ch = control(p);
    p.stdin.on('error', () => {});
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', lines((e) => { if (e.type === 'control_response') ch.settle(e.response); }));
    p.on('error', () => ch.close());
    p.on('close', () => ch.close());
    try {
      learn(await ch.ask('initialize'));
      applied(await ch.ask('get_settings'));
      meta.at = Date.now();
    } catch (e) {
      log.warn('probe', e.message);
    } finally {
      killTree(p);
      probing = null;
      bus.emit('ai');
    }
    return info();
  })();
  return probing;
}

export function choose(patch) {
  saveSettings({ ai: { ...settings().ai, ...patch } });
  if (patch.model) meta.model = meta.models?.find((m) => m.value === patch.model)?.resolved || patch.model;
  if (patch.effort !== undefined) meta.effort = patch.effort;
  for (const c of chats.values()) if (!c.busy) c.close();
  meta.at = 0;
  bus.emit('ai');
  return info();
}
