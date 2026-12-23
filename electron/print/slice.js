import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { bounds, footprint, openEdges, printFaces, rotate, rotationDown, translate, volume, weld } from '../../shared/mesh.js';
import { readStm } from '../../shared/stm.js';
import { log } from '../core/log.js';
import { killTree, spawnTracked } from '../core/proc.js';
import { exists, fail, readJson, sleep, uid } from '../core/util.js';
import { arrange } from './arrange.js';
import { appsFor, filamentNamed, presetsFor, printer as printerById, processNamed } from './slicers.js';
import { packGcode } from './gcode.js';
import { display, labelOf, normalize, same, SETTINGS } from './labels.js';
import { sliceLocally } from './own-slicer.js';
import { french } from './words.js';
import { read3mf, write3mf } from './threemf.js';

const BEDS = { 'Textured PEI Plate': 'textured_plate_temp', 'Cool Plate': 'cool_plate_temp', 'Engineering Plate': 'eng_plate_temp', 'High Temp Plate': 'hot_plate_temp', 'Supertack Plate': 'supertack_plate_temp' };
const FILAMENT_KEYS = new Set(['nozzle_temperature', 'nozzle_temperature_initial_layer', 'bed_temperature']);
const DENSITY = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07, TPU: 1.21, PC: 1.2, PA: 1.14 };
const HEAT = { PLA: [215, 60], PETG: [240, 80], ABS: [250, 100], ASA: [255, 100], TPU: [225, 45], PC: [270, 105], PA: [260, 90] };
const BASICS = ['layer_height', 'wall_loops', 'top_shell_layers', 'sparse_infill_density', 'sparse_infill_pattern', 'enable_support', 'brim_type'];
const kindOf = (type) => type.toUpperCase().split(/[\s-]/)[0];
const GENERIC = { layer_height: '0.2', initial_layer_print_height: '0.2', wall_loops: '2', top_shell_layers: '4', bottom_shell_layers: '3', sparse_infill_density: '15%', sparse_infill_pattern: 'grid', enable_support: '0', support_type: 'tree(auto)', support_threshold_angle: '30', brim_type: 'auto_brim', brim_width: '5', seam_position: 'aligned', ironing_type: 'no ironing', spiral_mode: '0', fuzzy_skin: 'none', print_sequence: 'by layer', raft_layers: '0' };

export function orient(file, down) {
  const raw = readStm(fs.readFileSync(file));
  const mesh = weld(raw.position, raw.index);
  const r = rotationDown(down || [0, 0, -1]);
  const position = rotate(mesh.position, r);
  const b = bounds(position);
  const shift = [-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]];
  translate(position, ...shift);
  return { mesh: { position, index: mesh.index }, rotation: r, shift, size: b.size };
}

export function inspect(file, down) {
  const o = orient(file, down);
  const f = printFaces(o.mesh, 42);
  const zones = f.zones.sort((a, b) => b[0] - a[0]).slice(0, 4);
  return { size: o.size, contact: f.contact, overhang: f.overhang, open: openEdges(o.mesh), volume: volume(o.mesh), zones };
}

function overrides(presets, name, settings) {
  const base = presets ? presets.lib.get('process', name) : GENERIC;
  const changes = [];
  const values = {};
  for (const [k, v] of Object.entries(settings || {})) {
    if (FILAMENT_KEYS.has(k)) continue;
    const value = normalize(k, v);
    if (k !== 'curr_bed_type' && same(k, base[k], value)) continue;
    values[k] = value;
    changes.push(k);
  }
  return { base, values, changes };
}

export async function plan(project) {
  const p = printerById(project.printer?.id);
  if (!p) throw fail('No printer selected yet: call set_printer first.', 'Choisis une imprimante');
  const cfg = project.print?.config || {};
  const presets = await presetsFor(p, project.printer.nozzle || 0.4);
  const processName = presets ? processNamed(presets, cfg.preset) : null;
  if (presets && !processName) throw fail(`Unknown preset "${cfg.preset}". Available: ${presets.processes.join(' | ')}`, `Préréglage inconnu : ${cfg.preset}`);
  return { printer: p, cfg, presets, processName };
}

function changeList(keys, base, values, family, reasons = {}) {
  return keys.map((k) => ({ key: k, ...labelOf(k, family), value: display(k, values[k]), from: display(k, base?.[k]), why: reasons[k] || null }));
}

const PRESET_ONLY = new Set(['type', 'name', 'from', 'inherits', 'instantiation', 'setting_id', 'compatible_printers', 'compatible_prints', 'compatible_printers_condition', 'compatible_prints_condition', 'description', 'filament_id', 'include']);

function projectConfig(machine, process, filaments, diff) {
  const out = {};
  for (const src of [machine, process]) for (const [k, v] of Object.entries(src)) if (!PRESET_ONLY.has(k)) out[k] = v;
  const keys = new Set(filaments.flatMap((f) => Object.keys(f)));
  for (const k of keys) if (!PRESET_ONLY.has(k)) out[k] = filaments.flatMap((f) => (f[k] === undefined ? [] : [].concat(f[k])));
  return {
    ...out, version: '02.00.00.00', name: 'project_settings', from: 'project', printer_settings_id: machine.name, print_settings_id: process.name,
    filament_settings_id: filaments.map((f) => f.name), filament_ids: filaments.map((f) => f.filament_id || ''), inherits_group: Array(filaments.length + 2).fill(''), different_settings_to_system: diff,
  };
}

function patchProject(file, diff) {
  const all = unzipSync(fs.readFileSync(file));
  const key = 'Metadata/project_settings.config';
  const conf = JSON.parse(strFromU8(all[key]));
  conf.different_settings_to_system = diff;
  all[key] = strToU8(JSON.stringify(conf, null, 4));
  fs.writeFileSync(file, zipSync(all, { level: 1 }));
}

const cancelled = () => Object.assign(fail('Cancelled by a newer request', 'Annulé'), { aborted: true });

async function runCli(exe, args, cwd, { timeout = 600000, signal } = {}) {
  if (signal?.aborted) throw cancelled();
  return new Promise((resolve, reject) => {
    const p = spawnTracked(exe, args, { cwd, stdio: 'ignore' });
    const timer = setTimeout(() => killTree(p), timeout);
    const stop = () => killTree(p);
    signal?.addEventListener('abort', stop, { once: true });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) reject(cancelled()); else resolve(code);
    });
  });
}

async function swap(from, to) {
  for (let i = 0; i < 6; i++) {
    try {
      fs.rmSync(to, { recursive: true, force: true });
      fs.renameSync(from, to);
      return;
    } catch { await sleep(120); }
  }
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from)) fs.copyFileSync(path.join(from, f), path.join(to, f));
}

export async function slice(project, folder, { signal } = {}) {
  const out = path.join(folder, uid('print', 5));
  fs.mkdirSync(out, { recursive: true });
  try {
    const result = await prepare(project, folder, out, signal);
    if (signal?.aborted) throw cancelled();
    await swap(out, path.join(folder, 'print'));
    return result;
  } finally {
    fs.rmSync(out, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}

async function prepare(project, folder, out, signal) {
  const { printer, cfg, presets, processName } = await plan(project);
  const parts = project.parts.filter((p) => !p.ref && p.volume > 0);
  if (!parts.length) throw fail('Nothing to print yet: build at least one part first.', 'Rien à imprimer');
  const apps = await appsFor(printer);
  const family = apps.pc.family;
  const liked = project.printer.filaments || [];

  const filaments = [];
  const groups = new Map();
  const meshes = parts.map((part) => {
    const own = cfg.parts?.[part.id] || {};
    const type = own.filament || cfg.filament || project.material || 'PLA';
    const color = (own.color || part.color || project.color || '#d9d9d6').toUpperCase();
    const key = `${type}|${color}`;
    if (!groups.has(key)) { groups.set(key, filaments.length + 1); filaments.push({ type, color }); }
    const o = orient(path.join(folder, 'meshes', `${part.id}.stm`), own.down || part.down);
    return { key: part.id, name: part.name, part, color, extruder: groups.get(key), group: key, copies: own.copies ?? Math.max(1, part.instances?.length || 1), ...o, own };
  });

  const blocked = [];
  const zone = presets ? [].concat(presets.machine.bed_exclude_area || []).map((s) => String(s).split('x').map(Number)).filter((a) => a.length === 2 && a.every(Number.isFinite)) : [];
  if (zone.length > 2) blocked.push([Math.min(...zone.map((a) => a[0])), Math.min(...zone.map((a) => a[1])), Math.max(...zone.map((a) => a[0])) + 1, Math.max(...zone.map((a) => a[1])) + 1]);
  const items = meshes.flatMap((m) => { const hull = footprint(m.mesh.position); return Array.from({ length: m.copies }, () => ({ key: m.key, hull, group: m.group })); });
  const tall = meshes.filter((m) => m.size[2] > printer.height).map((m) => m.name);
  if (tall.length) throw fail(`Too tall for ${printer.name} (max ${printer.height} mm): ${tall.join(', ')}. Change print_down or split the part.`, `Trop haut pour ${printer.name} (${printer.height} mm) : ${tall.join(', ')}`);
  const { plates, tooBig } = arrange(items, printer.bed, { blocked, round: !!printer.round });
  if (tooBig.length) throw fail(`Does not fit on the ${printer.bed.join(' × ')} mm bed: ${[...new Set(tooBig)].map((k) => meshes.find((m) => m.key === k)?.name || k).join(', ')}. Change print_down, split the part or make it smaller.`, `Trop grand pour le plateau de ${printer.bed.join(' × ')} mm : ${[...new Set(tooBig)].map((k) => meshes.find((m) => m.key === k)?.name || k).join(', ')}`);
  plates.sort((a, b) => meshes.findIndex((m) => m.key === a.items[0].key) - meshes.findIndex((m) => m.key === b.items[0].key));

  const { base, values, changes } = overrides(presets, processName, cfg.settings);
  const perPart = {};
  for (const m of meshes) {
    const o = overrides(presets, processName, m.own.settings);
    const keys = o.changes.filter((k) => !(k in values) || values[k] !== o.values[k]);
    if (keys.length) perPart[m.key] = { values: Object.fromEntries(keys.map((k) => [k, o.values[k]])), list: changeList(keys, { ...base, ...values }, o.values, family, m.own.reasons) };
  }

  const names = filaments.map((f) => (presets ? filamentNamed(presets, f.type, liked) : null));
  const missing = filaments.filter((_, i) => presets && !names[i]).map((f) => f.type);
  if (missing.length) throw fail(`No filament preset for ${[...new Set(missing)].join(', ')} on this printer. Types available: ${[...new Set(presets.filaments.map((n) => [].concat(presets.lib.get('filament', n).filament_type)[0]))].join(', ')}`, `Pas de préréglage ${[...new Set(missing)].join(', ')} pour ${printer.name}`);

  const temps = {};
  for (const k of FILAMENT_KEYS) if (cfg.settings?.[k] !== undefined) temps[k] = normalize(k, cfg.settings[k]);
  const bedType = values.curr_bed_type || presets?.bed || null;
  const result = {
    at: Date.now(), revision: project.revision, printer: printer.id, nozzle: project.printer.nozzle || 0.4, preset: processName ? processName.replace(/\s*@.*$/, '') : null, slicer: null, changes: changeList(changes, base, values, family, cfg.reasons), parts: {},
    filaments: filaments.map((f, i) => ({ ...f, name: names[i] ? names[i].replace(/\s*@.*$/, '') : f.type })), plates: [], seconds: 0, grams: 0, warnings: [], supports: false, bed: printer.bed, height: printer.height,
  };
  for (const [k, v] of Object.entries(perPart)) result.parts[k] = v.list;

  const spec = {
    title: project.name, bed: printer.bed, version: '02.00.00.00',
    parts: meshes.map((m) => ({ key: m.key, name: m.name, mesh: m.mesh, extruder: m.extruder, settings: perPart[m.key]?.values })),
    plates: plates.map((pl) => ({ name: '', items: pl.items })),
  };
  const place = (pl) => pl.items.map((it) => ({ part: it.key, x: it.x, y: it.y, angle: it.angle }));
  result.placement = Object.fromEntries(meshes.map((m) => [m.key, { rotation: m.rotation, shift: m.shift, size: m.size }]));

  if (presets) {
    const machine = { ...presets.machine, inherits: '' };
    const process = { ...base, ...values, inherits: '', name: processName, enable_arc_fitting: '0' };
    if (bedType) process.curr_bed_type = bedType;
    const fil = names.map((n, i) => {
      const f = { ...presets.lib.get('filament', n), inherits: '', filament_colour: [filaments[i].color] };
      const width = [].concat(f.nozzle_temperature || ['0']).length;
      for (const [k, v] of Object.entries(temps)) {
        if (k === 'bed_temperature') for (const b of Object.values(BEDS)) { if (f[b]) { f[b] = Array(width).fill(v); f[`${b}_initial_layer`] = Array(width).fill(v); } } else f[k] = Array(width).fill(v);
      }
      return f;
    });
    const f0 = fil[0];
    const bedKey = BEDS[bedType] || 'textured_plate_temp';
    const filBase = presets.lib.get('filament', names[0]);
    for (const [k, v] of Object.entries(temps)) {
      const from = k === 'bed_temperature' ? filBase[bedKey] : filBase[k];
      if (!same(k, from, v)) result.changes.push({ key: k, ...labelOf(k, family), value: display(k, v), from: display(k, from), why: cfg.reasons?.[k] || null });
    }
    result.temperatures = { nozzle: Number([].concat(f0.nozzle_temperature)[0]), bed: Number([].concat(f0[bedKey] || 0)[0]) || null, plate: bedType };
    const write = (n, d) => fs.writeFileSync(path.join(out, n), JSON.stringify(d));
    write('machine.json', machine);
    write('process.json', process);
    fil.forEach((f, i) => write(`filament-${i + 1}.json`, f));
    const tempKeys = Object.keys(temps).flatMap((k) => (k === 'bed_temperature' ? Object.values(BEDS).flatMap((b) => [b, `${b}_initial_layer`]) : [k]));
    const diff = [Object.keys(values).join(';'), ...fil.map(() => tempKeys.join(';')), ''];
    fs.writeFileSync(path.join(out, 'source.3mf'), write3mf({ ...spec, config: projectConfig(machine, process, fil, diff) }).data);
    const args = ['--debug', '1', '--load-settings', 'machine.json;process.json', '--load-filaments', fil.map((_, i) => `filament-${i + 1}.json`).join(';'), '--slice', '0', '--export-3mf', 'project.3mf', '--outputdir', out, 'source.3mf'];
    const t0 = Date.now();
    const code = await runCli(presets.slicer.exe, args, out, { signal });
    const info = readJson(path.join(out, 'result.json'));
    log.info('slice', presets.slicer.id, 'code', code, info?.return_code, info?.error_string, `${Date.now() - t0} ms`);
    const target = path.join(out, 'project.3mf');
    if (info?.return_code === 0 && exists(target)) {
      result.slicer = presets.slicer.id;
      patchProject(target, diff);
      const zip = read3mf(fs.readFileSync(target), (n) => n === 'Metadata/slice_info.config');
      const meta = zip.text('Metadata/slice_info.config') || '';
      const blocks = meta.split('<plate>').slice(1);
      for (const [i, pl] of plates.entries()) {
        const gcode = path.join(out, `plate_${i + 1}.gcode`);
        const b = blocks.find((x) => x.includes(`key="index" value="${i + 1}"`)) || '';
        const seconds = Number(b.match(/key="prediction" value="([\d.]+)"/)?.[1]) || 0;
        if (!exists(gcode)) continue;
        const text = fs.readFileSync(gcode, 'utf8');
        const pack = packGcode(text, { seconds }, { bed: printer.bed });
        fs.writeFileSync(path.join(out, `plate-${i + 1}.path`), pack.data);
        const which = filaments.findIndex((f) => `${f.type}|${f.color}` === pl.group), spool = fil[which] || f0;
        const area = Math.PI * (parseFloat([].concat(spool.filament_diameter || 1.75)[0]) / 2) ** 2;
        const grams = Number(b.match(/key="weight" value="([\d.]+)"/)?.[1]) || Math.round((pack.fed * area * parseFloat([].concat(spool.filament_density || 1.24)[0])) / 10) / 100;
        const supports = /key="support_used" value="true"/.test(b);
        result.supports = result.supports || supports;
        result.plates.push({ index: i + 1, items: place(pl), filament: which, color: pl.group.split('|')[1], seconds, grams, layers: pack.layers, segments: pack.count, supports });
        for (const m of b.matchAll(/<warning msg="([^"]+)" level="(\d)"/g)) if (!/timelapse/.test(m[1])) result.warnings.push(m[1]);
        fs.rmSync(gcode, { force: true });
      }
      for (const f of ['source.3mf', 'machine.json', 'process.json', 'result.json', ...fil.map((_, i) => `filament-${i + 1}.json`)]) fs.rmSync(path.join(out, f), { force: true });
    } else {
      result.warnings.push(info?.error_string || `slicer exit code ${code}`);
    }
  }
  if (!result.slicer) {
    if (!presets) {
      const [nozzle, plate] = HEAT[kindOf(filaments[0].type)] || HEAT.PLA;
      result.temperatures = { nozzle: Number(temps.nozzle_temperature) || nozzle, bed: Number(temps.bed_temperature) || plate, plate: null };
      result.changes = [...BASICS.filter((k) => !(k in values)).map((k) => ({ key: k, ...labelOf(k, family), value: display(k, base[k]), from: null, why: null, base: true })), ...result.changes];
    }
    const conf = { ...GENERIC, ...(presets ? Object.fromEntries(Object.keys(SETTINGS).filter((k) => base[k] !== undefined).map((k) => [k, [].concat(base[k])[0]])) : {}), ...values };
    for (const [i, pl] of plates.entries()) {
      const r = await sliceLocally(pl.items.map((it) => ({ ...it, mesh: spec.parts.find((q) => q.key === it.key).mesh, settings: perPart[it.key]?.values })), conf, { bed: printer.bed, density: DENSITY[kindOf(pl.group.split('|')[0])] || 1.24, check: () => { if (signal?.aborted) throw cancelled(); } });
      fs.writeFileSync(path.join(out, `plate-${i + 1}.path`), r.data);
      result.plates.push({ index: i + 1, items: place(pl), filament: filaments.findIndex((f) => `${f.type}|${f.color}` === pl.group), color: pl.group.split('|')[1], seconds: r.seconds, grams: r.grams, layers: r.layers, segments: r.count, supports: false });
    }
    fs.writeFileSync(path.join(out, 'project.3mf'), write3mf(spec).data);
    fs.rmSync(path.join(out, 'source.3mf'), { force: true });
    result.slicer = 'estimation';
  }
  result.seconds = Math.round(result.plates.reduce((a, b) => a + b.seconds, 0));
  result.grams = Math.round(result.plates.reduce((a, b) => a + b.grams, 0) * 10) / 10;
  result.warnings = [...new Set(result.warnings.map((w) => french(w, presets?.slicer.exe)).filter(Boolean))];
  return result;
}
