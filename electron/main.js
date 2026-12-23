import { app, BrowserWindow, nativeTheme, protocol, screen, shell } from 'electron';
import path from 'node:path';
import { ADDIN, initPaths, ROOT, userDir } from './core/paths.js';
import { bus } from './core/bus.js';
import { log } from './core/log.js';
import { killAll } from './core/proc.js';
import { settings } from './core/settings.js';
import { readJson, writeJson } from './core/util.js';
import { closeAll } from './ai/chat.js';
import * as mcp from './ai/mcp.js';
import { Fusion } from './fusion/bridge.js';
import { register } from './ipc.js';
import * as store from './project/store.js';
import { serve } from './protocol.js';
import * as services from './services.js';
import { Studio } from './studio/studio.js';

const DEV = process.env.STRATE_DEV_URL || null;
const PRELOAD = path.join(ROOT, 'electron', 'preload.cjs');
const PAPER = '#e7e9e8';

app.setName('Strate');
app.setAppUserModelId('fr.gloxiou.strate');
if (process.env.STRATE_USER) app.setPath('userData', process.env.STRATE_USER);
protocol.registerSchemesAsPrivileged([{ scheme: 'strate', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } }]);
app.commandLine.appendSwitch('force_high_performance_gpu');

let win = null;
let fusion = null;
let studio = null;
let current = null;
let leaving = false;
let again = false;
let reopen = null;
const reopened = new Promise((r) => { reopen = r; });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

if (!app.requestSingleInstanceLock()) app.exit(0);

app.on('second-instance', () => {
  if (leaving) { again = true; reopen(); return; }
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

const load = (w, page) => (DEV ? w.loadURL(`${DEV}/${page}`) : w.loadURL(`strate://app/${page}`));

function lock(w) {
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => { if (url !== w.webContents.getURL()) e.preventDefault(); });
}

function placed() {
  const s = readJson(userDir('window.json'));
  if (!s) return {};
  const area = screen.getDisplayMatching(s).workArea;
  const seen = s.x < area.x + area.width - 120 && s.x + s.width > area.x + 120 && s.y >= area.y - 10 && s.y < area.y + area.height - 80;
  return seen ? { x: s.x, y: s.y, width: s.width, height: s.height, full: s.full } : { width: s.width, height: s.height, full: s.full };
}

function open() {
  const { full, ...at } = placed();
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 980, minHeight: 640, ...at, show: false, backgroundColor: PAPER, title: 'Strate',
    titleBarStyle: 'hidden', titleBarOverlay: process.platform === 'darwin' ? true : { color: '#00000000', symbolColor: '#1c1e1d', height: 52 }, trafficLightPosition: { x: 18, y: 18 },
    icon: path.join(ROOT, 'resources', 'icon.png'),
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: false, spellcheck: true, autoplayPolicy: 'no-user-gesture-required' },
  });
  win.setMenuBarVisibility(false);
  if (full) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.webContents.on('console-message', (d) => { if (d.level === 'error' || d.level === 'warning') log.warn('ui', d.message, d.sourceId, d.lineNumber); });
  win.webContents.on('render-process-gone', (e, d) => { log.error('ui gone', d.reason); if (!leaving) win.reload(); });
  win.webContents.session.setSpellCheckerLanguages(['fr']);
  lock(win);
  let timer = null;
  const keep = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (win && !win.isDestroyed()) writeJson(userDir('window.json'), { ...win.getNormalBounds(), full: win.isMaximized() }); }, 400);
  };
  for (const e of ['resize', 'move', 'maximize', 'unmaximize']) win.on(e, keep);
  win.on('closed', () => { win = null; app.quit(); });
  return load(win, 'index.html');
}

const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };

function relay() {
  let timer = null;
  bus.on('library', () => { timer ||= setTimeout(() => { timer = null; send('library', store.list()); }, 60); });
  const waiting = new Map();
  bus.on('project', (p) => {
    if (waiting.has(p.id)) return;
    waiting.set(p.id, setTimeout(() => { waiting.delete(p.id); if (store.has(p.id)) send('project', { ...store.get(p.id), activity: services.activity(p.id) }); }, 40));
  });
  for (const c of ['build', 'activity', 'chat', 'turn', 'finished', 'open', 'settings']) bus.on(c, (d) => send(c, d));
  bus.on('clients', () => send('mcp', mcp.status()));
}

app.whenReady().then(async () => {
  initPaths({ user: app.getPath('userData'), documents: app.getPath('documents'), temp: app.getPath('temp') });
  log.info('start', app.getVersion(), process.versions.electron);
  nativeTheme.themeSource = 'light';
  serve();
  fusion = new Fusion({ source: ADDIN, log: (...a) => log.info(...a), memory: userDir('fusion.json') });
  studio = new Studio({ load, preload: PRELOAD });
  services.connect({ fusion, studio });
  fusion.on('state', (s) => send('fusion', s));
  mcp.setCurrent(() => current);
  await mcp.start(settings().port);
  mcp.publish(app.isPackaged ? [process.execPath] : [process.execPath, ROOT], Object.fromEntries(['STRATE_USER', 'STRATE_LIBRARY', 'STRATE_DEV_URL'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]))).catch((e) => log.warn('mcp card', e.message));
  relay();
  register({ fusion, send, window: () => win, setCurrent: (id) => { current = id; } });
  await open();
  if (settings().fusionAtStart && fusion.state === 'off') setTimeout(() => fusion.ensure().catch((e) => log.warn('fusion', e.message)), 1200);
  setTimeout(() => studio.open().catch((e) => log.warn('studio', e.message)), 2500);
}).catch((e) => { log.error('boot', e); console.error(e); app.exit(1); });

app.on('window-all-closed', () => app.quit());

app.on('before-quit', (e) => {
  e.preventDefault();
  if (leaving) return;
  leaving = true;
  win?.hide();
  Promise.race([leave(), wait(120000)]).catch((err) => log.warn('leave', err.message)).finally(() => { if (again) app.relaunch(); app.exit(0); });
});

async function leave() {
  closeAll();
  store.flush();
  studio?.close();
  await mcp.stop();
  services.stopBuilds();
  await services.flushDesigns().catch((err) => log.warn('designs', err.message));
  if (fusion?.owned && fusion.hidden) {
    await Promise.race([fusion.settled(), reopened, wait(90000)]);
    if (!again) await fusion.quit();
  }
  fusion?.dispose();
  killAll();
}
