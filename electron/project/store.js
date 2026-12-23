import fs from 'node:fs';
import path from 'node:path';
import { bounds, flatNormals, readStl, volume } from '../../shared/mesh.js';
import { writeStm } from '../../shared/stm.js';
import { bus } from '../core/bus.js';
import { log } from '../core/log.js';
import { settings } from '../core/settings.js';
import { copyDir, exists, readJson, slug, uid, writeJson } from '../core/util.js';

const items = new Map();
const timers = new Map();
let loaded = null;

const root = () => settings().library;
const file = (e) => path.join(e.dir, 'project.json');

export function load() {
  const lib = root();
  if (loaded === lib) return;
  loaded = lib;
  items.clear();
  fs.mkdirSync(lib, { recursive: true });
  for (const d of fs.readdirSync(lib, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const dir = path.join(lib, d.name);
    const data = readJson(path.join(dir, 'project.json'));
    if (!data?.id) continue;
    if (items.has(data.id)) { data.id = uid('p'); writeJson(path.join(dir, 'project.json'), data); }
    items.set(data.id, { dir, data: settle({ ...blank(), ...data }) });
  }
}

function settle(p) {
  if (p.print?.busy) p.print.busy = false;
  for (const m of p.chat.messages) {
    if (m.role !== 'ai' || m.done) continue;
    m.done = true;
    m.thinking = false;
    for (const b of m.blocks) if (b.state === 'run') b.state = 'stop';
  }
  return p;
}

function blank() {
  return {
    version: 1, id: null, name: 'Sans titre', named: false, createdAt: Date.now(), updatedAt: Date.now(), status: 'idee', labels: [], color: '#f0702c', material: 'PLA', brief: '', summary: '', photos: [],
    printer: null, parts: [], hardware: [], revision: 0, builds: [], print: null, assembly: null, printed: {}, chat: { session: null, messages: [] }, thumb: 0,
  };
}

export function summary(e) {
  const p = e.data;
  const real = p.parts.filter((x) => !x.ref);
  const total = real.reduce((a, x) => a + Math.max(1, x.instances?.length || 1), 0);
  return {
    id: p.id, name: p.name, status: p.status, labels: p.labels, color: p.color, updatedAt: p.updatedAt, createdAt: p.createdAt, thumb: p.thumb, photo: p.photos[0]?.file || null,
    parts: total, printed: real.reduce((a, x) => a + Math.min(p.printed[x.id] || 0, Math.max(1, x.instances?.length || 1)), 0), seconds: p.print?.result?.seconds || 0, grams: p.print?.result?.grams || 0, slicer: p.print?.result?.slicer || null, printer: p.printer?.id || null, material: p.material, brief: p.brief.slice(0, 160),
  };
}

export function list() {
  load();
  return [...items.values()].map(summary).sort((a, b) => b.updatedAt - a.updatedAt);
}

function entry(id) {
  load();
  const e = items.get(id);
  if (!e) throw new Error('Projet introuvable');
  return e;
}

export const has = (id) => { load(); return items.has(id); };
export const get = (id) => entry(id).data;
export const folder = (id) => entry(id).dir;
export const inside = (id, ...p) => path.join(entry(id).dir, ...p);

function save(e) {
  clearTimeout(timers.get(e.data.id));
  timers.delete(e.data.id);
  if (exists(e.dir)) writeJson(file(e), e.data);
}

export function flush() {
  for (const id of [...timers.keys()]) if (items.has(id)) save(items.get(id));
}

export function update(id, change, { quiet = false, touch = true } = {}) {
  const e = entry(id);
  const patch = typeof change === 'function' ? change(e.data) : change;
  if (patch) Object.assign(e.data, patch);
  if (touch) e.data.updatedAt = Date.now();
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => save(e), 400));
  if (!quiet) bus.emit('project', e.data);
  bus.emit('library');
  return e.data;
}

export function create(data = {}) {
  load();
  const id = uid('p');
  const name = data.name?.trim() || firstWords(data.brief) || 'Sans titre';
  let dir = path.join(root(), slug(name));
  for (let i = 2; exists(dir); i++) dir = path.join(root(), `${slug(name)}-${i}`);
  fs.mkdirSync(dir, { recursive: true });
  const e = { dir, data: { ...blank(), ...data, id, name, named: !!data.name?.trim() } };
  items.set(id, e);
  save(e);
  bus.emit('library');
  return e.data;
}

function firstWords(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const cut = t.split(/[.!?\n]/)[0].slice(0, 42);
  return (cut.length < t.length && cut.lastIndexOf(' ') > 18 ? cut.slice(0, cut.lastIndexOf(' ')) : cut).replace(/^./, (c) => c.toUpperCase());
}

export function duplicate(id) {
  const e = entry(id);
  save(e);
  const copy = create({ ...settle(structuredClone(e.data)), name: `${e.data.name} (copie)`, createdAt: Date.now(), updatedAt: Date.now(), chat: { session: null, messages: settle(structuredClone(e.data)).chat.messages } });
  const target = folder(copy.id);
  for (const n of fs.readdirSync(e.dir, { withFileTypes: true })) {
    const from = path.join(e.dir, n.name), to = path.join(target, n.name);
    if (n.isDirectory()) copyDir(from, to); else if (n.name !== 'project.json') fs.copyFileSync(from, to);
  }
  return copy;
}

export function forget(id) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  items.delete(id);
  bus.emit('library');
}

export function addPhoto(id, buffer, ext, size = {}) {
  const dir = inside(id, 'photos');
  fs.mkdirSync(dir, { recursive: true });
  const name = `${uid('photo', 6)}.${ext}`;
  fs.writeFileSync(path.join(dir, name), buffer);
  const photo = { file: `photos/${name}`, ...size };
  update(id, (p) => ({ photos: [...p.photos, photo] }));
  return photo;
}

export function importStl(id, files) {
  const p = get(id);
  const parts = [...p.parts];
  const printed = { ...p.printed };
  fs.mkdirSync(inside(id, 'meshes'), { recursive: true });
  let x = parts.length ? Math.max(...parts.map((q) => q.max?.[0] || 0)) + 10 : 0;
  for (const f of files) {
    try {
      const mesh = readStl(fs.readFileSync(f));
      const b = bounds(mesh.position);
      const smooth = flatNormals(mesh.position, mesh.index);
      const done = /[-_ ]fait$/i.test(path.basename(f, path.extname(f)));
      const name = path.basename(f, path.extname(f)).replace(/[-_ ]fait$/i, '').replace(/[_-]+/g, ' ').trim() || 'Pièce';
      let pid = slug(name, 'piece');
      for (let i = 2; parts.some((q) => q.id === pid); i++) pid = `${slug(name, 'piece')}-${i}`;
      const shift = [x - b.min[0], -(b.min[1] + b.max[1]) / 2, -b.min[2]];
      for (let i = 0; i < smooth.position.length; i += 3) for (let k = 0; k < 3; k++) smooth.position[i + k] += shift[k];
      fs.writeFileSync(inside(id, 'meshes', `${pid}.stm`), writeStm(smooth));
      parts.push({
        id: pid, name: name.replace(/^./, (c) => c.toUpperCase()), color: null, material: null, ref: false, imported: true, note: null, down: [0, 0, -1], instances: [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]], bodies: 1,
        min: b.min.map((v, k) => v + shift[k]), max: b.max.map((v, k) => v + shift[k]), size: b.size.map((v) => Math.round(v * 100) / 100), volume: Math.round(volume(mesh)) / 1000,
      });
      if (done) printed[pid] = 1;
      x += b.size[0] + 10;
    } catch (e) {
      log.warn('stl', f, e.message);
    }
  }
  if (!parts.length) throw new Error('Aucun STL lisible');
  return update(id, { parts, printed, revision: p.revision + 1, status: 'a-imprimer' });
}
