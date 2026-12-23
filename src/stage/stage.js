import * as THREE from 'three';
import { AssemblyShow } from './assembly-show.js';
import { Builder } from './builder.js';
import { clamp, inOut, smooth } from './ease.js';
import { Engine } from './engine.js';
import { makeGhosts, makePieces } from './pieces.js';
import { PrintShow } from './print-show.js';
import { storyline } from './storyline.js';
import { swatches } from './warm.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export class Stage {
  constructor(canvas, on = {}) {
    this.on = on;
    this.engine = new Engine(canvas);
    this.builder = new Builder(this.engine, { onOp: (o) => on.op?.(o), onIdle: () => on.idle?.(), sound: (k, d) => on.sound?.(k, d) });
    this.mode = 'design';
    this.world = new THREE.Group();
    this.engine.scene.add(this.world);
    this.pieces = null;
    this.piecesKey = null;
    this.refs = [];
    this.print = null;
    this.assembly = null;
    this.scene = null;
    this.token = 0;
    this.hovered = null;
    this.selected = new Set();
    this.ray = new THREE.Raycaster();
    this.engine.updates.add((dt) => {
      let busy = false;
      if (this.mode === 'print' && this.print?.update(dt)) busy = true;
      if (this.mode === 'assembly' && this.assembly?.update(dt)) busy = true;
      return busy;
    });
    this.engine.rig.onTouch = () => {
      if (this.mode === 'print' && this.print?.cinema) { this.print.setCinema(false); }
      on.touch?.();
    };
    this.pointer(canvas);
  }

  pointer(canvas) {
    let frame = 0, last = null, down = null;
    const run = () => {
      frame = 0;
      if (!last || last.buttons) return;
      const id = this.pick(last.clientX, last.clientY);
      this.hover(id);
      this.on.hover?.(id, last.clientX, last.clientY);
    };
    canvas.addEventListener('pointermove', (e) => { last = e; frame ||= requestAnimationFrame(run); });
    canvas.addEventListener('pointerleave', () => { last = null; this.hover(null); this.on.hover?.(null); });
    canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, b: e.button }; this.on.hover?.(null); });
    canvas.addEventListener('pointerup', (e) => {
      if (!down || down.b !== 0 || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
      this.on.pick?.(this.pick(e.clientX, e.clientY), e);
    });
    canvas.addEventListener('dblclick', () => this.reframe());
  }

  warm(still) { return this.engine.warm(swatches(), still); }

  solids() {
    if (this.mode === 'design') return [...this.builder.parts.values()].flatMap((v) => v.items.map((i) => i.solid)).filter((o) => o.geometry.attributes.position);
    if (this.mode === 'print' || !this.pieces) return [];
    return [...this.pieces, ...this.refs].filter((p) => p.root.visible).map((p) => p.solid);
  }

  pick(x, y) {
    const b = this.engine.canvas.getBoundingClientRect();
    const p = new THREE.Vector2(((x - b.left) / b.width) * 2 - 1, -((y - b.top) / b.height) * 2 + 1);
    this.ray.setFromCamera(p, this.engine.camera);
    const all = this.ray.intersectObjects(this.solids(), false);
    return (all.find((h) => !h.object.userData.noShadow) || all[0])?.object.userData.part || null;
  }

  tint(id, k) {
    const mats = this.mode === 'design' ? [this.builder.parts.get(id)?.material] : (this.pieces || []).filter((p) => p.id === id).map((p) => p.material);
    for (const m of mats) {
      if (!m) continue;
      const u = m.userData.u;
      const l = m.color.getHSL({}).l;
      u.uTintColor.value.set(l > 0.6 ? '#1c2422' : '#ffffff');
      u.uTint.value = k;
    }
    this.engine.touch();
  }

  hover(id) {
    if (id === this.hovered) return;
    if (this.hovered) this.tint(this.hovered, this.selected.has(this.hovered) ? 0.2 : 0);
    this.hovered = id;
    if (id) this.tint(id, this.selected.has(id) ? 0.26 : 0.1);
    this.engine.canvas.style.cursor = id && this.mode === 'design' ? 'pointer' : 'grab';
  }

  select(ids) {
    for (const id of this.selected) if (!ids.includes(id)) this.tint(id, 0);
    this.selected = new Set(ids);
    for (const id of ids) this.tint(id, 0.2);
  }

  insets(i) { Object.assign(this.engine.rig.insets, i); this.engine.rig.settled = false; }

  setColor(color) { this.builder.setColor(color); }

  async setScene(scene, { frame = false } = {}) {
    this.scene = scene;
    if (this.builder.running || this.builder.queue.length) return;
    await this.builder.sync(scene, { frame });
  }

  event(e, base) { this.builder.push(e, base); }

  async replay(builds, base) {
    const token = ++this.token;
    const texts = await Promise.all(builds.map((b) => fetch(`${base}builds/${b.id}/events.ndjson`).then((r) => (r.ok ? r.text() : ''))));
    if (token !== this.token) return;
    const all = texts.flatMap((text, i) => text.split('\n').filter((l) => l.trim()).map((l) => ({ e: JSON.parse(l), base: `${base}builds/${builds[i].id}/` })));
    this.builder.clear();
    this.builder.speed = 1.15;
    for (const x of storyline(all, new Set(this.scene?.parts.map((p) => p.id)))) this.builder.push(x.e, x.base);
  }

  stopReplay() { this.token++; this.builder.clear(); this.builder.speed = 1; }

  async needPieces(scene, print) {
    const layer = Number(print?.changes?.find((c) => c.key === 'layer_height')?.value?.replace(',', '.').replace(/[^\d.]/g, '')) || Number(print?.preset?.match(/^0?[.,]\d+/)?.[0]?.replace(',', '.')) || 0.2;
    const key = `${scene.id}|${scene.revision}|${print?.at || 0}`;
    if (this.pieces && this.piecesKey === key) return false;
    const [made, refs] = await Promise.all([makePieces(scene, print, { layer }), makeGhosts(scene)]);
    this.dropPieces();
    this.refs = refs;
    for (const g of refs) this.world.add(g.root);
    this.pieces = made;
    this.piecesKey = key;
    for (const p of made) this.world.add(p.root);
    return true;
  }

  dropPieces() {
    this.print?.dispose();
    this.print = null;
    this.assembly?.dispose();
    this.assembly = null;
    for (const p of this.pieces || []) p.dispose();
    for (const g of this.refs) g.dispose();
    this.refs = [];
    this.pieces = null;
    this.piecesKey = null;
  }

  haunt(k) {
    for (const g of this.refs) { g.put(g.home); g.fade(k); }
    this.engine.touch();
  }

  finalBox() {
    const box = this.assembly.whole.clone();
    const size = box.getSize(V()).length();
    for (const g of this.refs) {
      const b = g.box(g.home);
      if (b.getSize(V()).length() < size * 2) box.union(b);
    }
    return box;
  }

  adopt() {
    for (const p of this.pieces) {
      p.root.updateWorldMatrix(true, false);
      const m = p.root.matrixWorld.clone();
      p.proxy(false);
      p.root.visible = true;
      if (p.root.parent !== this.world) this.world.add(p.root);
      p.put(m);
    }
  }

  async setMode(mode, { scene, print, info, base, ready = () => {} } = {}) {
    const token = ++this.token;
    const from = this.mode;
    this.hover(null);
    this.select([]);
    this.haunt(0);
    if (scene) this.scene = scene;
    if (mode === 'design') {
      this.engine.dissolve();
      this.mode = mode;
      this.engine.setTone('day');
      this.world.visible = false;
      this.hideShows();
      this.engine.rig.drift = 0;
      this.engine.gridOn = 1;
      this.builder.group.visible = true;
      this.builder.speed = 1;
      if (this.scene) await this.builder.sync(this.scene);
      this.builder.frame({ force: true, duration: from === 'design' ? 0.9 : 0, view: from === 'design' ? null : 'iso' });
      return;
    }
    await this.needPieces(this.scene, print);
    if (token !== this.token) return;
    if (mode === 'print') {
      const key = `${this.piecesKey}|${info.id}`;
      if (this.print?.key !== key) {
        this.print?.dispose();
        this.adopt();
        const show = new PrintShow(this.engine, { info, result: print, pieces: this.pieces, base, onState: (s) => this.on.print?.(s), onEnd: () => this.on.printed?.(), sound: (k) => this.on.sound?.(k) });
        show.key = key;
        await show.load().catch((e) => { show.dispose(); throw e; });
        if (token !== this.token) { show.dispose(); return; }
        this.print = show;
      }
      ready();
      this.engine.dissolve(0.7);
      this.mode = mode;
      this.builder.group.visible = false;
      this.world.visible = true;
      if (this.assembly) this.assembly.group.visible = false;
      this.print.group.visible = true;
      this.print.machine.root.position.x = 0;
      this.engine.setTone('night');
      this.engine.gridOn = 0;
      this.engine.rig.drift = 0;
      this.engine.setBounds(this.print.wideBox, 0, true);
      this.print.current = -1;
      this.print.cinema = true;
      this.print.seek(0, true);
      this.print.play();
      return;
    }
    ready();
    const smoothFrom = from === 'print' && this.print?.plates && this.print.clockOf(this.print.time).phase === 'post' ? 'print' : from === 'assembly' && mode === 'result' ? 'assembly' : from === 'result' && mode === 'assembly' ? 'result' : null;
    if (!this.assembly) this.assembly = new AssemblyShow(this.engine, { pieces: this.pieces, ghosts: this.refs, items: this.scene.hardware, assembly: this.scene.assembly, onState: (s) => this.on.assembly?.(s), sound: (k) => this.on.sound?.(k) });
    if (!smoothFrom) this.engine.dissolve();
    const leaving = this.print;
    this.adopt();
    if (leaving) {
      if (smoothFrom === 'print') {
        leaving.aside(this.engine.clock).then(() => { if (this.mode !== 'print') leaving.group.visible = false; });
      } else leaving.group.visible = false;
    }
    this.mode = mode;
    this.builder.group.visible = false;
    this.world.visible = true;
    this.assembly.group.visible = true;
    this.engine.setTone('day');
    this.engine.gridOn = 1;
    const a = this.assembly;
    if (mode === 'assembly') {
      this.engine.rig.drift = 0;
      if (a.dish) a.dish.visible = true;
      const starts = this.pieces.map((p) => p.root.matrix.clone());
      a.start();
      if (smoothFrom) {
        this.engine.setBounds(a.bounds, a.floor);
        this.engine.rig.frame(a.bounds, { theta: -Math.PI / 2 - 0.42, phi: 0.5, margin: 1.08, duration: 1.2 });
        a.playing = false;
        await this.glide(starts, this.pieces.map((p) => p.table), 1.15);
        if (token !== this.token) return;
      } else {
        this.engine.rig.frame(a.bounds, { theta: -Math.PI / 2 - 0.42, phi: 0.5, margin: 1.08, duration: 0 });
        this.engine.setBounds(a.bounds, a.floor, true);
      }
      a.index = 0;
      a.t = 0;
      a.apply();
      a.emit(true);
      this.wait = setTimeout(() => { if (this.mode === 'assembly' && token === this.token && !a.playing && a.index === 0 && a.t === 0) { a.auto = true; a.goto(0); } }, smoothFrom ? 350 : 900);
      return;
    }
    const starts = this.pieces.map((p) => p.root.matrix.clone());
    a.mode = 'whole';
    a.explode = 0;
    if (a.dish) a.dish.visible = false;
    a.applyWhole();
    const box = this.finalBox();
    this.engine.setBounds(box, Math.min(a.floor, box.min.z), !smoothFrom);
    for (const p of this.pieces) p.root.visible = !p.spare;
    this.engine.rig.frame(box, { theta: this.engine.rig.theta, phi: 0.3, margin: 1.2, duration: smoothFrom ? 1.2 : 0 });
    if (smoothFrom) await this.glide(starts, this.pieces.map((p) => p.root.matrix.clone()), 0.9);
    if (token !== this.token) return;
    this.engine.rig.drift = 0.22;
    if (this.refs.length) await this.engine.clock.run(0.6, (t) => { if (token === this.token) this.haunt(t * clamp(1 - a.explode * 2.5)); });
  }

  hideShows() {
    if (this.print) this.print.group.visible = false;
    if (this.assembly) this.assembly.group.visible = false;
    clearTimeout(this.wait);
  }

  glide(from, to, duration) {
    const a = V(), b = V(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), one = V(1, 1, 1), s = V();
    const list = this.pieces.map((p, i) => ({ p, from: from[i], to: to[i], mid: p.mesh.box.getCenter(V()) }));
    return this.engine.clock.run(duration, (t) => {
      list.forEach((x, i) => {
        const k = inOut(clamp(t * 1.25 - (i / list.length) * 0.25));
        if (k <= 0) return x.p.put(x.from);
        if (k >= 1) return x.p.put(x.to);
        x.from.decompose(a, qa, s);
        x.to.decompose(b, qb, s);
        const ca = x.mid.clone().applyMatrix4(x.from), cb = x.mid.clone().applyMatrix4(x.to);
        const q = qa.slerp(qb, smooth(k));
        const c = ca.clone().lerp(cb, k), far = ca.distanceTo(cb);
        c.z += Math.sin(Math.PI * k) * (far < 3 ? 0 : Math.max(20, far * 0.16));
        x.p.put(new THREE.Matrix4().compose(c.sub(x.mid.clone().applyQuaternion(q)), q, one));
        return null;
      });
      this.engine.touch();
    });
  }

  reframe() {
    if (this.mode === 'design') this.builder.frame({ force: true });
    else if (this.mode === 'print') this.print?.setCinema(true);
    else if (this.mode === 'assembly') this.assembly?.look(this.assembly.index);
    else if (this.assembly) { this.engine.rig.frame(this.finalBox(), { margin: 1.2, phi: 0.3 }); this.engine.rig.drift = 0.22; }
  }

  view(name) {
    const box = this.mode === 'design' ? this.builder.box() : this.assembly?.whole;
    if (box) this.engine.rig.frame(box, { view: name, margin: 1.22, duration: 0.8 });
  }

  explode(k) {
    const a = this.assembly;
    if (!a || this.mode !== 'result') return;
    a.setExplode(k);
    this.haunt(clamp(1 - k * 2.5));
    const box = k < 0.02 ? this.finalBox() : new THREE.Box3();
    for (const p of this.pieces) if (!p.spare) box.union(p.box());
    this.engine.setBounds(box, Math.min(a.floor, box.min.z));
    if (this.engine.rig.idle > 1) this.engine.rig.frame(box, { margin: 1.2, duration: 0.45, ease: (t) => t });
  }

  clear() {
    this.token++;
    clearTimeout(this.wait);
    this.engine.rig.drift = 0;
    this.builder.clear();
    this.dropPieces();
    this.scene = null;
    this.selected.clear();
    this.hovered = null;
    this.mode = 'design';
    this.builder.group.visible = true;
    this.engine.setTone('day');
    this.engine.gridOn = 1;
  }

  dispose() { this.clear(); this.engine.dispose(); }
}
