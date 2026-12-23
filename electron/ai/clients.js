import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BIN, userDir } from '../core/paths.js';
import { run } from '../core/proc.js';
import { exists, readJson, which } from '../core/util.js';

const home = os.homedir();
const mac = process.platform === 'darwin';
const roaming = process.env.APPDATA || path.join(home, mac ? 'Library/Application Support' : '.config');
const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
const FILES = {
  'claude-code': path.join(process.env.CLAUDE_CONFIG_DIR || home, '.claude.json'),
  codex: path.join(process.env.CODEX_HOME || path.join(home, '.codex'), 'config.toml'),
  cursor: path.join(home, '.cursor', 'mcp.json'),
  gemini: path.join(home, '.gemini', 'settings.json'),
  vscode: path.join(roaming, 'Code', 'User', 'mcp.json'),
};

function desktop() {
  const dirs = [path.join(roaming, 'Claude')];
  try { for (const d of fs.readdirSync(path.join(local, 'Packages'))) if (/^Claude_/i.test(d)) dirs.push(path.join(local, 'Packages', d, 'LocalCache', 'Roaming', 'Claude')); } catch { dirs.length = 1; }
  return dirs.filter(exists).map((d) => path.join(d, 'claude_desktop_config.json'));
}
const NAMES = { 'claude-code': 'Claude Code', 'claude-desktop': 'Claude Desktop', codex: 'Codex', cursor: 'Cursor', gemini: 'Gemini CLI', vscode: 'VS Code' };
const SECTION = '[mcp_servers.strate]';
const quote = (s) => JSON.stringify(String(s));

const script = () => path.join(BIN, 'strate-mcp.cjs');

function command() {
  const node = which('node');
  const env = { ...(process.env.STRATE_USER ? { STRATE_HOME: userDir() } : {}), ...(node ? {} : { ELECTRON_RUN_AS_NODE: '1' }) };
  return { command: node || process.execPath, args: [script()], ...(Object.keys(env).length ? { env } : {}) };
}

function edit(file, change) {
  let data = {};
  if (exists(file)) {
    const text = fs.readFileSync(file, 'utf8');
    if (text.trim()) {
      data = readJson(file);
      if (!data) throw new Error(`${path.basename(file)} n'est pas un JSON valide, je n'y touche pas`);
    }
    fs.copyFileSync(file, `${file}.strate-backup`);
  }
  change(data);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

function toml(file, lines) {
  const old = exists(file) ? fs.readFileSync(file, 'utf8') : '';
  if (old) fs.copyFileSync(file, `${file}.strate-backup`);
  const kept = [];
  let skip = false;
  for (const l of old.split(/\r?\n/)) {
    if (/^\s*\[/.test(l)) skip = l.trim() === SECTION || l.trim().startsWith('[mcp_servers.strate.');
    if (!skip) kept.push(l);
  }
  const body = kept.join('\n').replace(/\s*$/, '');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${body}${lines ? `${body ? '\n\n' : ''}${[SECTION, ...lines].join('\n')}` : ''}\n`);
}

const ours = (x) => !!x && JSON.stringify(x).includes(JSON.stringify(script()).slice(1, -1));

export function status() {
  const has = (file, key = 'mcpServers') => ours(readJson(file)?.[key]?.strate);
  const pc = desktop();
  const list = [
    { id: 'claude-desktop', installed: pc.length > 0, linked: pc.some((f) => has(f)) },
    { id: 'claude-code', installed: !!which('claude'), linked: has(FILES['claude-code']) },
    { id: 'codex', installed: !!which('codex') || exists(path.dirname(FILES.codex)), linked: exists(FILES.codex) && fs.readFileSync(FILES.codex, 'utf8').includes(SECTION) && fs.readFileSync(FILES.codex, 'utf8').includes(quote(script())) },
    { id: 'cursor', installed: exists(path.dirname(FILES.cursor)), linked: has(FILES.cursor) },
    { id: 'gemini', installed: !!which('gemini') || exists(path.dirname(FILES.gemini)), linked: has(FILES.gemini) },
    { id: 'vscode', installed: exists(path.dirname(FILES.vscode)), linked: has(FILES.vscode, 'servers') },
  ];
  return list.map((c) => ({ ...c, name: NAMES[c.id] }));
}

export async function link(id) {
  const s = command();
  const add = (extra = {}, key = 'mcpServers') => (d) => { d[key] = { ...d[key], strate: { ...s, ...extra } }; };
  if (id === 'claude-code') {
    const claude = which('claude');
    if (!claude) throw new Error('Claude Code n\'est pas installé');
    await run(claude, ['mcp', 'remove', 'strate', '-s', 'user']);
    const r = await run(claude, ['mcp', 'add', '--scope', 'user', 'strate', ...Object.entries(s.env || {}).flatMap(([k, v]) => ['-e', `${k}=${v}`]), '--', s.command, ...s.args]);
    if (r.code !== 0) throw new Error((r.err || r.out).trim().split('\n')[0]);
  } else if (id === 'claude-desktop') for (const f of desktop()) edit(f, add());
  else if (id === 'codex') toml(FILES.codex, [`command = ${quote(s.command)}`, `args = [${s.args.map(quote).join(', ')}]`, ...(s.env ? [`env = { ${Object.entries(s.env).map(([k, v]) => `${k} = ${quote(v)}`).join(', ')} }`] : []), 'tool_timeout_sec = 600']);
  else if (id === 'cursor') edit(FILES.cursor, add());
  else if (id === 'gemini') edit(FILES.gemini, add({ timeout: 600000 }));
  else if (id === 'vscode') edit(FILES.vscode, add({ type: 'stdio' }, 'servers'));
  else throw new Error('Client inconnu');
  return { restart: ['claude-desktop', 'codex', 'gemini'].includes(id) };
}

export async function unlink(id) {
  const drop = (d) => { for (const k of ['mcpServers', 'servers']) if (d[k]) delete d[k].strate; };
  if (id === 'claude-code') {
    const claude = which('claude');
    if (claude) await run(claude, ['mcp', 'remove', 'strate', '-s', 'user']);
  } else if (id === 'codex') toml(FILES.codex, null);
  else for (const f of id === 'claude-desktop' ? desktop() : [FILES[id]]) if (exists(f)) edit(f, drop);
}

export function terminal(cwd = home) {
  const claude = which('claude');
  if (!claude) throw new Error('Claude Code n\'est pas installé');
  if (process.platform === 'win32') {
    const wt = which('wt');
    if (wt) spawn(wt, ['-d', cwd, 'cmd', '/k', 'claude'], { detached: true, stdio: 'ignore' }).unref();
    else spawn('cmd.exe', ['/c', 'start', 'cmd', '/k', 'claude'], { cwd, detached: true, stdio: 'ignore' }).unref();
  } else if (mac) spawn('osascript', ['-e', 'tell application "Terminal" to do script "claude"', '-e', 'tell application "Terminal" to activate'], { detached: true, stdio: 'ignore' }).unref();
}
