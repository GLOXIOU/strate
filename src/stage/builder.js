import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { clamp, inOut, lerp, outCubic, outExpo } from './ease.js';
import { hardware } from './hardware.js';
import { depthTwin, plastic } from './matter.js';
import { loadMesh, matrix, PartView } from './parts.js';

const ink = new LineMaterial({ color: 0x121615, linewidth: 1.9, transparent: true, depthTest: false });
const V = (a) => new THREE.Vector3(...a);

export function strokes(list) {
  const pts = [];
  for (const l of list) for (let i = 0; i + 5 < l.length; i += 3) pts.push(l[i], l[i + 1], l[i + 2], l[i + 3], l[i + 4], l[i + 5]);
  if (!pts.length) return null;
  const g = new LineSegmentsGeometry();
  g.setPositions(pts);
  const m = ink.clone();
  const o = new LineSegments2(g, m);
  o.renderOrder = 20;
  o.userData.noShadow = true;
  o.frustumCulled = false;
  o.userData.total = pts.length / 6;
  g.instanceCount = 0;
  return o;
}

export class Builder {
  constructor(engine, { onOp = () => {}, onIdle = () => {}, sound = () => {} } = {}) {
    this.engine = engine;
    this.clock = engine.clock;
    this.group = new THREE.Group();
    engine.scene.add(this.group);
    this.parts = new Map();
    this.tools = new Map();
    this.queue = [];
    this.running = false;
    this.color = '#d9dcdb';
    this.onOp = onOp;
    this.onIdle = onIdle;
    this.sound = sound;
    this.stamp = 0;
    this.speed = 1;
    this.framed = null;
  }

  setColor(color) {
    this.color = color;
    for (const v of this.parts.values()) if (!v.info.color) v.setColor(color);
    this.engine.touch();
  }

  box(only = null) {
    const all = new THREE.Box3();
    for (const v of this.parts.values()) if ((!only || only.includes(v.id)) && v.group.visible) all.union(v.homeBox());
    for (const t of this.tools.values()) if (!only && t.root.visible) all.union(new THREE.Box3().setFromObject(t.root));
    return all;
  }

  frame({ duration = 1, view = null, force = false } = {}) {
    const box = this.box();
    if (box.isEmpty()) return;
    this.engine.setBounds(box, box.min.z);
    if (!force && this.engine.rig.idle < 7) return;
    const size = box.getSize(new THREE.Vector3()).length();
    if (!force && this.framed && Math.abs(size - this.framed.size) < size * 0.05 && box.getCenter(new THREE.Vector3()).distanceTo(this.framed.at) < size * 0.04) return;
    this.framed = { size, at: box.getCenter(new THREE.Vector3()) };
    this.engine.rig.frame(box, { view, margin: 1.22, duration, phi: view ? undefined : clamp(this.engine.rig.goal.phi, 0.24, 0.72) });
  }

  clear() {
    this.stamp++;
    this.queue.length = 0;
    this.running = false;
    this.clock.clear();
    for (const v of this.parts.values()) v.dispose();
    this.group.clear();
    this.parts.clear();
    this.tools.clear();
    this.framed = null;
    this.engine.touch();
  }

  push(e, base) {
    if (e.type === 'remove') {
      const seen = !this.queue.some((q) => q.e.type === 'part' && q.e.fresh && q.e.part.id === e.part);
      this.queue = this.queue.filter((q) => (q.e.part?.id || q.e.part) !== e.part);
      if (!seen) return;
    }
    this.queue.push({ e, base });
    if (!this.running) this.run();
  }

  async run() {
    this.running = true;
    const stamp = this.stamp;
    this.engine.rig.drift = 0.05;
    while (this.queue.length && stamp === this.stamp) {
      const { e, base } = this.queue.shift();
      const next = this.queue.filter((q) => q.e.type === 'op').slice(0, 3);
      for (const q of next) if (q.e.mesh) loadMesh(q.base + q.e.mesh).catch(() => {});
      const ops = this.queue.reduce((a, q) => a + (q.e.type === 'op' ? 1 : 0), 0);
      const time = clamp(0.95 - ops * 0.045, 0.17, 0.95) / this.speed;
      try { await this.play(e, base, time, stamp); } catch (err) { console.warn('étape', e.type, err.message); }
    }
    if (stamp !== this.stamp) return;
    this.running = false;
    this.engine.rig.drift = 0;
    this.onIdle();
  }

  view(info) {
    let v = this.parts.get(info.id);
    if (v && v.ref !== !!info.ref) { this.group.remove(v.group); v.dispose(); v = null; }
    if (!v) {
      v = new PartView(info, this.color);
      this.parts.set(info.id, v);
      this.group.add(v.group);
    } else {
      v.info = { ...v.info, ...info };
      v.setColor(info.color || this.color);
    }
    return v;
  }

  async play(e, base, time, stamp) {
    if (e.type === 'reset') {
      const old = [...this.parts.values()];
      if (old.length) await this.vanish(old.flatMap((v) => v.items.map((i) => i.root)), 0.3);
      if (stamp !== this.stamp) return;
      old.forEach((v) => v.dispose());
      this.group.clear();
      this.parts.clear();
      this.tools.clear();
      this.framed = null;
    } else if (e.type === 'part') {
      const old = this.parts.get(e.part.id);
      if (old && e.fresh) {
        this.group.remove(old.group);
        old.dispose();
        this.parts.delete(e.part.id);
      }
      this.view(e.part);
    } else if (e.type === 'op') await this.op(e, base, time, stamp);
    else if (e.type === 'copy') await this.copies(e, time);
    else if (e.type === 'remove') {
      const v = this.parts.get(e.part);
      if (!v) return;
      await this.vanish(v.items.map((i) => i.root), 0.25);
      this.group.remove(v.group);
      v.dispose();
      this.parts.delete(e.part);
      this.engine.touch();
    } else if (e.type === 'hardware') await this.fit(e.items);
  }

  vanish(roots, d) {
    const start = roots.map((r) => r.matrix.clone());
    const s = new THREE.Matrix4(), c = new THREE.Vector3(), b = new THREE.Box3();
    const mids = roots.map((r) => b.setFromObject(r).getCenter(new THREE.Vector3()).clone());
    return this.clock.run(d, (t) => {
      roots.forEach((r, i) => {
        c.copy(mids[i]);
        s.makeTranslation(c.x, c.y, c.z).scale(new THREE.Vector3().setScalar(Math.max(1e-3, 1 - t))).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
        r.matrixAutoUpdate = false;
        r.matrix.multiplyMatrices(s, start[i]);
        r.matrixWorldNeedsUpdate = true;
      });
    }, { ease: (t) => t * t });
  }

  axisOf(e, mesh, old) {
    if (e.dir && e.span && Math.abs(e.span[1] - e.span[0]) > 1e-3) {
      const n = V(e.dir).normalize();
      const all = old ? mesh.box.clone().union(old.box) : mesh.box;
      const ends = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => (i & 1 ? all.max.x : all.min.x) * n.x + (i & 2 ? all.max.y : all.min.y) * n.y + (i & 4 ? all.max.z : all.min.z) * n.z);
      const lo = Math.min(...ends), hi = Math.max(...ends);
      const [a, b] = e.span.map((v) => clamp(v, lo, hi)), o = Math.sign(e.span[1] - e.span[0]) * 0.06;
      if (Math.abs(b - a) > 1e-3) return { n, a: a - o, b: b + o };
    }
    const box = new THREE.Box3();
    for (const l of e.edges || []) for (let i = 0; i + 2 < l.length; i += 3) box.expandByPoint(new THREE.Vector3(l[i], l[i + 1], l[i + 2]));
    if (box.isEmpty()) box.copy(mesh.box);
    const s = box.getSize(new THREE.Vector3());
    const pad = 1 + Math.min(6, s.length() * 0.05);
    const k = e.kind === 'add' && !old ? 'z' : ['x', 'y', 'z'].sort((p, q) => s[q] - s[p])[0];
    const n = new THREE.Vector3(k === 'x' ? 1 : 0, k === 'y' ? 1 : 0, k === 'z' ? 1 : 0);
    return { n, a: box.min[k] - pad, b: box.max[k] + pad };
  }

  async op(e, base, time, stamp) {
    const v = this.parts.get(e.part) || this.view({ id: e.part, name: e.part });
    this.onOp({ part: v.info.name || e.part, id: v.id, label: e.label, kind: e.kind, color: v.color });
    const mesh = e.mesh ? await loadMesh(base + e.mesh) : null;
    if (stamp !== this.stamp) return;
    const guide = strokes(e.sketch?.length ? e.sketch : e.edges || []);
    if (guide) this.group.add(guide);
    const drawIn = (t) => { if (guide) guide.geometry.instanceCount = Math.ceil(guide.userData.total * t); };
    if (!mesh) {
      await this.clock.run(time * 0.5, (t) => { drawIn(t); if (guide) guide.material.opacity = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4; });
      if (guide) { this.group.remove(guide); guide.geometry.dispose(); }
      return;
    }
    const old = v.mesh;
    const { n, a, b } = this.axisOf(e, mesh, old);
    if (v.ref) {
      v.setMesh(mesh);
      this.frame();
      await this.clock.run(time * 0.6, (t) => { v.material.opacity = 0.2 * t; drawIn(t); if (guide) guide.material.opacity = 1 - t; });
      if (guide) this.group.remove(guide);
      return;
    }
    const m = plastic(v.color);
    m.userData.u.uGroove.value = 0;
    const depth = depthTwin(m);
    const fresh = v.items.map((it) => {
      const o = new THREE.Mesh(mesh.geometry, m);
      o.customDepthMaterial = depth;
      o.castShadow = o.receiveShadow = true;
      it.root.add(o);
      return o;
    });
    const nu = m.userData.u, ou = v.material.userData.u;
    nu.uPlane.value.set(n.x, n.y, n.z, a);
    nu.uSide.value = b >= a ? 1 : -1;
    const swap = old && e.kind !== 'add';
    if (swap) {
      ou.uPlane.value.copy(nu.uPlane.value);
      ou.uSide.value = -nu.uSide.value;
    }
    for (const it of v.items) it.wire.visible = false;
    const next = this.box();
    next.union(mesh.box);
    this.engine.setBounds(next, next.min.z);
    this.frameTo(next, clamp(time * 1.5, 0.55, 1.1));
    this.sound('op', e.kind);
    const lead = guide ? 0.3 : 0;
    await this.clock.run(time, (t) => {
      drawIn(outCubic(clamp(t / 0.34)));
      const k = inOut(clamp((t - lead) / (1 - lead)));
      const d = lerp(a, b, k);
      nu.uPlane.value.w = d;
      if (swap) ou.uPlane.value.w = d;
      if (guide) {
        if (e.sketch?.length && e.dir) guide.position.copy(n).multiplyScalar(d - a);
        guide.material.opacity = 1 - outCubic(clamp((t - 0.72) / 0.28));
      }
    });
    if (stamp !== this.stamp) return;
    v.setMesh(mesh);
    ou.uSide.value = 0;
    fresh.forEach((o) => o.removeFromParent());
    m.dispose();
    depth.dispose();
    for (const it of v.items) it.wire.visible = true;
    if (guide) { this.group.remove(guide); guide.geometry.dispose(); guide.material.dispose(); }
    this.engine.touch();
  }

  frameTo(box, duration = 1.1) {
    if (this.engine.rig.idle < 7) return;
    const size = box.getSize(new THREE.Vector3()).length(), at = box.getCenter(new THREE.Vector3());
    if (this.framed && Math.abs(size - this.framed.size) < size * 0.05 && at.distanceTo(this.framed.at) < size * 0.04) return;
    this.framed = { size, at };
    this.engine.rig.frame(box, { margin: 1.22, duration, phi: clamp(this.engine.rig.goal.phi, 0.24, 0.72) });
  }

  async copies(e, time) {
    const v = this.parts.get(e.part);
    if (!v) return;
    const had = v.items.length;
    v.setInstances(e.instances);
    if (v.mesh) v.setMesh(v.mesh);
    const added = v.items.slice(had);
    if (!added.length || !v.mesh) return;
    const from = v.items[0].home;
    this.frame();
    const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(), s = new THREE.Vector3();
    from.decompose(p0, q0, s);
    const lift = v.mesh.box.getSize(new THREE.Vector3()).length() * 0.35;
    await this.clock.run(clamp(time * 0.9, 0.2, 0.7), (t) => {
      for (const it of added) {
        it.home.decompose(p1, q1, s);
        const p = p0.clone().lerp(p1, t);
        p.z += Math.sin(t * Math.PI) * lift;
        this.engine.touch();
        v.place(it, new THREE.Matrix4().compose(p, q0.clone().slerp(q1, t), new THREE.Vector3(1, 1, 1)));
      }
    }, { ease: inOut });
    this.sound('snap');
  }

  async fit(items) {
    const want = new Set(items.map((h) => `${h.id}|${h.at}|${h.axis}|${h.size}|${h.head || ''}`));
    for (const [k, t] of this.tools) if (!want.has(k)) { t.root.removeFromParent(); this.tools.delete(k); }
    const fresh = [];
    for (const h of items) {
      const k = `${h.id}|${h.at}|${h.axis}|${h.size}|${h.head || ''}`;
      if (this.tools.has(k)) continue;
      const t = hardware(h);
      this.tools.set(k, t);
      this.group.add(t.root);
      fresh.push(t);
    }
    this.engine.touch();
    if (!fresh.length) return;
    fresh.forEach((t) => this.pose(t, 1));
    const each = 0.42, gap = Math.min(0.05, 0.5 / fresh.length);
    await this.clock.run(each + gap * fresh.length, (_t) => {
      const now = _t * (each + gap * fresh.length);
      fresh.forEach((t, i) => this.pose(t, 1 - outExpo(clamp((now - i * gap) / each))));
    });
    this.sound('snap');
  }

  pose(t, k) {
    const far = t.spec.length * 1.6 + 14;
    t.root.position.copy(t.at).addScaledVector(t.from, far * k);
    t.root.scale.setScalar(k > 0.985 ? 1e-3 : Math.min(1, (1 - k) * 5));
    t.mesh.rotation.z = -k * t.spec.turns * 1.6;
  }

  async sync(scene, { frame = false } = {}) {
    const stamp = this.stamp;
    const list = await Promise.all(scene.parts.map((p) => loadMesh(p.url).then((mesh) => ({ p, mesh })).catch(() => null)));
    if (stamp !== this.stamp || this.running) return false;
    this.color = scene.color;
    const keep = new Set(scene.parts.map((p) => p.id));
    for (const [id, v] of this.parts) if (!keep.has(id)) { this.group.remove(v.group); v.dispose(); this.parts.delete(id); }
    for (const x of list) {
      if (!x) continue;
      const v = this.view(x.p);
      v.material.userData.u.uSide.value = 0;
      v.setInstances(x.p.instances);
      v.setMesh(x.mesh);
      v.wires(true);
    }
    const want = new Set();
    for (const h of scene.hardware || []) {
      const k = `${h.id}|${h.at}|${h.axis}|${h.size}|${h.head || ''}`;
      want.add(k);
      if (!this.tools.has(k)) { const t = hardware(h); this.tools.set(k, t); this.group.add(t.root); }
      this.pose(this.tools.get(k), 0);
    }
    for (const [k, t] of this.tools) if (!want.has(k)) { t.root.removeFromParent(); this.tools.delete(k); }
    const box = this.box();
    if (!box.isEmpty()) this.engine.setBounds(box, box.min.z, frame);
    if (frame) this.frame({ force: true, duration: 0 });
    this.engine.touch();
    return true;
  }

  home() {
    for (const v of this.parts.values()) for (const it of v.items) v.place(it, it.home);
    for (const t of this.tools.values()) this.pose(t, 0);
    this.engine.touch();
  }

  dispose() { this.clear(); this.group.removeFromParent(); }
}

export { matrix };
