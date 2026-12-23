import fs from 'node:fs';
import { z } from 'zod';
import { bus } from '../core/bus.js';
import { saveSettings, settings } from '../core/settings.js';
import { uid } from '../core/util.js';
import { SETTINGS } from '../print/labels.js';
import { appsFor, presetsFor, printer, searchPrinters, userChoice } from '../print/slicers.js';
import * as store from '../project/store.js';
import * as S from '../services.js';
import { GUIDE } from './guide.js';

const asks = new Map();
const COLOR = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const DIRECTION = z.union([z.enum(['x', '-x', 'y', '-y', 'z', '-z']), z.array(z.number()).length(3)]);
const SETTING = z.object({ key: z.enum(Object.keys(SETTINGS)), value: z.union([z.string(), z.number(), z.boolean()]), why: z.string().max(140).optional().describe('Short reason in French, shown to the user') });
const VIEWS = ['iso', 'iso_back', 'iso_below', 'front', 'back', 'left', 'right', 'top', 'bottom'];

const round = (v) => Math.round(v * 100) / 100;
const partInfo = (x) => ({ name: x.name, ...(x.ref ? { reference: true } : {}), ...(x.imported ? { imported_stl: true } : {}), size: x.size?.map(round) || 'empty', min: x.min?.map(round), max: x.max?.map(round), volume_cm3: x.volume, ...(x.instances?.length > 1 ? { copies: x.instances.length } : {}), color: x.color, print_down: x.down, ...(x.bodies > 1 ? { separate_pieces: x.bodies } : {}) });

export async function describe(p) {
  const m = printer(p.printer?.id);
  const presets = m ? await presetsFor(m, p.printer.nozzle || 0.4).catch(() => null) : null;
  return {
    id: p.id, name: p.name, named: p.named, status: p.status, request: p.brief, colour: p.color, material: p.material, labels: p.labels.map((id) => settings().labels.find((l) => l.id === id)?.name).filter(Boolean),
    photos: p.photos.length,
    printer: m ? { name: `${m.brand} ${m.name}`, bed_mm: m.bed, height_mm: m.height, nozzle: p.printer.nozzle || 0.4, enclosed: !!m.closed, presets: presets?.processes.map((n) => n.replace(/\s*@.*$/, '')), default_preset: presets?.process.replace(/\s*@.*$/, '') } : null,
    parts: p.parts.map(partInfo), hardware: p.hardware,
    print: p.print?.result ? { preset: p.print.result.preset, changes: p.print.result.changes.filter((c) => !c.base).map((c) => `${c.key}=${c.value}`), minutes: Math.round(p.print.result.seconds / 60), grams: p.print.result.grams, plates: p.print.result.plates.length } : null,
    assembly_steps: p.assembly?.steps.map((s) => s.title) || [],
  };
}

const picture = (data) => ({ type: 'image', data, mimeType: 'image/jpeg' });

export function answer(id, value) {
  const a = asks.get(id);
  if (!a) return false;
  a.done(value);
  return true;
}

export const pending = (project) => [...asks.values()].filter((a) => a.project === project).map(({ id, questions }) => ({ id, questions }));

export function dropAsks(project) {
  for (const a of asks.values()) if (a.project === project) a.done(null);
}

function ask(project, questions, wait) {
  let a = [...asks.values()].find((x) => x.project === project && JSON.stringify(x.questions.map((q) => q.question)) === JSON.stringify(questions.map((q) => q.question)));
  if (!a) {
    const id = uid('q', 6);
    a = { id, project, questions };
    a.promise = new Promise((r) => { a.done = (v) => { a.value = v; a.answered = true; asks.delete(id); bus.emit('ask', { project }); r(v); }; });
    asks.set(id, a);
    bus.emit('ask', { project });
  }
  return Promise.race([a.promise, new Promise((r) => setTimeout(() => r(undefined), wait))]);
}

export const TOOLS = [
  {
    name: 'get_guide', title: 'Guide', readOnly: true, free: true,
    description: 'Workflow, design rules and full reference of the modelling kit. Read it once before the first build.',
    schema: {}, run: () => ({ text: GUIDE }),
  },
  {
    name: 'list_projects', title: 'Projets', readOnly: true, free: true,
    description: 'Projects of the library: id, name, status, labels.',
    schema: {}, run: () => ({ json: store.list().slice(0, 80).map((p) => ({ id: p.id, name: p.name, status: p.status, parts: p.parts, request: p.brief })) }),
  },
  {
    name: 'new_project', title: 'Nouveau projet', free: true,
    description: 'Creates a project, opens it in the app and works on it from now on.',
    schema: { name: z.string().max(60), request: z.string().describe('What the user asked for, in their words'), color: COLOR.optional() },
    run: ({ name, request, color }, ctx) => {
      const p = store.create({ name, brief: request, color: color || settings().filament.color, material: settings().filament.type, printer: settings().printer });
      ctx.use(p.id);
      bus.emit('open', p.id);
      return { json: { id: p.id, name: p.name } };
    },
  },
  {
    name: 'open_project', title: 'Ouvrir', free: true,
    description: 'Works on an existing project and opens it in the app.',
    schema: { id: z.string() },
    run: async ({ id }, ctx) => { const p = store.get(id); ctx.use(id); bus.emit('open', id); return { json: await describe(p) }; },
  },
  {
    name: 'get_project', title: 'Projet', readOnly: true,
    description: 'State of the current project: request, printer and its bed size, parts with sizes and positions, hardware, print result, assembly steps.',
    schema: {}, run: async (_, ctx) => ({ json: await describe(ctx.project()) }),
  },
  {
    name: 'get_photos', title: 'Photos', readOnly: true,
    description: 'Photos given by the user for the current project.',
    schema: {},
    run: (_, ctx) => {
      const p = ctx.project();
      return { text: p.photos.length ? `${p.photos.length} photo(s)` : 'No photo.', images: p.photos.slice(0, 8).map((x) => ({ type: 'image', data: fs.readFileSync(store.inside(p.id, x.file)).toString('base64'), mimeType: x.file.endsWith('.png') ? 'image/png' : 'image/jpeg' })) };
    },
  },
  {
    name: 'set_project_info', title: 'Fiche du projet',
    description: 'Names and describes the project. Labels are free tags to sort the library (existing ones are reused, new ones are created).',
    schema: { name: z.string().max(40).optional(), summary: z.string().max(200).optional().describe('One French sentence describing the object'), color: COLOR.optional().describe('Main filament colour'), material: z.string().max(20).optional().describe('PLA, PETG, TPU, ABS, ASA...'), labels: z.array(z.string().max(24)).max(4).optional() },
    run: ({ labels, name, ...rest }, ctx) => {
      const patch = { ...rest };
      if (name) { patch.name = name; patch.named = true; }
      if (labels) patch.labels = labels.map(labelId);
      store.update(ctx.id(), patch);
      return { json: { ok: true } };
    },
  },
  {
    name: 'build', title: 'Modélisation',
    description: 'Runs Python with the modelling kit in Fusion 360. Every operation is shown live to the user. Returns the output, warnings, the size and position of every part, and a picture. On error the operations before the failing line are kept.',
    schema: { title: z.string().max(60).describe('What this step does, in French, 2 to 5 words'), code: z.string().describe('Python code using the kit'), reset: z.boolean().optional().describe('Start again from an empty design'), picture: z.boolean().optional().describe('false to skip the picture') },
    run: async ({ title, code, reset, picture: shot }, ctx) => {
      const id = ctx.id();
      const r = await S.build(id, { code, title, reset });
      const out = { ok: r.ok, ...(r.error ? { error: r.error, at: r.at, trace: r.trace } : {}), ...(r.stdout ? { output: r.stdout } : {}), ...(r.warnings?.length ? { warnings: r.warnings } : {}), parts: r.parts?.map(partInfo), ...(r.hardware?.length ? { hardware: r.hardware.map((h) => ({ id: h.id, at: h.at })) } : {}), seconds: r.seconds };
      const images = [];
      if (shot !== false && r.parts?.some((x) => x.size)) images.push(picture(await S.look(id, { views: ['iso', 'iso_back'], width: 1100, focus: r.touched?.length < r.parts.length ? r.touched : null })));
      return { json: out, images, error: !r.ok };
    },
  },
  {
    name: 'look', title: 'Regard', readOnly: true,
    description: 'Renders the design. views: up to 6. section cuts everything at a plane to look inside (keep: which side stays). explode (0 to 1) moves the parts apart using the assembly steps, or from the centre. parts limits the picture to some parts.',
    schema: { views: z.array(z.enum(VIEWS)).min(1).max(6).optional(), parts: z.array(z.string()).optional(), section: z.object({ axis: z.enum(['x', 'y', 'z']), at: z.number(), keep: z.enum(['below', 'above']).optional() }).optional(), explode: z.number().min(0).max(1).optional(), xray: z.boolean().optional().describe('Transparent parts') },
    run: async (o, ctx) => {
      const p = ctx.project();
      const only = o.parts?.map((n) => p.parts.find((x) => x.name.toLowerCase() === n.toLowerCase() || x.id === n)?.id).filter(Boolean);
      return { text: (o.views || ['iso', 'front', 'right', 'top']).join(', '), images: [picture(await S.look(p.id, { ...o, parts: only, views: o.views || ['iso', 'front', 'right', 'top'] }))] };
    },
  },
  {
    name: 'check_design', title: 'Vérification', readOnly: true,
    description: 'Measures real problems: volumes that overlap between parts, overhangs and bed contact in the chosen print orientation, size against the printer bed, loose pieces, open meshes. Overlaps with a reference part mean the real object would not fit.',
    schema: {}, run: async (_, ctx) => ({ json: await S.check(ctx.id()) }),
  },
  {
    name: 'find_printer', title: 'Imprimante', readOnly: true, free: true,
    description: 'Finds a printer by name ("A1", "Ender 3", "MK4S").',
    schema: { query: z.string() }, run: ({ query }) => ({ json: searchPrinters(query, 8).map((p) => ({ id: p.id, name: `${p.brand} ${p.name}`, bed_mm: p.bed, height_mm: p.height, nozzles: p.nozzles })) }),
  },
  {
    name: 'set_printer', title: 'Imprimante',
    description: 'Chooses the printer of the current project (id from find_printer).',
    schema: { id: z.string(), nozzle: z.number().optional() },
    run: async ({ id, nozzle }, ctx) => {
      const m = printer(id);
      if (!m) throw new Error('Unknown printer id: use find_printer.');
      const own = await userChoice();
      const value = { id, nozzle: nozzle || (own?.id === id ? own.nozzle : 0.4), filaments: own?.id === id ? own.filaments : [] };
      store.update(ctx.id(), { printer: value });
      if (!settings().printer) saveSettings({ printer: value });
      const apps = await appsFor(m);
      return { json: { printer: `${m.brand} ${m.name}`, bed_mm: m.bed, height_mm: m.height, app: apps.pc.name } };
    },
  },
  {
    name: 'set_print', title: 'Réglages d\'impression',
    description: 'Sets how the object is printed and slices it. Replaces the previous settings. preset: a name from get_project (printer.presets). settings: only what must differ from the preset, for all parts. parts: exceptions for single parts (own settings, print_down, filament type, copies). Returns time, weight, plates and slicer warnings.',
    schema: {
      preset: z.string().optional(), filament: z.string().optional().describe('Material type: PLA, PETG, TPU...'), settings: z.array(SETTING).max(14).optional(),
      parts: z.array(z.object({ part: z.string(), down: DIRECTION.optional(), filament: z.string().optional(), copies: z.number().int().min(1).max(60).optional(), settings: z.array(SETTING).max(8).optional() })).optional(),
    },
    run: async (o, ctx) => {
      const id = ctx.id();
      if (o.filament) store.update(id, { material: o.filament.toUpperCase().split(/[\s-]/)[0] });
      const r = await S.setPrint(id, S.mergePrint(id, o));
      return { json: { minutes: Math.round(r.seconds / 60), grams: r.grams, preset: r.preset, sliced_with: r.slicer, supports_generated: r.supports, plates: r.plates.map((x) => ({ parts: x.items.map((i) => i.part), minutes: Math.round(x.seconds / 60), grams: x.grams, layers: x.layers })), changed_settings: r.changes.filter((c) => !c.base).map((c) => `${c.label}: ${c.value} (${c.from})`), ...(Object.values(r.parts || {}).some((x) => x.length) ? { part_settings: Object.fromEntries(Object.entries(r.parts).filter(([, x]) => x.length).map(([k, x]) => [k, x.map((c) => `${c.label}: ${c.value} (${c.from})`)])) } : {}), ...(r.warnings.length ? { warnings: r.warnings } : {}) } };
    },
  },
  {
    name: 'set_assembly', title: 'Notice de montage',
    description: 'Writes the assembly guide, animated in 3D by the app. Steps run in order. parts: the parts that move into place during the step, together as one block (a part already placed can move again with its sub-assembly). base: parts that must already be visible without moving. from: the side they come from, i.e. the direction they are pulled away to when undoing the step (for a cap pushed down on a box: "z"). turn: number of clockwise turns while going in, for screwed parts; without from, a part already placed is only turned where it is (tightening). Reference parts can be used too: they appear as ghosts, for steps such as fitting the object on a desk. hardware: ids inserted after the parts of the step. The first step introduces the starting part. Every printed part must appear.',
    schema: {
      intro: z.string().max(240).optional(), tools: z.array(z.string().max(40)).max(8).optional().describe('Tools needed, in French'),
      steps: z.array(z.object({ title: z.string().max(60), text: z.string().max(400), tip: z.string().max(200).optional(), parts: z.array(z.string()).optional(), base: z.array(z.string()).optional(), from: DIRECTION.optional(), turn: z.number().min(0).max(30).optional(), hardware: z.array(z.string()).optional(), minutes: z.number().optional() })).min(1).max(30),
    },
    run: (o, ctx) => ({ json: { ok: true, ...S.setAssembly(ctx.id(), o) } }),
  },
  {
    name: 'ask_user', title: 'Question',
    description: 'Asks the user 1 to 3 questions in the app and waits for the answers. kind choice: give 2 to 5 likely options (the user can also type something else). kind number: a measurement, with its unit and a suggested value.',
    schema: { questions: z.array(z.object({ question: z.string().max(160), kind: z.enum(['choice', 'number', 'text']), options: z.array(z.string().max(60)).max(5).optional(), unit: z.string().max(8).optional(), suggested: z.union([z.string(), z.number()]).optional() })).min(1).max(3) },
    run: async ({ questions }, ctx) => {
      const v = await ask(ctx.id(), questions, ctx.internal ? 3.6e6 : 50000);
      if (v === undefined) return { text: 'The question is still displayed in Strate and the user has not answered yet. Call ask_user again with exactly the same questions to keep waiting.' };
      if (v === null) return { text: 'The user skipped the question: decide yourself and say what you assumed.' };
      return { json: { answers: questions.map((q, i) => ({ question: q.question, answer: v[i] ?? null, unit: q.unit })) } };
    },
  },
  {
    name: 'finish', title: 'Terminé',
    description: 'Call it when the object is modelled, checked, sliced and has its assembly guide: saves the design and shows the result.',
    schema: {},
    run: async (_, ctx) => {
      const p = ctx.project();
      const missing = [!p.parts.length && 'no part built', !p.print?.result && 'set_print not done', !p.assembly && 'set_assembly not done'].filter(Boolean);
      if (missing.length) throw new Error(`Not finished: ${missing.join(', ')}.`);
      await S.finish(p.id);
      bus.emit('finished', p.id);
      return { json: { ok: true } };
    },
  },
];

export function labelId(name) {
  const clean = name.trim();
  const list = settings().labels;
  const found = list.find((l) => l.name.toLowerCase() === clean.toLowerCase());
  if (found) return found.id;
  const l = { id: uid('l', 5), name: clean };
  saveSettings({ labels: [...list, l] });
  return l.id;
}

export const tool = (name) => TOOLS.find((t) => t.name === name);
