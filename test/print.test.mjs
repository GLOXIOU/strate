import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { arrange } from '../electron/print/arrange.js';
import { parseGcode } from '../electron/print/gcode.js';
import { display, normalize, same } from '../electron/print/labels.js';
import { sliceLocally } from '../electron/print/own-slicer.js';
import { searchPrinters } from '../electron/print/slicers.js';
import { read3mf, write3mf } from '../electron/print/threemf.js';
import { french } from '../electron/print/words.js';
import { bounds, readStl, rotate, rotationDown, volume, writeStl } from '../shared/mesh.js';
import { KINDS, readPath } from '../shared/toolpath.js';

function box(w, d, h, x = 0, y = 0, z = 0) {
  const position = Float32Array.from([0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [x + (i & 1 ? w : 0), y + (i & 2 ? d : 0), z + (i & 4 ? h : 0)]));
  return { position, index: Uint32Array.from([0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5]) };
}

const CONF = { layer_height: '0.2', initial_layer_print_height: '0.2', wall_loops: '2', top_shell_layers: '4', bottom_shell_layers: '3', sparse_infill_density: '15%', sparse_infill_pattern: 'grid', brim_type: 'no_brim' };

test('la découpe de secours couvre la pièce, dans l\'ordre et sans déborder', async () => {
  const r = await sliceLocally([{ key: 'a', x: 100, y: 100, angle: Math.PI / 2, mesh: box(20, 30, 10, -10, -15) }], CONF, { bed: [256, 256] });
  const p = readPath(r.data);
  assert.equal(r.layers, 50);
  assert.equal(p.layers.length, 100);
  assert.ok(Math.abs(p.layers[98] - 10) < 1e-3);
  const names = (l) => new Set([...p.kind].filter((_, i) => p.layer[i] === l).map((k) => KINDS[k]));
  assert.ok(names(0).has('bottom') && !names(0).has('infill'));
  assert.ok(names(25).has('infill') && names(25).has('outer') && names(25).has('inner'));
  assert.ok(names(49).has('top') && !names(49).has('infill'));
  for (let i = 0; i < p.count; i++) {
    assert.ok(p.end[i] > p.start[i] && (!i || p.start[i] >= p.end[i - 1] - 1e-3));
    for (const k of [0, 2]) assert.ok(Math.abs(p.seg[i * 4 + k] - 100) < 15 && Math.abs(p.seg[i * 4 + k + 1] - 100) < 10);
  }
  assert.ok(r.grams > 2.2 && r.grams < 5, `${r.grams} g`);
});

test('la découpe de secours suit les réglages', async () => {
  const go = (c) => sliceLocally([{ key: 'a', x: 50, y: 50, angle: 0, mesh: box(30, 30, 6, -15, -15) }], { ...CONF, ...c }, { bed: [200, 200] });
  const [base, full, empty, waves] = await Promise.all([go({}), go({ sparse_infill_density: '100%' }), go({ sparse_infill_density: '0%' }), go({ sparse_infill_pattern: 'gyroid' })]);
  assert.ok(empty.grams < base.grams && base.grams < full.grams);
  assert.ok(Math.abs(full.grams - 30 * 30 * 6 * 1.24e-3) < 0.35, `${full.grams} g`);
  assert.ok(Math.abs(waves.grams - base.grams) < 0.5);
  const thick = await go({ layer_height: '0.3' });
  assert.equal(thick.layers, 20);
});

test('lit les trajets d\'un G-code', () => {
  const g = ['M83', 'G1 X10 Y10 Z0.2 F6000', ';LAYER_CHANGE', ';Z:0.2', ';HEIGHT:0.2', ';TYPE:External perimeter', ';WIDTH:0.45', 'G1 X20 Y10 E1', 'G1 X20 Y20 E1', 'G1 X5 Y5', ';TYPE:Solid infill', 'G1 X15 Y5 E1', 'M84'].join('\n');
  const p = parseGcode(g, { seconds: 60 });
  assert.equal(p.kind.length, 3);
  assert.deepEqual([...p.kind].map((k) => KINDS[k]), ['outer', 'outer', 'solid']);
  assert.ok(Math.abs(p.duration - 60) < 1e-3);
});

test('place les pièces sans les superposer', () => {
  const square = (s) => [[-s / 2, -s / 2], [s / 2, -s / 2], [s / 2, s / 2], [-s / 2, s / 2]];
  const items = Array.from({ length: 9 }, (_, i) => ({ key: `p${i}`, group: 1, hull: square(60) }));
  const { plates, tooBig } = arrange([...items, { key: 'géant', group: 1, hull: square(300) }], [256, 256]);
  assert.deepEqual(tooBig, ['géant']);
  assert.equal(plates.reduce((a, p) => a + p.items.length, 0), 9);
  for (const p of plates) {
    p.items.forEach((a, i) => {
      assert.ok(a.x - a.w / 2 >= 0 && a.x + a.w / 2 <= 256 && a.y - a.d / 2 >= 0 && a.y + a.d / 2 <= 256);
      for (const b of p.items.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.d + b.d) / 2);
    });
  }
});

test('écrit un 3MF relisible', () => {
  const { data } = write3mf({ title: 'Boîte & couvercle', bed: [256, 256], parts: [{ key: 'a', name: 'Boîte "1"', mesh: box(10, 10, 10), extruder: 1, settings: { wall_loops: '4' } }], plates: [{ items: [{ key: 'a', x: 128, y: 128, angle: 0 }] }] });
  const z = read3mf(data);
  assert.ok(z.text('3D/3dmodel.model').includes('Boîte &amp; couvercle'));
  assert.match(z.text('Metadata/model_settings.config'), /key="wall_loops" value="4"/);
  assert.equal((z.text('3D/Objects/object_1.model').match(/<triangle /g) || []).length, 12);
});

test('comprend les réglages écrits à la main', () => {
  assert.equal(normalize('layer_height', '0,16 mm'.replace(' mm', '')), '0.16');
  assert.equal(normalize('sparse_infill_density', '20%'), '20%');
  assert.equal(normalize('enable_support', true), '1');
  assert.equal(display('sparse_infill_density', '15%'), '15 %');
  assert.ok(same('layer_height', ['0.20'], '0.2'));
  assert.throws(() => normalize('layer_height', 5), (e) => e.fr === 'Hauteur de couche : entre 0,04 et 0,6');
});

test('trouve l\'imprimante tapée à moitié', () => {
  const first = (q) => searchPrinters(q)[0]?.name;
  assert.equal(first('A1'), 'A1');
  assert.equal(first('bambu a1 mini'), 'A1 mini');
  assert.equal(first('ender 3 v3'), 'Ender-3 V3');
  assert.match(first('mk4s'), /MK4S/);
  assert.deepEqual(searchPrinters('zzzz'), []);
});

test('traduit les messages du slicer avec son propre dictionnaire', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strate-é-'));
  const book = [['An object is over the limit.', 'Un objet dépasse la limite.'], ['It seems object %1% has %2% problems.', 'L\'objet %1% semble avoir %2% problèmes.']];
  const text = book.flatMap(([a, b]) => [Buffer.from(a), Buffer.from(b)]);
  const head = Buffer.alloc(28 + book.length * 16);
  [0x950412de, 0, book.length, 28, 28 + book.length * 8, 0, 0].forEach((v, i) => head.writeUInt32LE(v, i * 4));
  let at = head.length;
  text.forEach((t, i) => { const o = 28 + (i % 2) * book.length * 8 + (i >> 1) * 8; head.writeUInt32LE(t.length, o); head.writeUInt32LE(at, o + 4); at += t.length + 1; });
  fs.mkdirSync(path.join(dir, 'resources', 'i18n', 'fr'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'resources', 'i18n', 'fr', 'x.mo'), Buffer.concat([head, ...text.flatMap((t) => [t, Buffer.from([0])])]));
  const exe = path.join(dir, 'slicer.exe');
  assert.equal(french('An object is over the limit.', exe), 'Un objet dépasse la limite.');
  assert.equal(french('It seems object crochet.stl has 3 problems.', exe), 'L\'objet crochet.stl semble avoir 3 problèmes.');
  assert.equal(french('cle_inconnue', exe), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('garde le volume en STL et pose la bonne face au plateau', () => {
  const m = readStl(writeStl(box(10, 20, 30)));
  assert.ok(Math.abs(volume(m) - 6000) < 0.1);
  for (const down of [[0, 0, -1], [0, 0, 1], [1, 0, 0], [0, -1, 0]]) {
    const s = bounds(rotate(m.position, rotationDown(down))).size.map(Math.round);
    assert.equal(s[2], down[2] ? 30 : down[0] ? 10 : 20);
  }
});
