import * as THREE from 'three';
import { clamp, damp, inOut, lerp } from './ease.js';

const UP = new THREE.Vector3(0, 0, 1);
const TAU = Math.PI * 2;
export const DIRS = { iso: [-0.72, 0.42], iso_back: [2.42, 0.42], iso_below: [-0.72, -0.5], front: [-Math.PI / 2, 0], back: [Math.PI / 2, 0], left: [Math.PI, 0], right: [0, 0], top: [-Math.PI / 2, Math.PI / 2 - 1e-3], bottom: [-Math.PI / 2, -Math.PI / 2 + 1e-3] };

export class Rig {
  constructor(camera) {
    this.camera = camera;
    this.target = new THREE.Vector3();
    this.theta = DIRS.iso[0] - 0.35;
    this.phi = DIRS.iso[1];
    this.radius = 400;
    this.goal = { target: this.target.clone(), theta: this.theta, phi: this.phi, radius: this.radius };
    this.spin = { t: 0, p: 0 };
    this.insets = { left: 0, right: 0, top: 0, bottom: 0 };
    this.shown = { left: 0, right: 0, top: 0, bottom: 0 };
    this.tween = null;
    this.drift = 0;
    this.drifting = 0;
    this.touchedAt = -1e9;
    this.size = [1, 1];
    this.limits = { min: 6, max: 6000 };
    this.enabled = true;
    this.onTouch = null;
    this.follow = null;
    this.settled = false;
  }

  attach(el) {
    this.el = el;
    const pts = new Map();
    let last = null;
    const down = (e) => {
      if (!this.enabled) return;
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, e);
      last = { x: e.clientX, y: e.clientY, t: performance.now(), d: null, moved: 0 };
      this.spin.t = this.spin.p = 0;
      this.touch();
    };
    const move = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, e);
      const all = [...pts.values()];
      const x = all.reduce((a, p) => a + p.clientX, 0) / all.length;
      const y = all.reduce((a, p) => a + p.clientY, 0) / all.length;
      const dx = x - last.x, dy = y - last.y;
      last.moved += Math.abs(dx) + Math.abs(dy);
      if (all.length === 2) {
        const d = Math.hypot(all[0].clientX - all[1].clientX, all[0].clientY - all[1].clientY);
        if (last.d) this.zoom(last.d / d, x, y);
        last.d = d;
        this.pan(dx, dy);
      } else if (e.buttons & 2 || e.buttons & 4 || e.shiftKey) this.pan(dx, dy);
      else {
        const k = 0.0062;
        this.goal.theta -= dx * k;
        this.goal.phi = clamp(this.goal.phi + dy * k, -1.45, 1.56);
        const now = performance.now();
        const dt = Math.max(8, now - last.t) / 1000;
        this.spin.t = lerp(this.spin.t, (-dx * k) / dt, 0.4);
        this.spin.p = lerp(this.spin.p, (dy * k) / dt, 0.4);
        last.t = now;
      }
      last.x = x;
      last.y = y;
      this.touch();
    };
    const up = (e) => {
      if (!pts.delete(e.pointerId)) return;
      if (last && performance.now() - last.t > 60) this.spin.t = this.spin.p = 0;
      this.wasDrag = last && last.moved > 4;
      if (pts.size) { const p = [...pts.values()][0]; last = { x: p.clientX, y: p.clientY, t: performance.now(), d: null, moved: 9 }; }
    };
    const wheel = (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      const step = clamp(e.deltaY * (e.deltaMode === 1 ? 16 : 1), -140, 140);
      this.zoom(Math.exp(step * 0.0014), e.clientX, e.clientY);
      this.touch();
    };
    const menu = (e) => e.preventDefault();
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('contextmenu', menu);
    this.detach = () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('contextmenu', menu);
    };
  }

  touch() {
    this.touchedAt = performance.now();
    this.tween = null;
    this.drifting = 0;
    this.follow = null;
    this.onTouch?.();
  }

  get idle() { return (performance.now() - this.touchedAt) / 1000; }

  basis(theta = this.theta, phi = this.phi) {
    const back = new THREE.Vector3(Math.cos(phi) * Math.cos(theta), Math.cos(phi) * Math.sin(theta), Math.sin(phi));
    const right = new THREE.Vector3().crossVectors(UP, back);
    if (right.lengthSq() < 1e-8) right.set(-Math.sin(theta), Math.cos(theta), 0);
    right.normalize();
    return { back, right, up: new THREE.Vector3().crossVectors(back, right) };
  }

  tan() {
    const [w, h] = this.size;
    const t = Math.tan((this.camera.fov * Math.PI) / 360);
    return { x: (t * w) / h, y: t };
  }

  free() {
    const [w, h] = this.size;
    const i = this.insets;
    return { w: Math.max(120, w - i.left - i.right) / w, h: Math.max(120, h - i.top - i.bottom) / h };
  }

  pan(dx, dy) {
    const { right, up } = this.basis();
    const k = (2 * this.tan().y * this.radius) / this.size[1];
    this.goal.target.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
  }

  zoom(f, x, y) {
    const r = clamp(this.goal.radius * f, this.limits.min, this.limits.max);
    const real = r / this.goal.radius;
    if (this.el && x !== undefined) {
      const b = this.el.getBoundingClientRect();
      const [w, h] = this.size;
      const cx = w / 2 - (this.insets.right - this.insets.left) / 2, cy = h / 2 - (this.insets.bottom - this.insets.top) / 2;
      const nx = ((x - b.left) - cx) / h, ny = ((y - b.top) - cy) / h;
      const { right, up } = this.basis();
      const s = 2 * this.tan().y * this.goal.radius * (1 - real);
      this.goal.target.addScaledVector(right, nx * s).addScaledVector(up, -ny * s);
    }
    this.goal.radius = r;
  }

  fit(box, theta, phi, margin = 1.12) {
    const { back, right, up } = this.basis(theta, phi);
    const c = box.getCenter(new THREE.Vector3());
    const t = this.tan(), f = this.free();
    let r = this.limits.min;
    const p = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c);
      const z = p.dot(back);
      r = Math.max(r, z + (Math.abs(p.dot(right)) * margin) / (t.x * f.w), z + (Math.abs(p.dot(up)) * margin) / (t.y * f.h));
    }
    return { target: c, radius: Math.min(r, this.limits.max) };
  }

  frame(box, { view = null, theta, phi, margin, duration = 0.9, ease = inOut } = {}) {
    if (box.isEmpty()) return;
    const d = view ? DIRS[view] : null;
    const th = theta ?? d?.[0] ?? this.goal.theta;
    const ph = phi ?? d?.[1] ?? this.goal.phi;
    this.go({ ...this.fit(box, th, ph, margin), theta: th, phi: ph }, duration, ease);
  }

  go({ target = this.goal.target, theta = this.goal.theta, phi = this.goal.phi, radius = this.goal.radius }, duration = 0.9, ease = inOut) {
    const from = { target: this.target.clone(), theta: this.theta, phi: this.phi, radius: this.radius };
    let dt = (theta - from.theta) % TAU;
    if (dt > Math.PI) dt -= TAU;
    if (dt < -Math.PI) dt += TAU;
    const to = { target: target.clone(), theta: from.theta + dt, phi, radius };
    this.spin.t = this.spin.p = 0;
    if (!duration) {
      Object.assign(this, { theta: to.theta, phi: to.phi, radius: to.radius });
      this.target.copy(to.target);
      this.goal = to;
      this.tween = null;
      this.settled = false;
      return;
    }
    this.goal = to;
    this.tween = { from, to, at: 0, duration, ease };
  }

  put(s) {
    this.tween = null;
    this.goal = { target: s.target.clone(), theta: s.theta, phi: s.phi, radius: s.radius };
    this.target.copy(s.target);
    this.theta = s.theta;
    this.phi = s.phi;
    this.radius = s.radius;
    this.settled = false;
  }

  update(dt) {
    const before = [this.theta, this.phi, this.radius, this.target.x, this.target.y, this.target.z, this.shown.left, this.shown.right, this.shown.top, this.shown.bottom];
    if (Math.abs(this.spin.t) + Math.abs(this.spin.p) > 0.002) {
      this.goal.theta += this.spin.t * dt;
      this.goal.phi = clamp(this.goal.phi + this.spin.p * dt, -1.45, 1.56);
      const k = Math.exp(-4.2 * dt);
      this.spin.t *= k;
      this.spin.p *= k;
    }
    this.drifting = damp(this.drifting, this.drift, 1.6, dt);
    if (Math.abs(this.drifting) > 1e-5) {
      const a = this.drifting * dt;
      this.goal.theta += a;
      this.theta += a;
      if (this.tween) this.tween.from.theta += a;
    }
    if (this.tween) {
      const w = this.tween;
      w.at += dt;
      const t = clamp(w.at / w.duration);
      const e = w.ease(t);
      this.theta = lerp(w.from.theta, this.goal.theta, e);
      this.phi = lerp(w.from.phi, w.to.phi, e);
      this.radius = Math.exp(lerp(Math.log(w.from.radius), Math.log(w.to.radius), e));
      this.target.lerpVectors(w.from.target, w.to.target, e);
      if (t >= 1) this.tween = null;
    } else {
      const k = 16;
      this.theta = damp(this.theta, this.goal.theta, k, dt);
      this.phi = damp(this.phi, this.goal.phi, k, dt);
      this.radius = damp(this.radius, this.goal.radius, k, dt);
      this.target.lerp(this.goal.target, 1 - Math.exp(-k * dt));
    }
    for (const s of ['left', 'right', 'top', 'bottom']) this.shown[s] = damp(this.shown[s], this.insets[s], 9, dt);
    this.apply();
    const now = [this.theta, this.phi, this.radius, this.target.x, this.target.y, this.target.z, this.shown.left, this.shown.right, this.shown.top, this.shown.bottom];
    const eps = [2e-5, 2e-5, this.radius * 2e-5, this.radius * 1e-5, this.radius * 1e-5, this.radius * 1e-5, 0.05, 0.05, 0.05, 0.05];
    const moved = now.some((v, i) => Math.abs(v - before[i]) > eps[i]) || !this.settled;
    this.settled = true;
    return moved;
  }

  apply() {
    const { back } = this.basis();
    const c = this.camera;
    c.position.copy(this.target).addScaledVector(back, this.radius);
    c.up.set(0, 0, 1);
    if (Math.abs(this.phi) > 1.565) c.up.set(-Math.cos(this.theta) * Math.sign(this.phi), -Math.sin(this.theta) * Math.sign(this.phi), 0);
    c.lookAt(this.target);
    c.near = Math.max(0.5, this.radius * 0.02);
    c.far = this.radius * 12 + 4000;
    const [w, h] = this.size;
    const s = this.shown;
    c.aspect = w / h;
    c.setViewOffset(w, h, (s.right - s.left) / 2, (s.bottom - s.top) / 2, w, h);
    c.updateMatrixWorld();
  }
}
