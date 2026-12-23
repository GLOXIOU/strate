import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { blackSteel, brass, chrome, steel } from './matter.js';

const PITCH = { 2: 0.4, 2.5: 0.45, 3: 0.5, 4: 0.7, 5: 0.8, 6: 1, 8: 1.25 };
const HEX = { 2: 4, 2.5: 5, 3: 5.5, 4: 7, 5: 8, 6: 10, 8: 13 };
const NUT_H = { 2: 1.6, 2.5: 2, 3: 2.4, 4: 3.2, 5: 4.7, 6: 5.2, 8: 6.8 };
const KEY = { 2: 1.5, 2.5: 2, 3: 2.5, 4: 3, 5: 4, 6: 5, 8: 6 };
const INSERT = { 2: [3.2, 3], 2.5: [3.6, 4], 3: [4.6, 5.7], 4: [5.6, 8.1], 5: [6.4, 9.5], 6: [8, 12.7], 8: [9.7, 12.7] };
const BEARING = { 608: [8, 22, 7], 623: [3, 10, 4], 624: [4, 13, 5], 625: [5, 16, 5], 626: [6, 19, 6], 688: [8, 16, 5], 6000: [10, 26, 8], 6001: [12, 28, 8] };

const near = (table, d) => table[d] ?? table[Object.keys(table).map(Number).sort((a, b) => Math.abs(a - d) - Math.abs(b - d))[0]];
const lathe = (pts, n = 40) => toCreasedNormals(new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), n).rotateX(Math.PI / 2), 0.5);

function hexShape(af, hole = 0) {
  const r = af / Math.sqrt(3);
  const s = new THREE.Shape(Array.from({ length: 6 }, (_, i) => new THREE.Vector2(r * Math.cos((i * Math.PI) / 3), r * Math.sin((i * Math.PI) / 3))));
  if (hole) { const h = new THREE.Path(); h.absarc(0, 0, hole / 2, 0, Math.PI * 2, true); s.holes.push(h); }
  return s;
}

const prism = (shape, h, z = 0, bevel = 0) => new THREE.ExtrudeGeometry(shape, { depth: h - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 28 }).translate(0, 0, z + bevel);
const creased = (g) => toCreasedNormals(g, 0.5);

function threaded(d, len, pitch, z0) {
  const seg = 24, per = 5, turns = len / pitch, rows = Math.min(420, Math.ceil(turns * per));
  const pos = [], idx = [];
  const deep = pitch * 0.55;
  for (let i = 0; i <= rows; i++) {
    const z = (i / rows) * len;
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      const ph = z / pitch - k / seg;
      const tri = Math.abs((((ph % 1) + 1) % 1) * 2 - 1);
      const tip = Math.min(1, (len - z) / (pitch * 1.2));
      const r = d / 2 - deep * tri - (1 - tip) * d * 0.12;
      pos.push(r * Math.cos(a), r * Math.sin(a), z0 - z);
    }
  }
  for (let i = 0; i < rows; i++) for (let k = 0; k < seg; k++) { const a = i * (seg + 1) + k, b = a + seg + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const n = pos.length / 3;
  pos.push(0, 0, z0 - len);
  for (let k = 0; k < seg; k++) idx.push(rows * (seg + 1) + k, n, rows * (seg + 1) + k + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const strip = (g) => { const o = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(o.attributes)) if (!['position', 'normal'].includes(k)) o.deleteAttribute(k); return o; };
const join = (...list) => mergeGeometries(list.map(strip));

function socket(k, depth, z) {
  const g = prism(hexShape(k), 0.05, z - depth);
  const wall = new THREE.CylinderGeometry(k / Math.sqrt(3), k / Math.sqrt(3), depth, 6, 1, true).rotateX(Math.PI / 2).rotateZ(Math.PI / 6).translate(0, 0, z - depth / 2);
  wall.index.array.reverse();
  wall.computeVertexNormals();
  return join(g, wall);
}

function screw(size, head) {
  const m = String(size).toUpperCase().match(/M?([\d.]+)\s*X\s*([\d.]+)/) || [0, 3, 12];
  const d = Number(m[1]), len = Number(m[2]);
  const pitch = near(PITCH, d), key = near(KEY, d);
  const parts = [];
  let top = 0;
  if (head === 'csk') {
    const R = d * 0.96, h = d * 0.62;
    parts.push(lathe([[d / 2, -h - 0.1], [d / 2, -h], [R, -d * 0.06], [R, 0], [key / 1.73, 0]]));
    parts.push(socket(key, d * 0.42, 0));
    parts.push(threaded(d, Math.max(1, len - h), pitch, -h));
    top = 0;
  } else if (head === 'hex') {
    const af = near(HEX, d), h = d * 0.7;
    parts.push(prism(hexShape(af), h, 0, 0.18));
    parts.push(threaded(d, len, pitch, 0));
    top = h;
  } else if (head === 'button') {
    const R = d * 0.95, h = d * 0.55;
    const arc = Array.from({ length: 9 }, (_, i) => { const a = (i / 8) * Math.PI * 0.42; return [R * Math.cos(a) , h * Math.sin(a) / Math.sin(Math.PI * 0.42)]; });
    parts.push(lathe([[d / 2, 0], ...arc, [key / 1.73, h]]));
    parts.push(socket(key, d * 0.34, h));
    parts.push(threaded(d, len, pitch, 0));
    top = h;
  } else {
    const R = d * 0.83, h = d;
    parts.push(lathe([[d / 2, 0], [R - 0.1, 0], [R, 0.1], [R, h - d * 0.1], [R - d * 0.1, h], [key / 1.73, h]], 48));
    parts.push(socket(key, d * 0.55, h));
    parts.push(threaded(d, len, pitch, 0));
    top = h;
  }
  return { geometry: join(...parts), material: head === 'csk' || head === 'button' ? steel() : blackSteel(), length: len, turns: Math.min(9, len / pitch / 2), top, pitch, kind: 'screw' };
}

function round(kind, size) {
  const s = String(size).toUpperCase().replace(/^M/, '');
  const [a, b] = s.split('X').map(Number);
  if (kind === 'nut') { const h = near(NUT_H, a); return { geometry: join(creased(prism(hexShape(near(HEX, a), a * 0.9), h, 0, 0.15))), material: steel(), length: h, turns: 3, kind }; }
  if (kind === 'washer') { const h = Math.max(0.5, a * 0.2); return { geometry: join(lathe([[a * 0.54, 0], [a * 1.1, 0], [a * 1.1, h], [a * 0.54, h], [a * 0.54, 0]])), material: steel(), length: h, turns: 0, kind }; }
  if (kind === 'insert') {
    const [D, h] = near(INSERT, a);
    const teeth = [];
    for (const [z0, z1] of [[0.12, 0.44], [0.56, 0.88]]) teeth.push(new THREE.CylinderGeometry(D / 2, D / 2, h * (z1 - z0), 30, 1, false).rotateX(Math.PI / 2).translate(0, 0, h * (z0 + z1) / 2).toNonIndexed());
    teeth.forEach((g) => g.computeVertexNormals());
    return { geometry: join(lathe([[a / 2, 0], [D * 0.42, 0], [D * 0.42, h], [a / 2, h], [a / 2, 0]]), ...teeth), material: brass(), length: h, turns: 0, kind };
  }
  if (kind === 'magnet') { const c = Math.min(0.3, b * 0.15); return { geometry: join(lathe([[0, 0], [a / 2 - c, 0], [a / 2, c], [a / 2, b - c], [a / 2 - c, b], [0, b]], 56)), material: chrome(), length: b, turns: 0, kind }; }
  if (kind === 'bearing') {
    const [i, o, h] = BEARING[a] || (s.split('X').length === 3 ? s.split('X').map(Number) : BEARING[608]);
    const w = (o - i) / 2;
    const ring = (r0, r1) => lathe([[r0, 0], [r1, 0], [r1, h], [r0, h], [r0, 0]], 56);
    return { geometry: join(ring(i / 2, i / 2 + w * 0.3), ring(o / 2 - w * 0.3, o / 2), lathe([[i / 2 + w * 0.3, h * 0.08], [o / 2 - w * 0.3, h * 0.08], [o / 2 - w * 0.3, h * 0.92], [i / 2 + w * 0.3, h * 0.92]], 56)), material: chrome(), length: h, turns: 0, kind };
  }
  const c = Math.min(0.4, a * 0.1);
  return { geometry: join(lathe([[0, 0], [a / 2 - c, 0], [a / 2, c], [a / 2, b - c], [a / 2 - c, b], [0, b]], 40)), material: steel(), length: b, turns: 0, kind };
}

const cache = new Map();

export function hardware(item) {
  const key = `${item.kind}|${item.size}|${item.head || ''}`;
  if (!cache.has(key)) {
    const spec = item.kind === 'screw' ? screw(item.size, item.head) : round(item.kind, item.size);
    spec.geometry.computeBoundingBox();
    cache.set(key, spec);
  }
  const spec = cache.get(key);
  const mesh = new THREE.Mesh(spec.geometry, spec.material);
  mesh.castShadow = mesh.receiveShadow = true;
  const root = new THREE.Group();
  const axis = new THREE.Vector3(...(item.axis || [0, 0, -1])).normalize();
  const turn = new THREE.Group();
  turn.add(mesh);
  const facing = item.kind === 'screw' ? axis.clone().negate() : axis;
  turn.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), facing);
  root.add(turn);
  const at = new THREE.Vector3(...item.at);
  root.position.copy(at);
  const from = ['nut', 'washer'].includes(item.kind) ? axis.clone() : axis.clone().negate();
  return { id: item.id, item, root, mesh, at, axis, from, spec };
}

export function label(item) {
  const s = String(item.size).replace(/x/gi, ' × ');
  return { screw: `Vis ${s}`, nut: `Écrou ${s}`, washer: `Rondelle ${s}`, insert: `Insert ${s}`, magnet: `Aimant ${s}`, bearing: `Roulement ${s}`, rod: `Tige ${s}` }[item.kind] || s;
}
