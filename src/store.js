import { create } from 'zustand';
import { isImage, isStl, toPhoto } from './photo.js';
import { play, setSound, tune } from './sound.js';
import { Stage } from './stage/stage.js';

export const call = (...a) => window.strate.call(...a);
export let stage = null;

const sceneOf = (p) => ({
  id: p.id, revision: p.revision, color: p.color, hardware: p.hardware, assembly: p.assembly,
  parts: p.parts.filter((x) => x.size).map((x) => ({ id: x.id, name: x.name, color: x.color, ref: x.ref, down: x.down, instances: x.instances, min: x.min, max: x.max, size: x.size, url: `strate://p/${p.id}/meshes/${x.id}.stm?r=${p.revision}` })),
});
const baseOf = (id) => `strate://p/${id}/`;
export const solid = (p) => !!p?.parts.some((x) => x.size);

const CLOSED = {
  id: null, project: null, chat: { messages: [], busy: false }, asks: [], remote: [], phase: 'design', loading: null, op: null, building: false, replaying: false, bare: true, print: null, step: null, explode: 0, film: false, selected: [], hover: null, reply: { text: '', photos: [] },
};

export const useApp = create(() => ({
  ready: false, view: 'home', library: [], settings: null, fusion: {}, ai: {}, mcp: { clients: [] }, own: null, version: '',
  ...CLOSED, draft: { text: '', photos: [] },
  panel: true, sheet: null, filter: 'all', query: '', toasts: [], printer: null, drop: null,
}));
const get = () => useApp.getState();
export const set = (x) => useApp.setState(x);

let toastId = 0;
export function toast(text, { error = false, action = null } = {}) {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text).slice(-2), { id, text, error, action }] }));
  setTimeout(() => dismiss(id), error ? 7000 : action ? 6000 : 3400);
}
export const dismiss = (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

export async function attempt(fn, ...a) {
  try { return await (typeof fn === 'string' ? call(fn, ...a) : fn()); } catch (e) { toast(e.message, { error: true }); return undefined; }
}

let opTimer = null;
let sceneKey = '';
let replay = false;

export function mountStage(canvas) {
  stage = new Stage(canvas, {
    op: (o) => {
      clearTimeout(opTimer);
      set((s) => ({ op: { ...o, n: (s.op?.n || 0) + 1 }, bare: false }));
      opTimer = setTimeout(() => set({ op: null }), 1500);
    },
    idle: () => { if (replay) { replay = false; stage.builder.speed = 1; set({ replaying: false }); } if (!get().building) sync(true); },
    print: (s) => set({ print: s }),
    printed: () => { if (get().film) setTimeout(() => { if (get().film && get().phase === 'print') go(get().project.assembly ? 'assembly' : 'result', { film: !!get().project.assembly }); }, 700); },
    assembly: (s) => {
      set({ step: s });
      if (s.done && !s.playing && get().film && get().phase === 'assembly') setTimeout(() => { if (get().film && get().phase === 'assembly') { play('done'); go('result'); } }, 1300);
    },
    hover: (id, x, y) => { const h = get().hover; if (h?.id !== id || (id && h && (Math.abs(h.x - x) > 1 || Math.abs(h.y - y) > 1))) set({ hover: id ? { id, x, y } : null }); },
    pick: (id, e) => {
      if (get().phase !== 'design') return;
      const cur = get().selected;
      select(!id ? [] : e.shiftKey || e.ctrlKey ? (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]) : cur.length === 1 && cur[0] === id ? [] : [id]);
    },
    sound: (k, d) => play(k, d),
  });
  if (import.meta.env.DEV) Object.assign(window, { stage, useApp, app: { open, go, home, send, toast, rerun } });
  return stage;
}

export function select(ids) { set({ selected: ids }); stage?.select(ids); }

async function sync(force = false) {
  const { project, phase } = get();
  if (!project || !stage) return;
  const key = `${project.id}|${project.revision}|${project.color}|${project.assembly?.at || 0}`;
  if (!force && key === sceneKey) return;
  sceneKey = key;
  if (phase !== 'design') return;
  if (solid(project)) set({ bare: false });
  await stage.setScene(sceneOf(project), { frame: !stage.scene }).catch(() => {});
}

export async function open(id) {
  if (get().id === id && get().view === 'project') return;
  try {
    const { project, chat, asks, remote } = await call('project', id);
    call('current', id);
    stage.clear();
    sceneKey = '';
    replay = false;
    set({ ...CLOSED, view: 'project', id, project, chat, asks, remote, bare: !solid(project), building: !!project.activity?.building, panel: true, sheet: null });
    loadPrinter();
    const ready = !chat.busy && !project.activity?.building && solid(project);
    const first = !ready ? 'design' : project.status === 'a-monter' && project.assembly ? 'assembly' : project.status === 'termine' ? 'result' : ['a-imprimer', 'impression'].includes(project.status) && project.print?.result ? 'print' : 'design';
    if (first === 'design') await sync(true); else await go(first);
  } catch (e) { toast(e.message, { error: true }); }
}

export function home() {
  const { photos } = get().reply;
  photos.forEach((p) => URL.revokeObjectURL(p.url));
  call('current', null);
  going++;
  set({ view: 'home', sheet: null });
  setTimeout(() => {
    if (get().view !== 'home') return;
    stage?.clear();
    set(CLOSED);
    loadPrinter();
    prepare();
  }, 700);
}

async function loadPrinter() {
  const id = get().project?.printer?.id || get().settings?.printer?.id;
  if (!id) return set({ printer: null });
  if (get().printer?.id === id) return undefined;
  const info = await attempt('printerInfo', id);
  return set({ printer: info || null });
}

export async function choosePrinter(p) {
  const { id, own, project } = get();
  const value = own?.id === p.id ? own : { id: p.id, nozzle: 0.4, filaments: [] };
  await attempt('setPrinter', id, value);
  if (id) set({ project: { ...get().project, printer: value } });
  set({ printer: null });
  await loadPrinter();
  if (id && project.print?.config && solid(project)) attempt('reslice', id, { preset: null });
}

let going = 0;
export async function go(phase, { film = false } = {}) {
  const { project } = get();
  if (!project) return;
  const n = ++going;
  if (get().replaying) { stage.stopReplay(); replay = false; sceneKey = ''; }
  set({ phase, film, replaying: false, hover: null, selected: [], explode: 0, op: null });
  if (phase === 'print' && !project.print?.result) return;
  if (phase === 'assembly' && !project.assembly) return;
  if (!solid(project)) return;
  const slow = setTimeout(() => { if (n === going) set({ loading: phase }); }, 260);
  try {
    let info = null;
    if (phase === 'print') {
      const pid = project.print.result.printer;
      info = get().printer?.id === pid ? get().printer : await call('printerInfo', pid);
    }
    if (n !== going) return;
    await stage.setMode(phase, { scene: sceneOf(project), print: project.print?.result || null, info, base: baseOf(project.id), ready: () => { clearTimeout(slow); if (n === going) set({ loading: null }); } });
  } catch (e) { if (n === going) toast(e.message, { error: true }); } finally {
    clearTimeout(slow);
    if (n === going) set({ loading: null });
  }
}

export async function rerun() {
  const { project, phase } = get();
  const builds = project.builds.filter((b) => b.ops);
  if (!builds.length) return;
  if (phase !== 'design') await go('design');
  replay = true;
  select([]);
  set({ replaying: true });
  stage.replay(builds, baseOf(project.id));
}

export function stopRerun() {
  stage.stopReplay();
  replay = false;
  set({ replaying: false, op: null });
  sceneKey = '';
  stage.setScene(sceneOf(get().project), { frame: true });
}

export async function createProject() {
  const { draft, settings } = get();
  const text = draft.text.trim();
  if (!text && !draft.photos.length) return null;
  const made = await attempt('create', { brief: text, photos: draft.photos.map((p) => p.data), printer: settings.printer });
  if (!made) return null;
  play('send');
  await open(made.id);
  draft.photos.forEach((p) => URL.revokeObjectURL(p.url));
  set({ draft: { text: '', photos: [] } });
  await attempt('send', made.id, text, { photos: made.photos.map((p) => p.file) });
  return made.id;
}

export async function send(text = get().reply.text.trim(), photos = get().reply.photos) {
  const { id, selected, project, phase, chat } = get();
  if ((!text && !photos.length) || chat.busy) return;
  const names = selected.map((s) => project.parts.find((x) => x.id === s)?.name).filter(Boolean);
  set({ reply: { text: '', photos: [] } });
  await attempt(async () => {
    const files = [];
    for (const p of photos) files.push((await call('addPhoto', id, p.data)).file);
    photos.forEach((p) => URL.revokeObjectURL(p.url));
    select([]);
    if (phase !== 'design') go('design');
    play('send');
    await call('send', id, text, { photos: files, selection: names });
  });
}

const slot = () => (get().view === 'home' ? 'draft' : 'reply');
export const write = (patch, where = slot()) => set((s) => ({ [where]: { ...s[where], ...patch } }));

export async function addPhotos(list) {
  const where = slot();
  for (const f of list) {
    const p = await attempt(() => toPhoto(f));
    if (p) set((s) => ({ [where]: { ...s[where], photos: [...s[where].photos, p].slice(-8) } }));
  }
}

export async function pickPhotos() {
  const files = await attempt('pickPhotos');
  if (files?.length) addPhotos(files.map((f) => f.data));
}

export function dropPhoto(id) {
  const where = slot();
  set((s) => {
    const p = s[where].photos.find((x) => x.id === id);
    if (p) URL.revokeObjectURL(p.url);
    return { [where]: { ...s[where], photos: s[where].photos.filter((x) => x.id !== id) } };
  });
}

export async function takeFiles(files) {
  const images = files.filter(isImage), stls = files.filter(isStl);
  if (images.length) addPhotos(images);
  if (stls.length) {
    const id = await attempt('importStl', get().view === 'project' ? get().id : null, stls.map((f) => window.strate.fileOf(f)));
    if (id && get().view === 'home') open(id);
  }
}

export async function importStl() {
  const id = await attempt('importStl', null, null);
  if (id) open(id);
}

export async function patch(p, id = get().id) {
  const { project } = get();
  if (project && id === project.id) {
    set({ project: { ...project, ...p } });
    if (p.color) stage.setColor(p.color);
  }
  await attempt('update', id, p);
}

export async function setFilament({ color, material }) {
  const { id, project, settings } = get();
  if (!id) {
    const filament = { ...settings.filament, ...(color ? { color } : {}), ...(material ? { type: material } : {}) };
    set({ settings: { ...settings, filament } });
    await attempt('saveSettings', { filament });
    return;
  }
  await patch({ ...(color ? { color } : {}), ...(material ? { material } : {}) });
  if (material && project.print?.config) attempt('reslice', id, { filament: material });
}

export async function saveSettings(p) {
  const s = await attempt('saveSettings', p);
  if (s) { setSound(s.sounds); set({ settings: s }); }
}

export async function openSlicer() {
  const { id, project } = get();
  const r = await attempt('openInSlicer', id);
  if (!r) return;
  if (!r.app) { toast('Aucun slicer installé', { error: true, action: { label: 'Voir le fichier', run: () => call('showFile', r.file) } }); return; }
  if (project.status === 'a-imprimer' || project.status === 'conception') patch({ status: 'impression' });
}

export async function markPlate(plate, on) {
  const { project } = get();
  const printed = { ...project.printed };
  for (const it of plate.items) printed[it.part] = Math.max(0, (printed[it.part] || 0) + (on ? 1 : -1));
  for (const p of project.parts) printed[p.id] = Math.min(printed[p.id] || 0, Math.max(1, p.instances?.length || 1));
  const all = project.parts.filter((p) => !p.ref).every((p) => (printed[p.id] || 0) >= Math.max(1, p.instances?.length || 1));
  if (on) play(all ? 'done' : 'tick');
  await patch({ printed, ...(all && ['a-imprimer', 'impression', 'conception'].includes(project.status) ? { status: project.assembly ? 'a-monter' : 'termine' } : {}), ...(!all && ['a-monter', 'termine'].includes(project.status) ? { status: 'impression' } : {}) });
  return all;
}

export async function assembled() {
  play('done');
  await patch({ status: 'termine' });
  go('result');
}

export async function removeProject(id) {
  const name = get().library.find((p) => p.id === id)?.name;
  if (get().id === id) home();
  if (await attempt('remove', id)) toast(`${name} est dans la corbeille`);
}

function onBuild(e) {
  const s = get();
  if (e.project !== s.id) return;
  if (e.type === 'start') {
    if (s.replaying) { stage.stopReplay(); replay = false; sceneKey = ''; }
    set({ building: true, replaying: false });
    if (s.phase !== 'design') go('design');
    return;
  }
  if (e.type === 'done') { set({ building: false }); if (!stage.builder.running) sync(true); return; }
  if (e.type !== 'end') stage.event(e, `${baseOf(e.project)}builds/${e.build}/`);
}

let finale = null;
function onFinished(id) {
  if (id !== get().id) return;
  clearInterval(finale);
  finale = setInterval(() => {
    const s = get();
    if (s.id !== id) { clearInterval(finale); return; }
    if (stage.builder.running || s.building || !s.project.print?.result) return;
    clearInterval(finale);
    play('done');
    if (s.phase === 'design') go('print', { film: true });
  }, 400);
}

export function endFilm() {
  const { phase, film, project } = get();
  if (!film) return;
  if (phase === 'print' && project.assembly) go('assembly', { film: true });
  else go('result');
}

let warm = false;
function prepare() {
  if (warm || !stage || get().view !== 'home') return;
  warm = true;
  tune();
  stage.warm(() => get().view === 'home').catch(() => {});
}

export async function start() {
  const on = window.strate.on;
  on('library', (library) => set({ library }));
  on('settings', (settings) => { setSound(settings.sounds); set({ settings }); if (!get().project) loadPrinter(); });
  on('fusion', (fusion) => set({ fusion }));
  on('ai', (ai) => set({ ai }));
  on('mcp', (mcp) => set({ mcp }));
  on('project', (p) => {
    if (p.id !== get().id) return;
    const before = get().project;
    const reprint = p.print?.result && p.print.result.at !== before?.print?.result?.at;
    set({ project: p });
    if (p.printer?.id !== before?.printer?.id) loadPrinter();
    if (!get().building && !get().replaying) sync();
    if (reprint && get().phase === 'print') go('print');
  });
  on('chat', (c) => { if (c.project === get().id) set({ chat: c }); });
  on('ask', (a) => { if (a.project === get().id) { if (a.asks.length && !get().asks.length) play('snap'); set({ asks: a.asks }); } });
  on('activity', (a) => {
    if (a.internal || a.project !== get().id) return;
    set((s) => ({ remote: [...s.remote.filter((x) => x.id !== a.id), a].slice(-60) }));
  });
  on('build', onBuild);
  on('finished', onFinished);
  on('turn', ({ project }) => { if (project !== get().id) { const p = get().library.find((x) => x.id === project); if (p) toast(p.name, { action: { label: 'Ouvrir', run: () => open(project) } }); } });
  on('open', (id) => open(id));
  const b = await call('boot');
  setSound(b.settings.sounds);
  set({ ready: true, library: b.library, settings: b.settings, fusion: b.fusion, ai: b.ai, mcp: b.mcp, own: b.own, version: b.version });
  loadPrinter();
  setTimeout(prepare, 900);
  call('probe').then((ai) => set({ ai })).catch(() => {});
}
