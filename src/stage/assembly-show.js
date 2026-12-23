import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp, inOut, lerp, outCubic, smooth, span } from './ease.js';
import { hardware } from './hardware.js';
import { paint } from './matter.js';
import { spread } from './pieces.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const M = () => new THREE.Matrix4();
const ONE = V(1, 1, 1);

function reach(boxes, dir, side) {
  let v = side > 0 ? -Infinity : Infinity;
  for (const b of boxes) for (let i = 0; i < 8; i++) {
    const d = (i & 1 ? b.max.x : b.min.x) * dir.x + (i & 2 ? b.max.y : b.min.y) * dir.y + (i & 4 ? b.max.z : b.min.z) * dir.z;
    v = side > 0 ? Math.max(v, d) : Math.min(v, d);
  }
  return v;
}

const arc = (a, b, k, lift) => { const p = a.clone().lerp(b, k); p.z += Math.sin(Math.PI * k) * lift; return p; };

export class AssemblyShow {
  constructor(engine, { pieces, ghosts = [], items, assembly, onState = () => {}, sound = () => {} }) {
    this.engine = engine;
    this.pieces = pieces;
    this.onState = onState;
    this.sound = sound;
    this.group = new THREE.Group();
    this.main = pieces.filter((p) => !p.spare);
    this.ghosts = ghosts;
    this.whole = new THREE.Box3();
    this.main.forEach((p) => this.whole.union(p.box(p.home)));
    this.size = this.whole.getSize(V()).length();
    this.floor = this.whole.min.z;
    this.tools = (items || []).map((h) => hardware(h));
    this.steps = (assembly?.steps?.length ? assembly.steps : [{ id: 'tout', title: '', text: '', parts: [], base: [...new Set(pieces.map((p) => p.id))], hardware: (items || []).map((h) => h.id), from: null, turn: 0 }]).map((s) => ({ ...s }));
    this.index = 0;
    this.t = 0;
    this.playing = false;
    this.auto = false;
    this.k = 0;
    this.explode = 0;
    this.mode = 'steps';
    this.stateAt = 0;
    this.prepare();
    engine.scene.add(this.group);
  }

  prepare() {
    const steps = this.steps;
    const cast = [...this.main, ...this.ghosts];
    const of = (ids) => cast.filter((p) => ids.includes(p.id));
    this.track = new Map(cast.map((p) => [p, { piece: p, intro: Infinity, moves: [] }]));
    steps.forEach((s, i) => {
      s.block = of(s.parts || []);
      s.still = of(s.base || []);
      for (const p of s.block) { const t = this.track.get(p); t.intro = Math.min(t.intro, i); t.moves.push(i); }
      for (const p of s.still) this.track.get(p).intro = Math.min(this.track.get(p).intro, i);
      s.tools = this.tools.filter((t) => (s.hardware || []).includes(t.id));
      s.tools.forEach((t) => { t.step = i; t.owners = new Set([...s.block, ...s.still].map((p) => p.id)); });
    });
    for (const t of this.track.values()) if (t.intro === Infinity && !t.piece.ref) t.intro = 0;
    this.tools.forEach((t) => { t.step ??= steps.length - 1; t.owners ??= new Set(); });
    steps.forEach((s, i) => {
      const past = steps.slice(0, i).reverse().filter((q) => q.from && s.block.some((p) => q.block.includes(p)));
      const before = past.find((q) => q.turn) || past[0];
      s.tighten = !s.from && !!s.turn && !!before;
      s.dir = s.from ? V(...s.from).normalize() : s.tighten ? before.dir.clone() : V(0, 0, 1);
      const placed = [...this.track.values()].filter((t) => t.intro < i && !s.block.includes(t.piece) && !t.moves.some((m) => m > i)).map((t) => t.piece);
      s.still.forEach((p) => { if (!placed.includes(p)) placed.push(p); });
      const boxes = placed.map((p) => p.box(p.home)), own = s.block.map((p) => p.box(p.home));
      const gap = boxes.length && own.length ? reach(boxes, s.dir, 1) - reach(own, s.dir, -1) : 0;
      s.first = !placed.length;
      s.off = s.first || s.tighten || !own.length ? 0 : clamp(Math.max(gap, 0) + this.size * 0.12 + 8, 12, this.size * 1.25);
      s.center = new THREE.Box3();
      own.forEach((b) => s.center.union(b));
      s.pivot = s.center.isEmpty() ? V() : s.center.getCenter(V());
      s.zone = s.center.clone();
      s.tools.forEach((t) => { s.zone.expandByPoint(t.at); s.zone.expandByPoint(t.at.clone().addScaledVector(t.from, t.spec.length * 1.4 + 8)); });
      if (s.zone.isEmpty()) s.still.forEach((p) => s.zone.union(p.box(p.home)));
      if (!s.center.isEmpty() && s.off) s.zone.union(s.center.clone().translate(s.dir.clone().multiplyScalar(s.off * 0.62)));
      const long = (s.block.length || s.still.length ? 1.5 : 0.5) + (s.turn ? 1.1 : 0);
      const each = 0.95, gapT = Math.min(0.24, 1.4 / Math.max(1, s.tools.length));
      s.partsTime = long;
      s.toolEach = each;
      s.toolGap = gapT;
      s.time = long + (s.tools.length ? each + gapT * (s.tools.length - 1) : 0) + 0.15;
    });
    this.frames();
    const waits = this.main.map((p) => ({ size: p.size, p })).concat(this.pieces.filter((p) => p.spare).map((p) => ({ size: p.size, p })));
    for (const s of spread(waits, [this.whole], { gap: Math.max(10, this.size * 0.05) })) s.it.p.table = M().makeTranslation(s.x, s.y, this.floor).multiply(s.it.p.lay);
    this.tray();
    for (const t of this.tools) this.group.add(t.root);
    this.bounds = this.whole.clone();
    this.pieces.forEach((p) => this.bounds.union(p.box(p.table)));
  }

  tray() {
    if (!this.tools.length) return;
    const n = this.tools.length, cols = Math.ceil(Math.sqrt(n * 1.6));
    const cell = Math.max(...this.tools.map((t) => Math.max(8, Math.min(t.spec.length + 6, 60)))) + 3;
    const cw = cell, cd = Math.max(9, ...this.tools.map((t) => { const b = t.spec.geometry.boundingBox; return b.max.x - b.min.x; })) + 5;
    const rows = Math.ceil(n / cols);
    const w = cols * cw + 10, d = rows * cd + 10;
    const at = V(this.whole.max.x + 16 + w / 2, this.whole.min.y - 14 - d / 2, this.floor);
    const skin = paint('#c5cac9', 0.55);
    const g = new THREE.Group();
    const add = (sx, sy, sz, x, y, z) => { const m = new THREE.Mesh(new RoundedBoxGeometry(sx, sy, sz, 3, 0.9), skin); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; g.add(m); };
    add(w, d, 2, 0, 0, 1);
    for (const s of [-1, 1]) { add(2.4, d, 7, s * (w / 2 - 1.2), 0, 3.5); add(w, 2.4, 7, 0, s * (d / 2 - 1.2), 3.5); }
    g.position.copy(at);
    this.dish = g;
    this.group.add(g);
    this.tools.forEach((t, i) => {
      const c = i % cols, r = Math.floor(i / cols);
      const b = t.spec.geometry.boundingBox;
      const flat = t.item.kind === 'screw' || t.item.kind === 'rod';
      const rad = (b.max.x - b.min.x) / 2;
      const q = new THREE.Quaternion();
      if (flat) q.setFromUnitVectors(V(0, 0, 1), V(Math.cos(0.12 * ((i * 7) % 5 - 2)), Math.sin(0.12 * ((i * 7) % 5 - 2)), 0));
      const mid = flat ? (b.max.z + b.min.z) / 2 : 0;
      const p = V(at.x - w / 2 + 5 + cw * (c + 0.5), at.y - d / 2 + 5 + cd * (r + 0.5), this.floor + 2 + (flat ? rad * 0.98 : 0));
      if (flat) p.sub(V(0, 0, 1).applyQuaternion(q).multiplyScalar(mid));
      t.rest = { p, q };
      t.turned = t.root.children[0].quaternion.clone();
    });
  }

  undo(n, k, spin) {
    const s = this.steps[n];
    const m = M();
    if (s.turn && spin) {
      const c = s.pivot;
      m.makeTranslation(c.x, c.y, c.z).multiply(M().makeRotationAxis(s.dir, spin * Math.min(5, s.turn) * Math.PI * 2)).multiply(M().makeTranslation(-c.x, -c.y, -c.z));
    }
    m.premultiply(M().makeTranslation(s.dir.x * s.off * k, s.dir.y * s.off * k, s.dir.z * s.off * k));
    return s.frame ? m.premultiply(s.frame).multiply(s.frame.clone().invert()) : m;
  }

  travel(piece, i, t) {
    const m = M();
    const moves = this.track.get(piece).moves;
    for (let j = moves.length - 1; j >= 0 && moves[j] >= i; j--) {
      const n = moves[j];
      const e = n === i ? this.insertion(this.steps[n], t) : { k: 1, spin: 1 };
      m.premultiply(this.undo(n, e.k, e.spin));
    }
    return m;
  }

  frames() {
    for (let n = this.steps.length - 1; n >= 0; n--) {
      const s = this.steps[n];
      const later = new Set(s.block.flatMap((p) => this.track.get(p).moves.filter((m) => m > n)));
      if (!later.size) continue;
      const base = [...this.track.values()].find((t) => t.intro <= n && !s.block.includes(t.piece) && t.moves.some((m) => later.has(m)));
      if (base) s.frame = this.travel(base.piece, n + 1, 0);
    }
  }

  insertion(s, t) {
    const p = clamp((t * s.time) / s.partsTime);
    if (s.tighten) return { k: 0, spin: 1 - smooth(span(p, 0.14, 0.95)) };
    if (s.turn) {
      const near = Math.min(1, 14 / Math.max(14.01, s.off));
      if (p < 0.55) return { k: lerp(1, near, inOut(span(p, 0.34, 0.55))), spin: 1 };
      const q = smooth(span(p, 0.55, 1));
      return { k: near * (1 - q), spin: 1 - q };
    }
    return { k: 1 - inOut(span(p, 0.42, 1)), spin: 0 };
  }

  matrixOf(tr, i, t) {
    const { piece } = tr;
    const s = this.steps[i];
    if (i < tr.intro) return piece.table || piece.home;
    const m = this.travel(piece, i, t).multiply(piece.home);
    if (i !== tr.intro || piece.ref) return m;
    const rank = [...s.still, ...s.block].indexOf(piece);
    const p = (t * s.time) / s.partsTime;
    const k = inOut(clamp((p - Math.max(0, rank) * 0.04) / (s.first || !s.block.includes(piece) ? 0.72 : 0.44)));
    if (k >= 1) return m;
    const a = V(), b = V(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), one = V();
    piece.table.decompose(a, qa, one);
    m.decompose(b, qb, one);
    const mid = piece.mesh.box.getCenter(V());
    const ca = mid.clone().applyMatrix4(piece.table), cb = mid.clone().applyMatrix4(m);
    const q = qa.slerp(qb, smooth(k));
    const c = arc(ca, cb, k, Math.max(this.size * 0.22, ca.distanceTo(cb) * 0.24));
    return M().compose(c.sub(mid.applyQuaternion(q)), q, ONE);
  }

  toolAt(tool, i, t) {
    const s = this.steps[tool.step];
    if (i < tool.step) return { p: tool.rest.p, q: tool.rest.q, turn: 0 };
    const owner = [...this.track.values()].find((x) => tool.owners.has(x.piece.id) && x.moves.some((m) => m > tool.step && m >= i)) || null;
    const carry = owner ? this.travel(owner.piece, Math.max(i, tool.step + 1), i > tool.step ? t : 0) : null;
    let k = 1;
    if (i === tool.step) {
      const n = s.tools.indexOf(tool);
      k = clamp((t * s.time - s.partsTime - n * s.toolGap) / s.toolEach);
    }
    const far = tool.spec.length * 1.25 + 10;
    const goal = tool.at.clone();
    if (carry) goal.applyMatrix4(carry);
    if (k <= 0) return { p: tool.rest.p, q: tool.rest.q, turn: 0 };
    if (k >= 1) return { p: goal, q: tool.turned, turn: 0 };
    const pre = goal.clone().addScaledVector(tool.from, far);
    if (k < 0.46) {
      const e = inOut(k / 0.46);
      return { p: arc(tool.rest.p, pre, e, this.size * 0.2), q: tool.rest.q.clone().slerp(tool.turned, smooth(e)), turn: -tool.spec.turns * Math.PI * 2 };
    }
    const e = tool.spec.turns ? smooth(span(k, 0.46, 1)) : inOut(span(k, 0.46, 1));
    return { p: goal.addScaledVector(tool.from, far * (1 - e)), q: tool.turned, turn: -(1 - e) * tool.spec.turns * Math.PI * 2 };
  }

  apply() {
    if (this.mode === 'whole') return this.applyWhole();
    for (const tr of this.track.values()) {
      tr.piece.put(this.matrixOf(tr, this.index, this.t));
      if (tr.piece.ref) tr.piece.fade(this.index < tr.intro ? 0 : this.index > tr.intro ? 1 : clamp((this.t * this.steps[this.index].time) / 0.7));
    }
    for (const p of this.pieces) if (p.spare) p.put(p.table);
    for (const tool of this.tools) {
      const s = this.toolAt(tool, this.index, this.t);
      tool.root.position.copy(s.p);
      tool.root.children[0].quaternion.copy(s.q);
      tool.mesh.rotation.z = s.turn;
    }
    this.engine.touch();
    return null;
  }

  burst() {
    const out = new Map();
    for (const tr of this.track.values()) {
      if (tr.piece.ref) continue;
      const o = V();
      for (const m of tr.moves) if (!this.main.every((p) => this.steps[m].block.includes(p))) o.addScaledVector(this.steps[m].dir, this.steps[m].off * 0.72);
      out.set(tr.piece, o);
    }
    if (![...out.values()].some((o) => o.lengthSq() > 1) && this.main.length > 1) {
      const c = this.whole.getCenter(V());
      for (const p of this.main) out.set(p, p.box(p.home).getCenter(V()).sub(c).multiplyScalar(0.85));
    }
    return out;
  }

  applyWhole() {
    this.out ||= this.burst();
    const k = this.explode;
    for (const p of this.main) p.put(M().makeTranslation(...this.out.get(p).clone().multiplyScalar(k).toArray()).multiply(p.home));
    for (const t of this.tools) {
      const own = this.main.find((p) => t.owners.has(p.id) && this.steps[t.step].block.includes(p)) || this.main.find((p) => t.owners.has(p.id));
      const o = own ? this.out.get(own).clone() : V();
      t.root.position.copy(t.at).addScaledVector(o, k).addScaledVector(t.from, k * (t.spec.length * 1.4 + 12));
      t.root.children[0].quaternion.copy(t.turned || t.root.children[0].quaternion);
      t.mesh.rotation.z = -k * t.spec.turns * 3;
    }
    this.engine.touch();
    return null;
  }

  look(i, duration = 1.1) {
    const s = this.steps[i];
    const rig = this.engine.rig;
    const c = this.whole.getCenter(V());
    const zc = s.zone.getCenter(V());
    const away = zc.clone().sub(c);
    const lean = Math.min(1, away.length() / (this.size * 0.3 + 1e-6));
    away.normalize();
    let dir = s.block.length ? s.dir : s.tools[0]?.from || V(0, 0, 1);
    let best = null;
    for (let a = 0; a < 24; a++) {
      for (const phi of [-0.5, -0.2, 0.18, 0.38, 0.62]) {
        const theta = (a / 24) * Math.PI * 2;
        const v = V(Math.cos(phi) * Math.cos(theta), Math.cos(phi) * Math.sin(theta), Math.sin(phi));
        const d = v.dot(dir);
        const turn = Math.abs(Math.atan2(Math.sin(theta - rig.theta), Math.cos(theta - rig.theta)));
        const front = Math.cos(theta + Math.PI / 2);
        const score = 0.9 * (1 - Math.abs(d)) + 0.75 * Math.max(-0.4, Math.min(0.55, d)) + 0.7 * lean * v.dot(away) - 0.16 * turn + 0.22 * front - (phi < 0 && dir.z > -0.4 ? 1.4 : 0) - (Math.abs(phi - 0.38) * 0.3);
        if (!best || score > best.score) best = { score, theta, phi };
      }
    }
    const lead = s.block[0] || s.still[0];
    const shift = lead ? this.travel(lead, i + 1, 0) : M();
    const zone = s.zone.clone().applyMatrix4(shift);
    if (s.first) zone.union(this.whole.clone().applyMatrix4(shift));
    const fit = rig.fit(zone, best.theta, best.phi, 1.32);
    const whole = rig.fit(this.whole.clone().applyMatrix4(shift), best.theta, best.phi, 1.15);
    fit.radius = clamp(fit.radius, whole.radius * 0.5, whole.radius * 1.35);
    fit.target.lerp(whole.target, 0.22);
    rig.go({ ...fit, theta: best.theta, phi: best.phi }, duration);
  }

  start() {
    this.mode = 'steps';
    this.index = 0;
    this.t = 0;
    this.engine.gridOn = 1;
    this.engine.setBounds(this.bounds.clone(), this.floor);
    this.apply();
  }

  goto(i, { play = true, jump = false } = {}) {
    this.mode = 'steps';
    this.index = clamp(i, 0, this.steps.length - 1);
    this.t = play ? 0 : 1;
    this.playing = play;
    this.heard = new Set();
    this.ground();
    this.look(this.index, jump ? 0 : 1.1);
    this.apply();
    this.emit(true);
  }

  ground() {
    const seen = [...this.track.values()].filter((t) => t.piece.ref && t.intro <= this.index);
    const low = Math.min(this.floor, ...seen.map((t) => t.piece.box(t.piece.home).min.z));
    const waiting = [...this.track.values()].some((t) => !t.piece.ref && t.intro > this.index) || this.tools.some((t) => t.step > this.index) || this.pieces.some((p) => p.spare);
    const down = low < this.floor - 1 && !waiting;
    if (this.dish) this.dish.visible = !down;
    this.engine.setBounds(this.bounds.clone(), down ? low : this.floor);
  }

  toggle() {
    if (this.playing) { this.playing = false; this.auto = false; } else if (this.t >= 1 && this.index < this.steps.length - 1) { this.auto = true; this.goto(this.index + 1); } else if (this.t >= 1) { this.auto = true; this.goto(0); } else { this.playing = true; this.auto = true; }
    this.emit(true);
  }

  whole_() {
    this.mode = 'whole';
    this.playing = false;
    this.apply();
  }

  setExplode(k) { this.explode = k; if (this.mode === 'whole') this.apply(); }

  update(dt) {
    if (this.mode !== 'steps') return false;
    if (this.hold > 0) {
      this.hold -= dt;
      if (this.hold <= 0 && this.auto) this.goto(this.index + 1);
      return true;
    }
    if (!this.playing) return false;
    const s = this.steps[this.index];
    this.t = Math.min(1, this.t + dt / s.time);
    const now = this.t * s.time;
    const hear = (key, at, kind) => { if (now >= at && !this.heard.has(key)) { this.heard.add(key); this.sound(kind); } };
    if (s.block.length || s.still.length) hear('parts', s.partsTime * (s.first ? 0.74 : 0.97), 'clack');
    s.tools.forEach((t, n) => hear(t.id, s.partsTime + n * s.toolGap + s.toolEach * 0.96, 'tick'));
    this.apply();
    if (this.t >= 1) {
      this.playing = false;
      if (this.auto && this.index < this.steps.length - 1) this.hold = 1.5;
      else this.auto = false;
      this.emit(true);
    }
    this.emit();
    return true;
  }

  emit(force = false) {
    const now = performance.now();
    if (!force && now - this.stateAt < 100) return;
    this.stateAt = now;
    this.onState({ index: this.index, count: this.steps.length, t: this.t, playing: this.playing || this.auto, done: this.index === this.steps.length - 1 && this.t >= 1 });
  }

  dispose() { this.group.removeFromParent(); }
}

export { outCubic };
