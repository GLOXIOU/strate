import { app, dialog, ipcMain, nativeImage, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import * as chat from './ai/chat.js';
import * as clients from './ai/clients.js';
import * as mcp from './ai/mcp.js';
import { answer, labelId, pending } from './ai/tools.js';
import { bus } from './core/bus.js';
import { log } from './core/log.js';
import { saveSettings, settings } from './core/settings.js';
import { exists, safeName } from './core/util.js';
import { APPS, appFor, mobileFor } from './print/apps.js';
import { SETTINGS, labelOf, normalize } from './print/labels.js';
import { printer, searchPrinters, slicers, userChoice } from './print/slicers.js';
import * as store from './project/store.js';
import * as S from './services.js';

const EDITABLE = ['name', 'status', 'labels', 'color', 'material', 'printed', 'summary', 'brief'];
const FORMATS = { '3mf': '3MF', stl: 'ZIP', step: 'STEP', f3d: 'F3D', notice: 'Markdown' };
const EXT = { stl: 'zip', notice: 'md' };
const PHOTO = /\.(png|jpe?g|webp|gif|bmp|avif|heic)$/i;

const full = (id) => ({ ...store.get(id), activity: S.activity(id) });

function photo(id, bytes) {
  const img = nativeImage.createFromBuffer(Buffer.from(bytes));
  if (img.isEmpty()) throw new Error('Image illisible');
  const { width, height } = img.getSize();
  const k = Math.min(1, 1568 / Math.max(width, height));
  const small = k < 1 ? img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'best' }) : img;
  const s = small.getSize();
  const alpha = Buffer.from(bytes.slice(0, 4)).toString('hex') === '89504e47' && s.width * s.height < 700000;
  return store.addPhoto(id, alpha ? small.toPNG() : small.toJPEG(88), alpha ? 'png' : 'jpg', { w: s.width, h: s.height });
}

const icons = new Map();
async function icon(exe) {
  if (!exe) return null;
  if (!icons.has(exe)) icons.set(exe, await app.getFileIcon(exe, { size: 'large' }).then((i) => i.toDataURL()).catch(() => null));
  return icons.get(exe);
}

export function register({ fusion, send, window, setCurrent }) {
  bus.on('ask', ({ project }) => send('ask', { project, asks: pending(project) }));
  bus.on('ai', () => send('ai', chat.info()));

  const api = {
    async boot() {
      const own = await userChoice().catch(() => null);
      if (!settings().printer && own) saveSettings({ printer: own });
      return {
        version: app.getVersion(), settings: settings(), library: store.list(), fusion: fusion.snapshot(), ai: chat.info(), mcp: mcp.status(), own,
        printer: settings().printer ? printer(settings().printer.id) : null,
      };
    },
    current: (id) => { setCurrent(id); return true; },

    project: (id) => ({ project: full(id), chat: chat.chat(id).state(), asks: pending(id), remote: mcp.history().filter((a) => !a.internal && a.project === id) }),
    create({ brief = '', photos = [], name, color, material, printer: p }) {
      const made = store.create({ name, brief, color: color || settings().filament.color, material: material || settings().filament.type, printer: p || settings().printer });
      for (const b of photos) photo(made.id, b);
      return full(made.id);
    },
    update(id, patch) {
      const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => EDITABLE.includes(k)));
      if (clean.name !== undefined) { clean.name = clean.name.trim() || store.get(id).name; clean.named = true; }
      store.update(id, clean);
      if (clean.color) S.thumbSoon(id);
      return true;
    },
    duplicate: (id) => store.duplicate(id).id,
    async remove(id) {
      const dir = store.folder(id);
      chat.drop(id);
      S.stopBuild(id);
      S.stopSlice(id);
      await S.closeDesign(id).catch(() => {});
      await shell.trashItem(dir);
      store.forget(id);
      return true;
    },
    reveal: (id) => shell.openPath(store.folder(id)),
    async importStl(id = null, files = null) {
      let list = files;
      if (!list) {
        const r = await dialog.showOpenDialog(window(), { properties: ['openFile', 'multiSelections'], filters: [{ name: 'STL', extensions: ['stl'] }] });
        if (r.canceled) return null;
        list = r.filePaths;
      }
      const target = id || store.create({ name: path.basename(list[0], path.extname(list[0])).replace(/[-_ ]fait$/i, '').replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase()), color: settings().filament.color, material: settings().filament.type, printer: settings().printer }).id;
      store.importStl(target, list);
      S.thumbnails(target).catch((e) => log.warn('thumb', e.message));
      return target;
    },

    addPhoto: (id, bytes) => photo(id, bytes),
    async pickPhotos() {
      const r = await dialog.showOpenDialog(window(), { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] }] });
      return r.canceled ? [] : r.filePaths.filter((f) => PHOTO.test(f)).map((f) => ({ name: path.basename(f), data: new Uint8Array(fs.readFileSync(f)) }));
    },

    send: (id, text, extra) => chat.chat(id).send(text, extra),
    stop: (id) => chat.chat(id).stop(),
    answer: (id, value) => answer(id, value),

    searchPrinters: (q) => searchPrinters(q, 7).map((p) => ({ ...p, app: APPS[appFor(p.brand)].name, mobile: mobileFor(p.brand)?.name || null })),
    async printerInfo(id) {
      const p = await S.printerInfo(id);
      if (!p) return null;
      const all = await slicers();
      const exe = all[p.apps.pc.id]?.exe || (p.apps.other && all[p.apps.other.id]?.exe);
      return { ...p, icon: await icon(exe) };
    },
    async setPrinter(id, value) {
      if (id) store.update(id, { printer: value });
      if (!id || !settings().printer) saveSettings({ printer: value });
      return true;
    },
    reslice: (id, patch) => S.reslice(id, patch),
    async setPrintValue(id, key, value) {
      const c = store.get(id).print?.config || { settings: {}, reasons: {}, parts: {} };
      const next = { ...c.settings };
      if (value === null) delete next[key]; else next[key] = normalize(key, value);
      return S.reslice(id, { settings: next });
    },
    printFields: (family) => Object.entries(SETTINGS).map(([key, x]) => ({ key, ...labelOf(key, family), kind: x.kind, unit: x.unit || '', min: x.min, max: x.max, values: x.values || null })),
    openInSlicer: (id) => S.openInSlicer(id),

    async export(id, format) {
      const p = store.get(id);
      const ext = EXT[format] || format;
      const r = await dialog.showSaveDialog(window(), { defaultPath: path.join(app.getPath('downloads'), `${safeName(p.name, 'projet')}.${ext}`), filters: [{ name: FORMATS[format], extensions: [ext] }] });
      if (r.canceled) return null;
      const f = await S.exportAs(id, format, r.filePath);
      shell.showItemInFolder(f);
      return f;
    },

    saveSettings: (patch) => { saveSettings(patch); if (patch.library) send('library', store.list()); return settings(); },
    async pickLibrary() {
      const r = await dialog.showOpenDialog(window(), { properties: ['openDirectory', 'createDirectory'], defaultPath: settings().library });
      if (r.canceled) return null;
      store.flush();
      saveSettings({ library: r.filePaths[0] });
      send('library', store.list());
      return settings();
    },
    label: (name) => ({ id: labelId(name), labels: settings().labels }),
    renameLabel(id, name) {
      const clean = name.trim().slice(0, 24), all = settings().labels;
      if (!clean) return all;
      if (all.some((l) => l.id !== id && l.name.toLowerCase() === clean.toLowerCase())) throw new Error('Ce libellé existe déjà');
      return saveSettings({ labels: all.map((l) => (l.id === id ? { ...l, name: clean } : l)) }).labels;
    },
    removeLabel(id) {
      for (const p of store.list()) if (p.labels.includes(id)) store.update(p.id, { labels: p.labels.filter((x) => x !== id) }, { touch: false });
      return saveSettings({ labels: settings().labels.filter((l) => l.id !== id) }).labels;
    },

    ai: () => chat.info(),
    probe: (o) => chat.probe(o),
    chooseAi: (patch) => chat.choose(patch),
    clients: () => clients.status(),
    link: (id) => clients.link(id),
    unlink: (id) => clients.unlink(id),
    terminal: () => clients.terminal(),
    mcp: () => mcp.status(),

    fusion: () => fusion.snapshot(),
    startFusion: () => fusion.ensure().then(() => fusion.snapshot()),
    showFusion: () => fusion.reveal(),
    hideFusion: () => fusion.conceal(),

    openUrl: (url) => (/^https:\/\//.test(url) ? shell.openExternal(url) : false),
    showFile: (f) => (exists(f) ? shell.showItemInFolder(f) : false),
    tone(mode) {
      const w = window();
      if (process.platform !== 'darwin') w?.setTitleBarOverlay({ color: '#00000000', symbolColor: mode === 'night' ? '#e9ebea' : '#1c1e1d', height: 52 });
      return true;
    },
  };

  ipcMain.handle('call', async (e, name, args) => {
    if (e.sender !== window()?.webContents) return { error: 'refusé' };
    try {
      if (!Object.hasOwn(api, name)) throw new Error(`Appel inconnu : ${name}`);
      return { value: await api[name](...args) };
    } catch (err) {
      log.warn('call', name, err.message);
      return { error: err.fr || err.message };
    }
  });
}
