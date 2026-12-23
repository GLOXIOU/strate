import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { ADDIN, unpacked } from '../core/paths.js';
import { exists, readJson, sleep, uid, writeJson } from '../core/util.js';

const WIN = process.platform === 'win32';
const ROOT = WIN ? path.join(process.env.APPDATA || os.homedir(), 'Strate', 'bridge') : path.join(os.homedir(), 'Library', 'Application Support', 'Strate', 'bridge');
const INBOX = path.join(ROOT, 'in');
const OUTBOX = path.join(ROOT, 'out');
const STATUS = path.join(ROOT, 'status.json');
const ADDINS = WIN
  ? path.join(process.env.APPDATA || os.homedir(), 'Autodesk', 'Autodesk Fusion 360', 'API', 'AddIns')
  : path.join(os.homedir(), 'Library', 'Application Support', 'Autodesk', 'Autodesk Fusion 360', 'API', 'AddIns');
const FILES = ['Strate.py', 'Strate.manifest', 'kit.py'];

let win32 = null;
if (WIN) win32 = await import('./win32.js').catch(() => null);

function findFusion() {
  if (!WIN) {
    const app = path.join(os.homedir(), 'Applications', 'Autodesk Fusion.app');
    return exists(app) ? app : null;
  }
  const base = path.join(process.env.LOCALAPPDATA || '', 'Autodesk', 'webdeploy', 'production');
  if (!exists(base)) return null;
  const dirs = fs.readdirSync(base).map((d) => path.join(base, d));
  for (const d of dirs) {
    const ini = path.join(d, 'FusionLauncher.exe.ini');
    if (!exists(ini)) continue;
    const raw = fs.readFileSync(ini);
    const text = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le') : raw.toString('utf8');
    const m = text.match(/[A-Za-z]:\\[^"\r\n]*Fusion360\.exe/);
    if (m && exists(m[0])) return m[0];
  }
  const found = dirs.map((d) => path.join(d, 'Fusion360.exe')).filter(exists);
  return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || null;
}

function alivePid(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function runningFusion() {
  return new Promise((resolve) => {
    if (!WIN) return resolve([]);
    const p = spawn('tasklist', ['/FI', 'IMAGENAME eq Fusion360.exe', '/FO', 'CSV', '/NH'], { windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', () => resolve([]));
    p.on('close', () => resolve([...out.matchAll(/"Fusion360\.exe","(\d+)"/gi)].map((m) => Number(m[1]))));
  });
}

export class Fusion extends EventEmitter {
  constructor({ source, log = () => {}, memory = null }) {
    super();
    this.source = source;
    this.log = log;
    this.memory = memory;
    this.exe = findFusion();
    this.state = this.exe ? 'off' : 'absent';
    this.pid = null;
    this.owned = false;
    this.hidden = false;
    this.starting = null;
    this.waiting = new Map();
    this.startedAt = 0;
    this.blockedBy = null;
    fs.mkdirSync(INBOX, { recursive: true });
    fs.mkdirSync(OUTBOX, { recursive: true });
    this.timer = setInterval(() => this.tick(), 250);
    this.timer.unref?.();
    this.sweep = null;
    this.refresh();
    this.adopt();
  }

  refresh() {
    if (!this.exe || !this.source) return;
    try { this.install(); } catch (e) { this.log('add-in', e.message); }
  }

  adopt() {
    const old = this.memory && readJson(this.memory);
    if (!old || !alivePid(old.pid)) return;
    const s = this.status();
    if (!s) {
      runningFusion().then((list) => (list.includes(old.pid) ? this.ensure({ hidden: old.hidden }) : null)).catch((e) => this.log('fusion adopt', e.message));
      return;
    }
    if (s.pid !== old.pid) return;
    this.pid = old.pid;
    this.owned = true;
    this.hidden = old.hidden;
    if (old.hidden) this.startSweep(0);
  }

  remember() {
    if (this.memory && this.owned) writeJson(this.memory, { pid: this.pid, hidden: this.hidden });
  }

  snapshot() {
    return { state: this.state, owned: this.owned, hidden: this.hidden, blockedBy: this.blockedBy, startedAt: this.startedAt, version: this.version || null };
  }

  set(state) {
    if (state === this.state) return;
    this.state = state;
    this.emit('state', this.snapshot());
  }

  status() {
    const s = readJson(STATUS);
    if (!s || !alivePid(s.pid)) return null;
    return s;
  }

  tick() {
    if (!this.exe) return;
    const s = this.status();
    if (s && s.ready && Date.now() / 1000 - s.at < 60) {
      this.version = s.fusion;
      if (this.pid !== s.pid) {
        this.pid = s.pid;
        this.log('fusion pid', s.pid);
      }
      this.blockedBy = null;
      this.set(s.busy ? 'busy' : 'ready');
    } else if (this.pid && !alivePid(this.pid)) {
      this.gone();
    } else if (!s && !this.starting && (this.state === 'ready' || this.state === 'busy')) {
      this.set('off');
    }
  }

  gone() {
    this.pid = null;
    this.owned = false;
    this.hidden = false;
    this.stopSweep();
    for (const w of this.waiting.values()) w.reject(new Error('Fusion s\'est fermé.'));
    this.waiting.clear();
    this.set('off');
  }

  install() {
    const target = path.join(ADDINS, 'Strate');
    fs.mkdirSync(target, { recursive: true });
    let changed = false;
    for (const f of FILES) {
      const next = fs.readFileSync(path.join(this.source, f));
      const file = path.join(target, f);
      if (exists(file) && fs.readFileSync(file).equals(next)) continue;
      fs.writeFileSync(file, next);
      changed = true;
    }
    return { target, changed };
  }

  installed() {
    return FILES.every((f) => exists(path.join(ADDINS, 'Strate', f)));
  }

  ensure({ hidden = true } = {}) {
    if (this.state === 'ready' || this.state === 'busy') return Promise.resolve();
    if (this.starting) return this.starting;
    this.starting = this.launch(hidden).finally(() => { this.starting = null; });
    return this.starting;
  }

  async launch(hidden) {
    if (!this.exe) this.exe = findFusion();
    if (!this.exe) throw new Error('Fusion n\'est pas installé sur cet ordinateur.');
    this.install();
    const s = this.status();
    if (s) {
      this.pid = s.pid;
      return this.untilReady(60000);
    }
    const running = await runningFusion();
    if (running.length) {
      const old = this.memory && readJson(this.memory);
      const mine = !!old && running.includes(old.pid);
      if (mine) {
        this.pid = old.pid;
        this.owned = true;
        this.hidden = old.hidden;
        this.startedAt = Date.now();
        if (old.hidden) this.startSweep();
      }
      this.set('starting');
      try {
        await this.untilReady(mine ? 180000 : 25000);
        return;
      } catch {
        this.set('restart');
        throw new Error('Fusion est ouvert sans le lien Strate. Ferme-le, puis relance.');
      }
    }
    this.set('starting');
    this.startedAt = Date.now();
    this.emit('state', this.snapshot());
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^(ELECTRON|NODE_|CLAUDE)/.test(k)) delete env[k];
    if (hidden && win32) win32.lockForeground(true);
    const p = spawn(this.exe, [], { detached: true, stdio: 'ignore', windowsHide: hidden, env, cwd: path.dirname(this.exe) });
    p.unref();
    p.on('error', (e) => this.log('fusion spawn', e.message));
    this.pid = p.pid;
    this.owned = true;
    this.hidden = hidden;
    this.remember();
    if (hidden) this.startSweep();
    try {
      await this.untilReady(180000);
    } finally {
      if (hidden && win32) win32.lockForeground(false);
    }
  }

  async untilReady(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const s = this.status();
      if (s?.ready) {
        this.pid = s.pid;
        this.remember();
        this.tick();
        return;
      }
      if (this.owned && this.pid && !alivePid(this.pid)) {
        const again = await runningFusion();
        if (!again.length) { this.gone(); throw new Error('Fusion s\'est fermé pendant son démarrage.'); }
        this.pid = again[0];
        this.remember();
        if (this.hidden) this.startSweep();
      }
      await sleep(150);
    }
    this.blockedBy = this.dialogs()[0]?.title || 'Fusion';
    this.set('blocked');
    throw new Error('Fusion ne répond pas. Affiche-le pour voir ce qu\'il attend.');
  }

  startSweep(fast = 60000) {
    if (!win32 || !this.pid) return;
    if (this.sweep) {
      this.sweep.postMessage({ pid: this.pid, fast });
      return;
    }
    this.sweep = new Worker(unpacked(path.join(ADDIN, '..', '..', 'electron', 'fusion', 'keeper.js')), { workerData: { pid: this.pid, fast } });
    this.sweep.on('error', (e) => this.log('keeper', e.message));
    this.sweep.unref();
  }

  stopSweep() {
    this.sweep?.postMessage({ stop: true });
    this.sweep = null;
  }

  dialogs() {
    if (!win32 || !this.pid) return [];
    return win32.windowsOf(this.pid).map(win32.describe).filter((w) => w.title && w.width > 200 && w.height > 80 && !/Autodesk Fusion/.test(w.title));
  }

  mainWindow() {
    if (!win32 || !this.pid) return null;
    return win32.windowsOf(this.pid).map(win32.describe).filter((w) => /Autodesk Fusion/.test(w.title)).sort((a, b) => b.width * b.height - a.width * a.height)[0] || null;
  }

  reveal() {
    this.hidden = false;
    this.stopSweep();
    const w = this.mainWindow();
    if (w) {
      win32.maximize(w.hwnd);
      win32.front(w.hwnd);
    }
    this.remember();
    this.emit('state', this.snapshot());
    return !!w;
  }

  conceal() {
    if (!this.pid) return;
    this.hidden = true;
    this.owned = true;
    this.startSweep();
    this.remember();
    this.emit('state', this.snapshot());
  }

  async call(op, payload = {}, { timeout = 600000 } = {}) {
    await this.ensure();
    const id = `${String(Date.now()).padStart(14, '0')}-${uid('j', 5)}`;
    const reply = path.join(OUTBOX, `${id}.json`);
    writeJson(path.join(INBOX, `${id}.json`), { op, ...payload }, false);
    const end = Date.now() + timeout;
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (fn, v) => {
        if (done) return;
        done = true;
        clearInterval(timer);
        this.waiting.delete(id);
        fn(v);
      };
      this.waiting.set(id, { reject: (e) => finish(reject, e) });
      const timer = setInterval(() => {
        if (exists(reply)) {
          const r = readJson(reply);
          if (!r) return;
          try { fs.unlinkSync(reply); } catch { return; }
          finish(resolve, r);
        } else if (Date.now() > end) {
          this.cancel(id);
          finish(reject, new Error(`Fusion n'a pas répondu en ${Math.round(timeout / 1000)} s.`));
        }
      }, 25);
    });
  }

  cancel(id = null) {
    for (const job of id ? [id] : this.waiting.keys()) fs.writeFileSync(path.join(INBOX, `${job}.cancel`), '');
  }

  settled() { return this.starting ? this.starting.catch(() => {}) : Promise.resolve(); }

  async drop() {
    const pid = this.pid;
    if (win32) for (const w of win32.windowsOf(pid).map(win32.describe)) if (w.title) win32.close(w.hwnd);
    for (let i = 0; i < 40 && alivePid(pid); i++) await sleep(150);
    if (alivePid(pid)) {
      this.log('fusion kill', pid);
      try { process.kill(pid); } catch (e) { this.log('fusion kill', e.message); }
    }
    this.stopSweep();
    return !alivePid(pid);
  }

  async quit() {
    if (!this.pid || !this.owned) return false;
    if (this.state !== 'ready' && this.state !== 'busy') return this.drop();
    let docs = [];
    try {
      const r = await this.call('documents', {}, { timeout: 30000 });
      docs = r.documents || [];
      for (const project of r.sessions || []) await this.call('close', { project }, { timeout: 15000 });
    } catch (e) {
      this.log('fusion quit', e.message);
      this.reveal();
      return false;
    }
    if (docs.some((d) => !d.strate && d.modified && !d.empty)) {
      this.reveal();
      return false;
    }
    const w = this.mainWindow();
    if (!w) return this.drop();
    this.stopSweep();
    const pid = this.pid;
    win32.close(w.hwnd);
    for (let i = 0; i < 100 && alivePid(pid); i++) await sleep(150);
    return !alivePid(pid);
  }

  dispose() {
    clearInterval(this.timer);
    this.stopSweep();
    win32?.lockForeground(false);
  }
}
