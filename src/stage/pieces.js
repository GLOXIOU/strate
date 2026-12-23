import * as THREE from 'three';
import { rotationDown } from '../../shared/mesh.js';
import { edgeLine, depthTwin, ghost, ghostLine, plastic } from './matter.js';
import { loadMesh, matrix } from './parts.js';

const M = () => new THREE.Matrix4();

function layDown(part, placement, mesh) {
  const r = placement?.rotation || rotationDown(part.down || [0, 0, -1]);
  const rot = M().set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1);
  if (placement) return { lay: M().makeTranslation(...placement.shift).multiply(rot), up: [r[6], r[7], r[8]], shift: placement.shift, size: placement.size };
  const b = mesh.box.clone().applyMatrix4(rot);
  const shift = [-(b.min.x + b.max.x) / 2, -(b.min.y + b.max.y) / 2, -b.min.z];
  const s = b.getSize(new THREE.Vector3());
  return { lay: M().makeTranslation(...shift).multiply(rot), up: [r[6], r[7], r[8]], shift, size: [s.x, s.y, s.z] };
}

class Piece {
  constructor(part, index, color, mesh, placement, layer) {
    this.part = part;
    this.id = part.id;
    this.index = index;
    this.key = `${part.id}#${index}`;
    this.home = matrix(part.instances?.[index]);
    this.spare = index >= Math.max(1, part.instances?.length || 1);
    const l = layDown(part, placement, mesh);
    this.lay = l.lay;
    this.up = l.up;
    this.lift = l.shift[2];
    this.size = l.size;
    this.color = part.color || color;
    this.material = plastic(this.color);
    this.depth = depthTwin(this.material);
    this.mesh = mesh;
    this.root = new THREE.Group();
    this.root.matrixAutoUpdate = false;
    this.solid = new THREE.Mesh(mesh.geometry, this.material);
    this.solid.customDepthMaterial = this.depth;
    this.solid.castShadow = this.solid.receiveShadow = true;
    this.solid.userData.part = part.id;
    this.wire = new THREE.LineSegments(mesh.edges, edgeLine());
    this.wire.renderOrder = 1;
    this.wire.visible = false;
    this.wire.raycast = () => {};
    this.root.add(this.solid, this.wire);
    const u = this.material.userData.u;
    u.uUp.value.set(...this.up).normalize();
    u.uLayer.value = layer;
    u.uBase.value = -this.lift;
    u.uGroove.value = 1;
  }

  put(m) { this.root.matrix.copy(m); this.root.matrixWorldNeedsUpdate = true; }

  proxy(on, z = 0) {
    this.material.colorWrite = this.material.depthWrite = !on;
    this.material.polygonOffsetUnits = on ? 40 : 1;
    this.solid.userData.noShadow = on;
    this.solid.renderOrder = on ? -1 : 0;
    const u = this.material.userData.u;
    if (on) {
      u.uPlane.value.set(...this.up, z - this.lift);
      u.uSide.value = 1;
    } else u.uSide.value = 0;
  }

  box(m = this.root.matrix) { return this.mesh.box.clone().applyMatrix4(m); }
  dispose() { this.material.dispose(); this.depth.dispose(); this.root.removeFromParent(); }
}

export class Ghost {
  constructor(part, index, mesh) {
    this.part = part;
    this.id = part.id;
    this.ref = true;
    this.mesh = mesh;
    this.home = matrix(part.instances?.[index]);
    this.material = ghost();
    this.root = new THREE.Group();
    this.root.matrixAutoUpdate = false;
    this.solid = new THREE.Mesh(mesh.geometry, this.material);
    this.solid.renderOrder = 4;
    this.solid.userData.part = part.id;
    this.solid.userData.noShadow = true;
    this.wire = new THREE.LineSegments(mesh.edges, ghostLine());
    this.wire.renderOrder = 5;
    this.wire.raycast = () => {};
    this.root.add(this.solid, this.wire);
    this.put(this.home);
    this.fade(0);
  }

  put(m) { this.root.matrix.copy(m); this.root.matrixWorldNeedsUpdate = true; }
  fade(k) { this.root.visible = k > 0.01; this.material.opacity = 0.2 * k; this.wire.visible = k > 0.6; }
  box(m = this.root.matrix) { return this.mesh.box.clone().applyMatrix4(m); }
  dispose() { this.material.dispose(); this.root.removeFromParent(); }
}

export async function makeGhosts(scene) {
  const all = await Promise.all(scene.parts.filter((p) => p.ref).map(async (p) => {
    const mesh = await loadMesh(p.url);
    return Array.from({ length: Math.max(1, p.instances?.length || 1) }, (_, i) => new Ghost(p, i, mesh));
  }));
  return all.flat();
}

export async function makePieces(scene, print, { layer = 0.2 } = {}) {
  const need = new Map();
  for (const p of scene.parts) if (!p.ref) need.set(p.id, Math.max(1, p.instances?.length || 1));
  const printed = new Map();
  for (const pl of print?.plates || []) for (const it of pl.items) printed.set(it.part, (printed.get(it.part) || 0) + 1);
  const color = new Map();
  for (const pl of print?.plates || []) for (const it of pl.items) color.set(it.part, pl.color);
  const out = [];
  await Promise.all(scene.parts.filter((p) => !p.ref).map(async (p) => {
    const mesh = await loadMesh(p.url);
    const n = Math.max(need.get(p.id), printed.get(p.id) || 0);
    for (let i = 0; i < n; i++) out.push(new Piece(p, i, color.get(p.id) || scene.color, mesh, print?.placement?.[p.id], layer));
  }));
  const order = new Map(scene.parts.map((p, i) => [p.id, i]));
  return out.sort((a, b) => order.get(a.id) - order.get(b.id) || a.index - b.index);
}

export function shelf(items, box, { gap = 20, front = false } = {}) {
  const long = front ? 0 : 1, deep = 1 - long;
  const from = front ? box.min.x : box.min.y - 30, to = front ? -box.min.x : box.max.y - 10;
  const rows = [];
  for (const it of [...items].sort((a, b) => b.size[0] * b.size[1] - a.size[0] * a.size[1])) {
    let row = rows.find((r) => r.used + it.size[long] + gap <= to - from);
    if (!row) { row = { used: 0, deep: 0, list: [] }; rows.push(row); }
    row.list.push({ it, at: row.used + it.size[long] / 2 });
    row.used += it.size[long] + gap;
    row.deep = Math.max(row.deep, it.size[deep]);
  }
  const out = [];
  let edge = (front ? box.min.y : box.min.x) - gap * 2;
  for (const r of rows) {
    const pad = Math.max(0, (to - from - (r.used - gap)) / 2);
    for (const o of r.list) {
      const a = from + pad + o.at, b = edge - r.deep / 2;
      out.push({ it: o.it, x: front ? a : b, y: front ? b : a });
    }
    edge -= r.deep + gap;
  }
  return out;
}

export function spread(items, keep, { gap = 14, front = 0.22 } = {}) {
  const placed = keep.map((b) => ({ x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, w: b.max.x - b.min.x, d: b.max.y - b.min.y }));
  const c = placed[0] || { x: 0, y: 0, w: 0, d: 0 };
  const out = [];
  const hits = (r) => placed.some((o) => Math.abs(o.x - r.x) < (o.w + r.w) / 2 + gap && Math.abs(o.y - r.y) < (o.d + r.d) / 2 + gap);
  const angles = Array.from({ length: 48 }, (_, i) => Math.PI / 2 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 24)).filter((a) => Math.sin(a) > -front);
  for (const it of [...items].sort((a, b) => b.size[0] * b.size[1] - a.size[0] * a.size[1])) {
    let best = null;
    for (let ring = 0; ring < 240 && !best; ring++) {
      const r = ring * 9;
      for (const a of angles) {
        const spot = { x: c.x + Math.cos(a) * r * 1.25, y: c.y + Math.sin(a) * r, w: it.size[0], d: it.size[1] };
        if (hits(spot)) continue;
        best = spot;
        break;
      }
    }
    best ||= { x: c.x, y: c.y + 400, w: it.size[0], d: it.size[1] };
    placed.push(best);
    out.push({ it, x: best.x, y: best.y });
  }
  return out;
}
