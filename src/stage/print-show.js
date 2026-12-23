import * as THREE from 'three';
import { Beads } from './beads.js';
import { clamp, damp, inOut, inOutSine, lerp, outCubic, smooth, span } from './ease.js';
import { makeMachine } from './machine.js';
import { shelf } from './pieces.js';

const FRONT = -Math.PI / 2;
const T = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const breathe = () => new Promise((r) => setTimeout(r, 0));

function pace(beads, budget, lead = 4.4, tail = 1.9) {
  const n = beads.layers;
  const base = clamp(budget / n, 0.012, 0.42);
  const w = new Float32Array(n + 1);
  for (let i = 0; i < n; i++) {
    let d = base + lead * Math.exp(-i * 1.05);
    if (n > 8) d += tail * Math.exp(-(n - 1 - i) * 1.25);
    w[i + 1] = w[i] + d;
  }
  return w;
}

export class PrintShow {
  constructor(engine, { info, result, pieces, base, onState = () => {}, onEnd = () => {}, sound = () => {} }) {
    this.engine = engine;
    this.info = info;
    this.result = result;
    this.pieces = pieces;
    this.base = base;
    this.onState = onState;
    this.onEnd = onEnd;
    this.sound = sound;
    this.machine = makeMachine(info);
    this.group = new THREE.Group();
    this.group.add(this.machine.root);
    this.time = 0;
    this.speed = 1;
    this.playing = false;
    this.cinema = true;
    this.cam = null;
    this.current = -1;
    this.nozzle = V(info.bed[0] / 2, info.bed[1] / 2, 40);
    this.spoolTurn = 0;
    this.lastClock = null;
    this.stateAt = 0;
    this.ended = false;
  }

  async load() {
    const { W, D } = this.machine;
    const used = new Map();
    const files = await Promise.all(this.result.plates.map((p) => fetch(`${this.base}print/plate-${p.index}.path?t=${this.result.at}`).then((r) => { if (!r.ok) throw new Error('Trajets absents'); return r.arrayBuffer(); })));
    const share = clamp(30 / this.result.plates.length, 6, 24);
    const strands = [];
    for (const [i, p] of this.result.plates.entries()) {
      const beads = new Beads(files[i], p.color);
      strands.push(beads);
      for (const t of beads.textures()) { await breathe(); this.engine.renderer.initTexture(t); }
      await breathe();
    }
    this.plates = this.result.plates.map((p, i) => {
      const beads = strands[i];
      beads.group.position.set(-W / 2, -D / 2, 0);
      beads.group.visible = false;
      this.machine.bed.add(beads.group);
      const items = p.items.map((it) => {
        const k = used.get(it.part) || 0;
        used.set(it.part, k + 1);
        const piece = this.pieces.find((q) => q.id === it.part && q.index === k);
        const local = T(it.x - W / 2, it.y - D / 2, 0).multiply(new THREE.Matrix4().makeRotationZ(it.angle)).multiply(piece.lay);
        return { piece, local, box: piece.box(local) };
      });
      const box = new THREE.Box3();
      items.forEach((it) => box.union(it.box));
      const w = i ? pace(beads, share * 0.7, 1.6, 0.9) : pace(beads, share);
      return { ...p, beads, items, box, w, pre: i ? 1.7 : 2.6, run: w[w.length - 1], post: 2.3, seconds: p.seconds || beads.duration };
    });
    let at = 0;
    for (const p of this.plates) { p.at = at; at += p.pre + p.run + p.post; }
    this.total = at;
    const m = this.machine.box;
    const table = shelf(this.plates.flatMap((p) => p.items).map((it) => ({ size: it.piece.size, it })), m, { front: this.machine.kin === 'corexy' });
    for (const s of table) {
      const it = s.it.it;
      it.rest = T(s.x, s.y, 0).multiply(it.piece.lay);
    }
    const all = m.clone();
    for (const p of this.plates) for (const it of p.items) all.union(it.piece.box(it.rest));
    this.wideBox = all;
    for (const p of this.pieces) { this.group.add(p.root); p.root.visible = false; }
    this.engine.scene.add(this.group);
    this.machine.spool.color(this.plates[0].color);
    this.seek(0, true);
  }

  clockOf(time) {
    let i = this.plates.findIndex((p) => time < p.at + p.pre + p.run + p.post);
    if (i < 0) i = this.plates.length - 1;
    const p = this.plates[i];
    const s = time - p.at;
    if (s < p.pre) return { i, p, phase: 'pre', k: s / p.pre, t: 0, layer: 0, s };
    if (s < p.pre + p.run) {
      const a = s - p.pre;
      let lo = 0, hi = p.w.length - 2;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (p.w[m] <= a) lo = m; else hi = m - 1; }
      const d = p.w[lo + 1] - p.w[lo];
      const f = (a - p.w[lo]) / d;
      const t0 = p.beads.layerStart[lo], t1 = p.beads.layerStart[lo + 1];
      return { i, p, phase: 'run', k: a / p.run, t: lerp(t0, t1, f), rate: (t1 - t0) / d, layer: lo, s };
    }
    return { i, p, phase: 'post', k: clamp((s - p.pre - p.run) / p.post), t: p.beads.duration, layer: p.beads.layers - 1, s };
  }

  play() { if (this.time >= this.total - 0.01) this.seek(0, true); this.playing = true; this.ended = false; this.emit(true); }
  pause() { this.playing = false; this.emit(true); }

  seek(time, jump = false) {
    this.time = clamp(time, 0, this.total);
    this.ended = false;
    if (jump) this.cam = null;
    this.moved = true;
    this.engine.touch();
  }

  nudge() { this.engine.touch(); }

  setCinema(on) { this.cinema = on; if (on) this.cam = { target: this.engine.rig.target.clone(), theta: this.engine.rig.theta, phi: this.engine.rig.phi, radius: this.engine.rig.radius }; this.emit(true); }

  update(dt) {
    if (!this.plates) return false;
    if (this.playing) {
      this.time = Math.min(this.total, this.time + dt * this.speed);
      if (this.time >= this.total) { this.playing = false; this.ended = true; this.emit(true); this.onEnd(); }
    }
    if (!this.playing && !this.moved && !this.easing) return false;
    const forced = this.moved && !this.playing;
    this.moved = false;
    const c = this.clockOf(this.time);
    this.pose(c, dt);
    if (this.cinema) this.shoot(c, dt);
    this.emit(forced);
    return true;
  }

  head(c) {
    const { p } = c;
    const { W, D, H } = this.machine;
    const b = p.beads;
    const out = V();
    if (c.phase === 'pre') {
      const first = b.at(0, V());
      const k = inOut(span(c.k, 0.18, 1));
      out.set(lerp(W * 0.5, first.x, k), lerp(D * 0.62, first.y, k), lerp(Math.min(H * 0.5, 74), first.z, inOut(span(c.k, 0.3, 1))));
      return out;
    }
    if (c.phase === 'post') {
      const last = b.at(b.duration, V());
      const k = inOut(span(c.k, 0, 0.42));
      return out.set(lerp(last.x, W * 0.88, k), lerp(last.y, D * 0.98, k), lerp(last.z, Math.min(H, last.z + Math.max(40, H * 0.2)), inOut(span(c.k, 0, 0.3))));
    }
    const win = Math.min(c.rate * 0.11, b.duration * 0.02);
    if (win < 0.04) return b.at(c.t, out);
    const q = V();
    const n = 14;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n - 0.5;
      const w = 1 - Math.abs(u) * 1.4;
      b.at(clamp(c.t + u * win, 0, b.duration), q);
      out.addScaledVector(q, w);
      sum += w;
    }
    return out.multiplyScalar(1 / sum);
  }

  pose(c, dt) {
    const { p, i } = c;
    if (i !== this.current) {
      this.plates.forEach((q, j) => {
        q.beads.group.visible = false;
        for (const it of q.items) {
          it.piece.root.visible = j <= i;
          if (j < i) { this.group.attach(it.piece.root); it.piece.proxy(false); it.piece.put(it.rest); }
        }
      });
      this.current = i;
      this.machine.spool.color(p.color);
    }
    const goal = this.head(c);
    const k = this.cam === null ? 1 : c.phase === 'run' && c.rate < 6 ? 1 : 1 - Math.exp(-26 * Math.max(dt, 0.004));
    this.nozzle.lerp(goal, k);
    if (c.phase !== 'run') this.nozzle.copy(goal);
    this.machine.pose(this.nozzle.x, this.nozzle.y, c.phase === 'run' ? goal.z : this.nozzle.z);
    this.machine.front?.(this.engine.rig.radius);
    this.machine.progress(c.phase === 'pre' ? 0 : c.phase === 'post' ? 1 : c.t / p.beads.duration);
    const done = c.phase === 'post' && c.k > 0.34;
    const near = this.engine.rig.radius < 330;
    p.beads.group.visible = c.phase !== 'pre' && !done;
    if (p.beads.group.visible) p.beads.show(c.phase === 'post' ? p.beads.duration + 1e6 : c.t, Math.max(0.6, (c.rate || 1) * 0.5), near);
    const z = c.phase === 'run' ? p.beads.path.layers[c.layer * 2] : 0;
    for (const [n, it] of p.items.entries()) {
      const r = it.piece.root;
      r.visible = c.phase !== 'pre';
      if (!done) {
        if (r.parent !== this.machine.bed) this.machine.bed.add(r);
        it.piece.put(it.local);
        it.piece.proxy(true, c.phase === 'post' ? 1e4 : z);
      } else {
        if (r.parent !== this.group) this.group.add(r);
        it.piece.proxy(false);
        const s = clamp((c.k - 0.38 - n * Math.min(0.03, 0.24 / p.items.length)) / 0.36);
        this.fly(it, s);
      }
    }
    const fed = p.beads.duration ? c.t / p.beads.duration : 0;
    this.spoolTurn = -(i * 9 + (c.phase === 'post' ? 1 : c.phase === 'pre' ? 0 : fed) * clamp(p.grams / 3, 4, 40));
    this.machine.spool.spin(this.spoolTurn);
    if (c.phase !== this.lastClock?.phase || i !== this.lastClock?.i) {
      if (this.playing) this.sound(c.phase === 'post' ? 'printed' : c.phase === 'run' ? 'start' : 'home');
      this.lastClock = c;
    }
  }

  fly(it, s) {
    const bed = this.machine.bed;
    bed.updateMatrix();
    const from = bed.matrix.clone().multiply(it.local);
    if (s <= 0) return it.piece.put(from);
    const a = V(), b = V(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), one = V();
    from.decompose(a, qa, one);
    it.rest.decompose(b, qb, one);
    const e = inOut(s);
    const p = a.clone().lerp(b, e);
    const box = it.piece.size;
    p.z += Math.sin(Math.PI * Math.min(1, e * 1.02)) * (60 + box[2] * 0.6 + a.distanceTo(b) * 0.16);
    it.piece.put(new THREE.Matrix4().compose(p, qa.slerp(qb, smooth(e)), V(1, 1, 1)));
    return null;
  }

  wide(theta = FRONT - 0.5, phi = 0.27, box = this.machine.box) {
    const r = this.engine.rig;
    const f = r.fit(box, theta, phi, 0.9);
    return { ...f, theta, phi };
  }

  shoot(c, dt) {
    const { p } = c;
    const m = this.machine;
    const closed = m.kin === 'corexy';
    const swing = closed ? 0.42 : 0.95;
    const bed = m.bed.position;
    const size = p.box.getSize(V()), mid = p.box.getCenter(V());
    const z = c.phase === 'pre' ? 0 : p.beads.path.layers[c.layer * 2];
    const tall = Math.min(size.z, z);
    const noz = V().copy(m.head.position);
    const first = p.w[1];
    const s = c.s - p.pre;
    const macro = { target: noz.clone().add(V(0, 0, 3)), theta: FRONT - 0.62 + clamp(s / Math.max(2, first)) * 0.5, phi: 0.2, radius: clamp(Math.max(size.x, size.y) * 0.75 + 52, 95, 190) };
    const zoneBox = new THREE.Box3(V(p.box.min.x - 12, p.box.min.y - 12, 0), V(p.box.max.x + 12, p.box.max.y + 12, Math.max(24, tall + 30)));
    zoneBox.translate(V(bed.x, closed ? bed.y : 0, bed.z));
    const spin = span(s, 0, p.run);
    const th = FRONT - swing * 0.72 + inOutSine(spin) * swing * 1.5;
    const ph = 0.24 + 0.22 * smooth(spin);
    const far = this.engine.rig.fit(zoneBox, th, ph, 1.42);
    far.radius = Math.max(far.radius, 250);
    const body = { ...far, theta: th, phi: ph };
    const wide = this.wide(FRONT - 0.5, 0.25);
    const wide2 = this.wide(FRONT + (closed ? 0.36 : 0.5), 0.3, this.wideBox);
    const mix = (a, b, k) => ({ target: a.target.clone().lerp(b.target, k), theta: lerp(a.theta, b.theta, k), phi: lerp(a.phi, b.phi, k), radius: Math.exp(lerp(Math.log(a.radius), Math.log(b.radius), k)) });
    let shot;
    if (c.phase === 'pre') shot = mix(c.i ? this.wide(FRONT + 0.2, 0.27) : wide, macro, inOut(span(c.k, 0.3, 1)));
    else if (c.phase === 'run') shot = mix(macro, body, inOut(span(s, first * 0.62, first * 0.62 + 3.4)));
    else shot = mix(body, wide2, inOut(span(c.k, 0.02, 0.75)));
    if (!this.cam) this.cam = shot;
    else {
      const k = c.phase === 'run' && s < first ? 5 : 3.6;
      this.cam.target.lerp(shot.target, 1 - Math.exp(-k * dt));
      this.cam.theta = damp(this.cam.theta, shot.theta, k, dt);
      this.cam.phi = damp(this.cam.phi, shot.phi, k, dt);
      this.cam.radius = damp(this.cam.radius, shot.radius, k, dt);
    }
    this.easing = this.cam.target.distanceTo(shot.target) + Math.abs(this.cam.radius - shot.radius) > 0.4;
    this.engine.rig.put(this.cam);
  }

  emit(force = false) {
    const now = performance.now();
    if (!force && now - this.stateAt < 90) return;
    this.stateAt = now;
    const c = this.clockOf(this.time);
    let before = 0;
    for (let j = 0; j < c.i; j++) before += this.plates[j].seconds;
    const own = c.phase === 'pre' ? 0 : c.phase === 'post' ? c.p.seconds : (c.t / c.p.beads.duration) * c.p.seconds;
    this.onState({
      time: this.time, total: this.total, playing: this.playing, speed: this.speed, cinema: this.cinema, ended: this.ended, phase: c.phase, plate: c.i, plates: this.plates.length, layer: c.phase === 'pre' ? 0 : c.layer + 1, layers: c.p.beads.layers,
      z: c.phase === 'pre' ? 0 : c.p.beads.path.layers[c.layer * 2], seconds: before + own, all: this.result.seconds, marks: this.plates.map((p) => p.at / this.total),
    });
  }

  aside(clock) {
    const from = this.machine.root.position.x;
    return clock.run(0.85, (t) => { this.machine.root.position.x = from + t * 1500; }, { ease: (t) => t * t * t });
  }

  dispose() {
    for (const p of this.plates || []) p.beads.dispose();
    this.machine.dispose();
    this.group.removeFromParent();
    this.plates = null;
  }
}

export { outCubic };
