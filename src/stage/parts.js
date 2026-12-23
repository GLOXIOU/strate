import * as THREE from 'three';
import { readStm } from '../../shared/stm.js';
import { depthTwin, edgeLine, ghost, ghostLine, plastic, recolor } from './matter.js';

const cache = new Map();

function lineGeometry({ lines, counts }) {
  let n = 0;
  for (const c of counts) n += Math.max(0, c - 1);
  const out = new Float32Array(n * 6);
  let from = 0, o = 0;
  for (const c of counts) {
    for (let i = 0; i < c - 1; i++, o += 6) out.set(lines.subarray((from + i) * 3, (from + i + 2) * 3), o);
    from += c;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  return g;
}

export async function loadMesh(url) {
  if (cache.has(url)) return cache.get(url);
  const p = (async () => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Maillage absent : ${url}`);
    const m = readStm(await r.arrayBuffer());
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
    g.setIndex(new THREE.BufferAttribute(m.index, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return { geometry: g, edges: lineGeometry(m), box: g.boundingBox };
  })();
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  if (cache.size > 240) {
    const [k, old] = cache.entries().next().value;
    cache.delete(k);
    old.then((m) => { m.geometry.dispose(); m.edges.dispose(); }).catch(() => {});
  }
  return p;
}

export const matrix = (list) => { const m = new THREE.Matrix4(); if (list) m.set(...list); return m; };

export class PartView {
  constructor(info, color) {
    this.info = info;
    this.id = info.id;
    this.color = info.color || color;
    this.ref = !!info.ref;
    this.mesh = null;
    this.material = this.ref ? ghost() : plastic(this.color);
    this.depth = this.ref ? null : depthTwin(this.material);
    this.items = [];
    this.group = new THREE.Group();
    this.setInstances(info.instances);
  }

  setInstances(list) {
    const all = list?.length ? list : [null];
    while (this.items.length > all.length) this.group.remove(this.items.pop().root);
    all.forEach((m, i) => {
      if (!this.items[i]) this.items[i] = this.make(i);
      this.items[i].home.copy(matrix(m));
      this.place(this.items[i], this.items[i].home);
    });
  }

  make(i) {
    const root = new THREE.Group();
    root.matrixAutoUpdate = false;
    const solid = new THREE.Mesh(this.mesh?.geometry || new THREE.BufferGeometry(), this.material);
    solid.castShadow = solid.receiveShadow = !this.ref;
    if (this.depth) solid.customDepthMaterial = this.depth;
    solid.userData.part = this.id;
    solid.userData.noShadow = this.ref;
    solid.renderOrder = this.ref ? 4 : 0;
    const wire = new THREE.LineSegments(this.mesh?.edges || new THREE.BufferGeometry(), this.ref ? ghostLine() : edgeLine());
    wire.renderOrder = this.ref ? 5 : 1;
    wire.raycast = () => {};
    root.add(solid, wire);
    this.group.add(root);
    return { root, solid, wire, index: i, home: new THREE.Matrix4() };
  }

  place(item, m) {
    item.root.matrix.copy(m);
    item.root.matrixWorldNeedsUpdate = true;
  }

  setMesh(mesh) {
    this.mesh = mesh;
    for (const it of this.items) {
      it.solid.geometry = mesh.geometry;
      it.wire.geometry = mesh.edges;
    }
  }

  setColor(color) {
    if (this.ref || !color || color === this.color) return;
    this.color = color;
    recolor(this.material, color);
  }

  setLayers(on, { up = [0, 0, 1], height = 0.2 } = {}) {
    const u = this.material.userData.u;
    u.uGroove.value = on;
    u.uLayer.value = height;
    u.uUp.value.set(...up).normalize();
    if (this.mesh) {
      const b = this.mesh.box, n = u.uUp.value;
      u.uBase.value = Math.min(...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (i & 1 ? b.max.x : b.min.x) * n.x + (i & 2 ? b.max.y : b.min.y) * n.y + (i & 4 ? b.max.z : b.min.z) * n.z));
    }
  }

  wires(on) { for (const it of this.items) it.wire.visible = on; }

  box(target = new THREE.Box3()) {
    target.makeEmpty();
    if (!this.mesh) return target;
    for (const it of this.items) target.union(this.mesh.box.clone().applyMatrix4(it.root.matrix));
    return target;
  }

  homeBox(target = new THREE.Box3()) {
    target.makeEmpty();
    if (!this.mesh) return target;
    for (const it of this.items) target.union(this.mesh.box.clone().applyMatrix4(it.home));
    return target;
  }

  dispose() {
    this.material.dispose();
    this.depth?.dispose();
  }
}
