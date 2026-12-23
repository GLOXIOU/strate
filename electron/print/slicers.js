import fs from 'node:fs';
import path from 'node:path';
import { RESOURCES, userDir } from '../core/paths.js';
import { run } from '../core/proc.js';
import { exists, readJson, writeJson } from '../core/util.js';
import { APPS, appFor, mobileFor } from './apps.js';

let printers = null;
let installed = null;
const libraries = new Map();
const lists = new Map();

function catalogue() {
  if (!printers) printers = readJson(path.join(RESOURCES, 'printers.json'), []);
  return printers;
}

const plain = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (s) => plain(s).replace(/\+/g, ' plus ').replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2').split(/[^a-z0-9.]+/).filter(Boolean);
const tight = (s) => plain(s).replace(/\+/g, 'plus').replace(/[^a-z0-9]+/g, '');

export function printer(id) {
  return catalogue().find((p) => p.id === id) || null;
}

export function searchPrinters(query, limit = 8) {
  const q = tight(query);
  if (!q) return [];
  const qw = words(query);
  const out = [];
  for (const p of catalogue()) {
    const name = tight(p.name), full = tight(p.brand + p.name);
    const pw = new Set([...words(p.brand), ...words(p.name)]);
    let score = 0;
    if (name === q || full === q) score = 100;
    else if (tight(p.brand.split(' ')[0] + p.name) === q) score = 98;
    else if (qw.length && qw.every((w, i) => words(p.name)[i] === w)) score = 92 - (name.length - q.length) * 0.5;
    else if (name.startsWith(q)) score = 80 - (name.length - q.length);
    else if (full.startsWith(q)) score = 70 - (full.length - q.length) * 0.5;
    else if (full.includes(q)) score = 55 - (full.length - q.length) * 0.4;
    else {
      const hit = qw.filter((w) => pw.has(w) || [...pw].some((x) => x.startsWith(w))).length;
      if (hit === qw.length) score = 45 - (pw.size - hit) * 2;
      else if (hit >= 2) score = 20 + hit;
    }
    if (score > 0) out.push([score + (p.brand === 'Bambu Lab' ? 1 : 0), p]);
  }
  return out.sort((a, b) => b[0] - a[0] || a[1].name.length - b[1].name.length).slice(0, limit).map((x) => x[1]);
}

function findExe(dir, pattern, depth = 2) {
  let list;
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  const hit = list.find((e) => e.isFile() && pattern.test(e.name));
  if (hit) return path.join(dir, hit.name);
  if (!depth) return null;
  for (const e of list.filter((x) => x.isDirectory()).sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }))) {
    const f = findExe(path.join(dir, e.name), pattern, depth - 1);
    if (f) return f;
  }
  return null;
}

async function registryDirs() {
  if (process.platform !== 'win32') return [];
  const keys = ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall'];
  const all = await Promise.all(keys.map((k) => run('reg', ['query', k, '/s', '/v', 'InstallLocation'], { timeout: 8000 })));
  return all.flatMap((r) => [...r.out.matchAll(/InstallLocation\s+REG_SZ\s+(.+)/g)].map((m) => m[1].trim().replace(/^"|"$/g, ''))).filter(Boolean);
}

export async function slicers({ refresh = false } = {}) {
  if (installed && !refresh) return installed;
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
  const extra = await registryDirs();
  const found = {};
  for (const [id, a] of Object.entries(APPS)) {
    const dirs = [...roots.flatMap((r) => a.dirs.map((d) => path.join(r, d))), ...extra.filter((d) => a.dirs.some((n) => plain(d).includes(plain(n))))];
    for (const d of dirs) {
      const exe = findExe(d, a.exe);
      if (!exe) continue;
      const profiles = path.join(path.dirname(exe), 'resources', 'profiles');
      found[id] = { id, name: a.name, family: a.family, exe, profiles: exists(profiles) ? profiles : null };
      break;
    }
  }
  installed = found;
  return installed;
}

class Library {
  constructor(root, vendor) {
    this.dir = path.join(root, vendor);
    const file = path.join(root, `${vendor}.json`);
    const index = readJson(file, {});
    this.stamp = `${file}|${index.version || ''}|${fs.statSync(file).size}`;
    this.files = { machine: new Map(), process: new Map(), filament: new Map(), machine_model: new Map() };
    for (const kind of Object.keys(this.files)) for (const e of index[`${kind}_list`] || []) this.files[kind].set(e.name, e.sub_path);
    this.cache = new Map();
    this.raw = new Map();
  }

  model(name) {
    const sub = this.files.machine_model.get(name);
    return (sub && readJson(path.join(this.dir, sub))) || {};
  }

  async warm(kind) {
    const todo = this.names(kind).filter((n) => !this.raw.has(`${kind}/${n}`));
    const worker = async () => {
      for (let n = todo.pop(); n; n = todo.pop()) {
        const text = await fs.promises.readFile(path.join(this.dir, this.files[kind].get(n)), 'utf8').catch(() => null);
        let data = null;
        try { data = text && JSON.parse(text); } catch { data = null; }
        this.raw.set(`${kind}/${n}`, data);
      }
    };
    await Promise.all(Array.from({ length: 48 }, worker));
  }

  names(kind) { return [...this.files[kind].keys()]; }

  get(kind, name) {
    const key = `${kind}/${name}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const sub = this.files[kind].get(name) || path.join(kind, `${name}.json`);
    const own = this.raw.get(key) ?? readJson(path.join(this.dir, sub));
    if (!own) return null;
    const out = own.inherits ? { ...this.get(kind, own.inherits) } : {};
    for (const inc of own.include || []) {
      const e = this.get(kind, inc);
      if (e) for (const [k, v] of Object.entries(e)) if (!['type', 'name', 'from', 'instantiation', 'setting_id', 'inherits'].includes(k)) out[k] = v;
    }
    Object.assign(out, own);
    delete out.include;
    this.cache.set(key, out);
    return out;
  }
}

function library(root, vendor) {
  const key = `${root}|${vendor}`;
  if (!libraries.has(key)) libraries.set(key, exists(path.join(root, `${vendor}.json`)) ? new Library(root, vendor) : null);
  return libraries.get(key);
}

const usable = (p) => p && String(p.instantiation) !== 'false';
const shortName = (n) => n.replace(/\s*@.*$/, '');

async function compatible(lib, machine) {
  const key = `${lib.stamp}|${machine}`;
  if (lists.has(key)) return lists.get(key);
  const file = userDir('cache', 'presets.json');
  const saved = readJson(file, {});
  if (!saved[key]) {
    await Promise.all([lib.warm('process'), lib.warm('filament')]);
    const fits = (kind) => lib.names(kind).filter((n) => { const x = lib.get(kind, n); return usable(x) && [].concat(x.compatible_printers || []).includes(machine); });
    saved[key] = { processes: fits('process'), filaments: fits('filament') };
    writeJson(file, saved, false);
  }
  lists.set(key, saved[key]);
  return saved[key];
}

export async function presetsFor(p, nozzle = 0.4) {
  const all = await slicers();
  const own = appFor(p.brand);
  const order = [own, 'orca', 'bambu', ...Object.keys(all)].filter((id, i, a) => a.indexOf(id) === i && all[id]?.family === 'bambu' && all[id].profiles);
  for (const id of order) {
    const lib = library(all[id].profiles, p.vendor || p.brand);
    if (!lib) continue;
    const model = p.model || `${p.brand} ${p.name}`;
    const machines = lib.names('machine').map((n) => lib.get('machine', n)).filter((m) => usable(m) && m.printer_model === model);
    const machine = machines.find((m) => Math.abs(parseFloat([].concat(m.nozzle_diameter)[0]) - nozzle) < 0.01) || machines[0];
    if (!machine) continue;
    const { processes, filaments } = await compatible(lib, machine.name);
    if (!processes.length || !filaments.length) continue;
    const standard = processes.includes(machine.default_print_profile) ? machine.default_print_profile : processes.find((n) => /standard/i.test(n)) || processes[0];
    return { slicer: all[id], lib, machine, processes, filaments, process: standard, bed: lib.model(model).default_bed_type || machine.default_bed_type || null };
  }
  return null;
}

export function processNamed(presets, wanted) {
  if (!wanted) return presets.process;
  const w = tight(wanted);
  return presets.processes.find((n) => n === wanted) || presets.processes.find((n) => tight(shortName(n)) === w) || presets.processes.find((n) => tight(shortName(n)).includes(w)) || null;
}

export function filamentNamed(presets, wanted, liked = []) {
  const type = (n) => String([].concat(presets.lib.get('filament', n)?.filament_type || '')[0]).toUpperCase();
  const w = String(wanted || 'PLA').trim();
  const exact = presets.filaments.find((n) => tight(n) === tight(w) || tight(shortName(n)) === tight(w));
  if (exact) return exact;
  const mine = presets.filaments.filter((n) => type(n) === w.toUpperCase());
  const support = (n) => /support/i.test(n);
  return liked.find((n) => mine.includes(n)) || [].concat(presets.machine.default_filament_profile || []).find((n) => mine.includes(n))
    || mine.find((n) => /generic/i.test(n) && !support(n)) || mine.find((n) => !support(n))
    || presets.filaments.find((n) => tight(n).includes(tight(w)) && !support(n)) || null;
}

export async function userChoice() {
  for (const id of ['bambu', 'orca']) {
    const conf = APPS[id].conf;
    const file = path.join(process.env.APPDATA || '', ...conf);
    if (!exists(file)) continue;
    const raw = fs.readFileSync(file, 'utf8');
    let data;
    try { data = JSON.parse(raw.slice(0, raw.lastIndexOf('}') + 1)); } catch { continue; }
    const name = data?.presets?.machine || data?.presets?.printer;
    const liked = [].concat(data?.presets?.filaments || []).filter((x) => typeof x === 'string');
    data = null;
    if (!name) continue;
    const nozzle = parseFloat(name.match(/([\d.]+)\s*nozzle/i)?.[1] || '0.4');
    const model = name.replace(/\s*[\d.]+\s*nozzle.*$/i, '').trim();
    const p = catalogue().find((x) => (x.model || `${x.brand} ${x.name}`) === model);
    if (p) return { id: p.id, nozzle, filaments: liked };
  }
  return null;
}

export async function appsFor(p) {
  const all = await slicers();
  const own = appFor(p.brand);
  const other = all[own] ? null : (await presetsFor(p).catch(() => null))?.slicer;
  return {
    pc: { id: own, name: APPS[own].name, family: APPS[own].family, url: APPS[own].url, installed: !!all[own] },
    other: other ? { id: other.id, name: other.name, installed: true } : null,
    mobile: mobileFor(p.brand),
  };
}

export function cover(p) {
  const root = installed && Object.values(installed).find((s) => s.profiles && exists(path.join(s.profiles, p.vendor || p.brand)));
  if (!root) return null;
  const file = path.join(root.profiles, p.vendor || p.brand, `${p.model || `${p.brand} ${p.name}`}_cover.png`);
  return exists(file) ? file : null;
}
