import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { writeStl } from '../shared/mesh.js';
import { bus } from './core/bus.js';
import { log } from './core/log.js';
import { settings } from './core/settings.js';
import { exists, safeName, uid } from './core/util.js';
import { inspect, orient, slice } from './print/slice.js';
import { appsFor, presetsFor, printer, slicers } from './print/slicers.js';
import { normalize } from './print/labels.js';
import * as store from './project/store.js';

let fusion = null;
let studio = null;
const building = new Map();
const slicing = new Map();
const saves = new Map();
const shots = new Map();
const recent = [];

export function connect(parts) {
  fusion = parts.fusion;
  studio = parts.studio;
}

export const activity = (id) => ({ building: building.has(id), slicing: slicing.has(id) });

function tail(file, onLine) {
  let at = 0, rest = Buffer.alloc(0);
  const read = () => {
    let size;
    try { size = fs.statSync(file).size; } catch { return; }
    if (size <= at) return;
    const fd = fs.openSync(file, 'r');
    const chunk = Buffer.alloc(size - at);
    fs.readSync(fd, chunk, 0, chunk.length, at);
    fs.closeSync(fd);
    at = size;
    rest = Buffer.concat([rest, chunk]);
    for (let i = rest.indexOf(10); i >= 0; i = rest.indexOf(10)) {
      const line = rest.subarray(0, i).toString('utf8');
      rest = rest.subarray(i + 1);
      if (line.trim()) onLine(JSON.parse(line));
    }
  };
  const timer = setInterval(read, 30);
  return () => { clearInterval(timer); read(); };
}

function touch(id) {
  const i = recent.indexOf(id);
  if (i >= 0) recent.splice(i, 1);
  recent.unshift(id);
  for (const old of recent.splice(3)) if (store.has(old)) closeDesign(old).catch((e) => log.warn('close', e.message));
}

export async function closeDesign(id) {
  if (!store.has(id) || fusion.state === 'off' || fusion.state === 'absent') return;
  await saveDesign(id);
  await fusion.call('close', { project: id }, { timeout: 30000 });
}

async function saveDesign(id) {
  clearTimeout(saves.get(id));
  if (!saves.delete(id)) return;
  await fusion.call('save', { project: id, dir: store.folder(id) }, { timeout: 60000 });
}

function saveSoon(id) {
  clearTimeout(saves.get(id));
  saves.set(id, setTimeout(() => saveDesign(id).catch((e) => log.warn('save', e.message)), 5000));
}

export async function flushDesigns() {
  for (const id of [...saves.keys()]) if (store.has(id)) await saveDesign(id);
}

export async function build(id, { code, title = '', reset = false }) {
  if (building.has(id)) throw new Error('A build is already running for this project.');
  const project = store.get(id);
  const bid = `b${String(Date.now())}`;
  const dir = store.inside(id, 'builds', bid);
  fs.mkdirSync(dir, { recursive: true });
  building.set(id, bid);
  const ops = [];
  bus.emit('build', { project: id, build: bid, type: 'start', title });
  const stop = tail(path.join(dir, 'events.ndjson'), (e) => {
    if (e.type === 'op') ops.push(e);
    bus.emit('build', { project: id, build: bid, ...e });
  });
  try {
    if (['idee', 'a-imprimer', 'impression', 'a-monter', 'termine'].includes(project.status)) store.update(id, { status: 'conception' });
    const r = await fusion.call('run', { project: id, dir: store.folder(id), build: dir, code, reset, title: project.name });
    stop();
    touch(id);
    if (r.parts) {
      store.update(id, (p) => {
        const ids = new Set(r.parts.map((x) => x.id));
        const builds = [...(reset ? [] : p.builds), { id: bid, at: Date.now(), title, ok: !!r.ok, ops: ops.length }];
        return { parts: [...p.parts.filter((x) => x.imported && !ids.has(x.id)), ...r.parts], hardware: r.hardware, revision: p.revision + 1, builds, printed: Object.fromEntries(Object.entries(p.printed).filter(([k]) => !r.touched.includes(k) && (ids.has(k) || p.parts.some((x) => x.imported && x.id === k)))) };
      });
      prune(id);
      saveSoon(id);
    }
    if (!r.ok && !r.parts) throw new Error(r.error);
    return r;
  } finally {
    stop();
    building.delete(id);
    bus.emit('build', { project: id, build: bid, type: 'done' });
  }
}

function prune(id) {
  const p = store.get(id);
  const live = new Set(p.parts.map((x) => `${x.id}.stm`));
  const dir = store.inside(id, 'meshes');
  if (exists(dir)) for (const f of fs.readdirSync(dir)) if (!live.has(f)) fs.rmSync(path.join(dir, f), { force: true });
  const keep = new Set(p.builds.map((b) => b.id));
  const builds = store.inside(id, 'builds');
  for (const d of fs.readdirSync(builds)) if (!keep.has(d)) fs.rmSync(path.join(builds, d), { recursive: true, force: true });
}

export function stopBuild(id) {
  if (building.has(id)) fusion.cancel();
}

export function stopBuilds() {
  if (building.size) fusion.cancel();
}

export async function check(id) {
  const p = store.get(id);
  const real = p.parts.filter((x) => !x.ref && x.size);
  if (!real.length) throw new Error('No printable part yet.');
  const clash = real.every((x) => x.imported) ? { clashes: [] } : await fusion.call('check', { project: id, dir: store.folder(id) }, { timeout: 180000 });
  const bed = printer(p.printer?.id);
  const refs = new Set(p.parts.filter((x) => x.ref).map((x) => x.name));
  const parts = real.map((x) => {
    const r = inspect(store.inside(id, 'meshes', `${x.id}.stm`), x.down);
    const notes = [];
    if (x.bodies > 1) notes.push(`${x.bodies} separate pieces that do not touch: merge them or make several parts`);
    if (r.open) notes.push(`mesh not watertight (${r.open} open edges)`);
    if (r.contact < 25) notes.push(`only ${r.contact.toFixed(0)} mm² on the bed: change print_down or add a flat base`);
    if (r.overhang > 60) notes.push(`${r.overhang.toFixed(0)} mm² of overhangs beyond 45°, biggest around ${r.zones.slice(0, 2).map((z) => `z=${z[3].toFixed(1)} (${z[0].toFixed(0)} mm²)`).join(', ')} above the bed: change print_down, add chamfers or enable supports`);
    if (bed) {
      const [a, b] = [Math.max(r.size[0], r.size[1]), Math.min(r.size[0], r.size[1])];
      if (a > Math.max(...bed.bed) || b > Math.min(...bed.bed) || r.size[2] > bed.height) notes.push(`${r.size.map((v) => v.toFixed(0)).join(' × ')} mm does not fit the ${bed.name} (${bed.bed.join(' × ')} × ${bed.height})`);
    }
    return { name: x.name, print_size: r.size.map((v) => Math.round(v * 10) / 10), bed_contact_mm2: Math.round(r.contact), overhang_mm2: Math.round(r.overhang), notes };
  });
  const clashes = clash.clashes.map((c) => ({ ...c, with_reference: refs.has(c.a) || refs.has(c.b) || undefined }));
  return { ok: !clashes.length && parts.every((x) => !x.notes.length), clashes, parts };
}

export async function look(id, opts = {}) {
  const p = store.get(id);
  if (!p.parts.length) throw new Error('Nothing to look at yet: build something first.');
  return studio.render('sheet', { project: scene(p), ...opts });
}

export function scene(p) {
  return {
    id: p.id, revision: p.revision, color: p.color, hardware: p.hardware, assembly: p.assembly,
    parts: p.parts.filter((x) => x.size).map((x) => ({ id: x.id, name: x.name, color: x.color, ref: x.ref, down: x.down, instances: x.instances, min: x.min, max: x.max, size: x.size, url: `strate://p/${p.id}/meshes/${x.id}.stm?r=${p.revision}` })),
  };
}

export async function setPrint(id, config) {
  slicing.get(id)?.ctl.abort();
  const job = { ctl: new AbortController() };
  job.done = runSlice(id, config, job);
  slicing.set(id, job);
  return job.done;
}

async function runSlice(id, config, job) {
  await null;
  store.update(id, (p) => ({ print: { ...(p.print || {}), config, busy: true, error: null } }));
  try {
    const result = await slice(store.get(id), store.folder(id), { signal: job.ctl.signal });
    store.update(id, { print: { config, result, busy: false, error: null } });
    return result;
  } catch (e) {
    const newer = slicing.get(id);
    if (newer && newer !== job) return newer.done;
    if (store.has(id)) store.update(id, (p) => ({ print: { ...p.print, busy: false, error: e.aborted ? null : e.fr || e.message } }));
    throw e;
  } finally {
    if (slicing.get(id) === job) slicing.delete(id);
  }
}

export function stopSlice(id) {
  slicing.get(id)?.ctl.abort();
}

export async function reslice(id, patch = {}) {
  const old = store.get(id).print?.config || {};
  return setPrint(id, { ...old, ...patch });
}

export function mergePrint(id, { preset, filament, settings: set = [], parts = [] }) {
  const old = store.get(id).print?.config || {};
  const p = store.get(id);
  const conf = { preset: preset ?? old.preset ?? null, filament: filament ?? old.filament ?? p.material, settings: {}, reasons: {}, parts: {} };
  for (const s of set) {
    conf.settings[s.key] = normalize(s.key, s.value);
    if (s.why) conf.reasons[s.key] = s.why;
  }
  for (const q of parts) {
    const part = p.parts.find((x) => x.id === q.part || x.name.toLowerCase() === String(q.part).toLowerCase());
    if (!part) throw new Error(`No part named "${q.part}". Parts: ${p.parts.map((x) => x.name).join(', ')}`);
    const own = {};
    if (q.down) own.down = vector(q.down);
    if (q.filament) own.filament = q.filament;
    if (q.copies) own.copies = q.copies;
    if (q.settings?.length) {
      own.settings = {};
      own.reasons = {};
      for (const s of q.settings) { own.settings[s.key] = normalize(s.key, s.value); if (s.why) own.reasons[s.key] = s.why; }
    }
    conf.parts[part.id] = own;
  }
  return conf;
}

export function vector(v) {
  if (Array.isArray(v)) return v.map(Number);
  const m = String(v).trim().toLowerCase().match(/^([+-]?)([xyz])$/);
  if (!m) throw new Error(`Direction "${v}" not understood: use x, -x, y, -y, z, -z or [x, y, z].`);
  const s = m[1] === '-' ? -1 : 1;
  return ['x', 'y', 'z'].map((k) => (k === m[2] ? s : 0));
}

export function setAssembly(id, { intro = '', tools = [], steps }) {
  const p = store.get(id);
  const partId = (n) => {
    const x = p.parts.find((q) => q.id === n || q.name.toLowerCase() === String(n).toLowerCase());
    if (!x) throw new Error(`No part named "${n}". Parts: ${p.parts.map((q) => q.name).join(', ')}`);
    return x.id;
  };
  const hw = new Set(p.hardware.map((h) => h.id));
  const used = new Set();
  const usedHw = new Set();
  const list = steps.map((s, i) => {
    const parts = (s.parts || []).map(partId);
    const base = (s.base || []).map(partId);
    for (const h of s.hardware || []) if (!hw.has(h)) throw new Error(`Step ${i + 1}: unknown hardware "${h}". Available: ${[...hw].join(', ') || 'none'}`);
    parts.forEach((x) => used.add(x));
    base.forEach((x) => used.add(x));
    (s.hardware || []).forEach((h) => usedHw.add(h));
    return { id: uid('s', 5), title: s.title, text: s.text, tip: s.tip || null, parts, base, from: s.from ? vector(s.from) : null, turn: s.turn || 0, hardware: s.hardware || [], minutes: s.minutes || null };
  });
  const own = p.parts.filter((x) => !x.ref);
  if (own.length === 1 && !used.has(own[0].id)) { list[0].parts.push(own[0].id); used.add(own[0].id); }
  const lost = own.filter((x) => !used.has(x.id)).map((x) => x.name);
  const lostHw = [...hw].filter((h) => !usedHw.has(h));
  if (lost.length) throw new Error(`These parts are in no step: ${lost.join(', ')}. The first step must introduce the starting part in "parts" or "base".`);
  store.update(id, { assembly: { intro, tools, steps: list, at: Date.now() } });
  return { steps: list.length, unused_hardware: lostHw };
}

export async function finish(id) {
  const p = store.get(id);
  if (!p.parts.length) return;
  await thumbnails(id);
  if (saves.has(id)) await saveDesign(id).catch((e) => log.warn('save', e.message));
  if (p.status === 'conception') store.update(id, { status: p.print?.result ? 'a-imprimer' : 'conception' });
}

export async function thumbnails(id) {
  const p = store.get(id);
  if (!p.parts.some((x) => x.size)) return;
  const { sprite, still } = await studio.render('spin', { project: scene(p) });
  fs.writeFileSync(store.inside(id, 'spin.webp'), Buffer.from(sprite, 'base64'));
  fs.writeFileSync(store.inside(id, 'thumb.png'), Buffer.from(still, 'base64'));
  store.update(id, { thumb: Date.now() }, { touch: false });
}

export function thumbSoon(id) {
  clearTimeout(shots.get(id));
  shots.set(id, setTimeout(() => {
    shots.delete(id);
    if (store.has(id)) thumbnails(id).catch((e) => log.warn('thumb', e.message));
  }, 700));
}

export async function openInSlicer(id) {
  const p = store.get(id);
  const file = store.inside(id, 'print', 'project.3mf');
  if (!exists(file)) throw new Error('Le fichier d\'impression n\'est pas encore prêt.');
  const name = safeName(p.name, 'projet');
  let target = store.inside(id, 'print', `${name}.3mf`);
  try { fs.copyFileSync(file, target); } catch {
    target = store.inside(id, 'print', `${name}-${Date.now().toString(36)}.3mf`);
    fs.copyFileSync(file, target);
  }
  const machine = printer(p.printer?.id);
  const all = await slicers();
  const apps = machine ? await appsFor(machine) : null;
  const app = all[apps?.pc.id] || all[apps?.other?.id];
  if (!app) return { file: target, app: null };
  const child = spawn(app.exe, [target], { detached: true, stdio: 'ignore' });
  child.on('error', (e) => log.warn('slicer', app.name, e.message));
  child.unref();
  return { file: target, app: app.name };
}

export async function exportAs(id, format, target) {
  const p = store.get(id);
  if (format === 'f3d') {
    await saveDesign(id);
    const f = store.inside(id, 'design.f3d');
    if (!exists(f)) await fusion.call('save', { project: id, dir: store.folder(id) });
    fs.copyFileSync(f, target);
  } else if (format === 'step') {
    const r = await fusion.call('export', { project: id, dir: store.folder(id), file: target }, { timeout: 180000 });
    if (!r.ok) throw new Error(r.error || 'Export refusé par Fusion');
  } else if (format === '3mf') {
    fs.copyFileSync(store.inside(id, 'print', 'project.3mf'), target);
  } else if (format === 'stl') {
    const files = {};
    for (const x of p.parts.filter((q) => !q.ref && q.size)) files[`${safeName(x.name)}.stl`] = writeStl(orient(store.inside(id, 'meshes', `${x.id}.stm`), x.down).mesh);
    fs.writeFileSync(target, zipSync(files, { level: 6 }));
  } else if (format === 'notice') {
    fs.writeFileSync(target, strToU8(notice(p)));
  }
  return target;
}

function notice(p) {
  const a = p.assembly;
  const out = [`# ${p.name}`, ''];
  if (p.summary) out.push(p.summary, '');
  if (p.print?.result) {
    const r = p.print.result;
    out.push('## Impression', '', `- Imprimante : ${printer(r.printer)?.name || ''}`, ...(r.preset ? [`- Préréglage : ${r.preset}`] : []), ...(r.temperatures ? [`- Buse : ${r.temperatures.nozzle} °C`, `- Plateau : ${r.temperatures.bed} °C`] : []), ...r.changes.map((c) => `- ${c.label} : ${c.value}`), '');
  }
  if (a) {
    out.push('## Montage', '');
    if (a.intro) out.push(a.intro, '');
    a.steps.forEach((s, i) => out.push(`${i + 1}. **${s.title}** — ${s.text}${s.tip ? ` (${s.tip})` : ''}`));
  }
  return `${out.join('\n')}\n`;
}

export async function printerInfo(id) {
  const m = printer(id);
  if (!m) return null;
  const [apps, presets] = await Promise.all([appsFor(m), presetsFor(m, 0.4).catch(() => null)]);
  return { ...m, apps, presets: presets ? presets.processes.map((n) => n.replace(/\s*@.*$/, '')) : [], standard: presets ? presets.process.replace(/\s*@.*$/, '') : null };
}

