import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp } from './ease.js';
import { brass, paint, steel } from './matter.js';

const LIGHT = '#cdd2d1', DARK = '#3a3f42', MID = '#646b6e';
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

function box(w, d, h, r, mat, at = [0, 0, 0]) {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, d, h, 4, Math.min(r, w / 2.01, d / 2.01, h / 2.01)), mat);
  m.position.set(...at);
  m.castShadow = m.receiveShadow = true;
  return m;
}

function tube(d, len, axis, mat, at, n = 28) {
  const g = new THREE.CylinderGeometry(d / 2, d / 2, len, n);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(...at);
  m.castShadow = m.receiveShadow = true;
  return m;
}

let grain = null;
function speckle() {
  if (grain) return grain;
  const n = 512;
  let s = 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const h = new Float32Array(n * n);
  for (let i = 0; i < 9000; i++) {
    const x = rnd() * n, y = rnd() * n, r = 1.6 + rnd() * 3.4, k = 0.35 + rnd() * 0.65;
    for (let v = Math.floor(y - r); v <= y + r; v++) for (let u = Math.floor(x - r); u <= x + r; u++) {
      const d = Math.hypot(u - x, v - y) / r;
      if (d < 1) { const o = (((v % n) + n) % n) * n + (((u % n) + n) % n); h[o] = Math.max(h[o], k * (1 - d * d)); }
    }
  }
  const normal = new Uint8Array(n * n * 4), rough = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const o = (y * n + x) * 4;
    const dx = h[y * n + ((x + 1) % n)] - h[y * n + ((x + n - 1) % n)], dy = h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x];
    const l = Math.hypot(dx * 1.1, dy * 1.1, 1);
    normal[o] = 128 - (dx * 1.1 * 127) / l; normal[o + 1] = 128 - (dy * 1.1 * 127) / l; normal[o + 2] = 128 + 127 / l; normal[o + 3] = 255;
    const r = 215 - h[y * n + x] * 90;
    rough[o] = rough[o + 1] = rough[o + 2] = r; rough[o + 3] = 255;
  }
  const tex = (d) => { const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t; };
  grain = { normal: tex(normal), rough: tex(rough) };
  return grain;
}

function plate(W, D, round) {
  const tex = speckle();
  const scale = (t) => { const c = t.clone(); c.repeat.set(W / 34, D / 34); c.needsUpdate = true; return c; };
  const mat = new THREE.MeshPhysicalMaterial({ color: '#a3906a', metalness: 0.8, roughness: 0.7, normalMap: scale(tex.normal), normalScale: new THREE.Vector2(0.85, 0.85), roughnessMap: scale(tex.rough) });
  const g = new THREE.Group();
  if (round) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(W / 2 + 4, W / 2 + 4, 1.2, 96).rotateX(Math.PI / 2), mat);
    m.position.z = -0.6;
    m.receiveShadow = m.castShadow = true;
    g.add(m);
    return g;
  }
  const s = new THREE.Shape();
  const w = W / 2 + 3, d = D / 2 + 3, r = 5, t = W * 0.16;
  s.moveTo(-w + r, -d);
  s.lineTo(-t - 8, -d).lineTo(-t, -d - 9).lineTo(t, -d - 9).lineTo(t + 8, -d);
  s.lineTo(w - r, -d).quadraticCurveTo(w, -d, w, -d + r).lineTo(w, d - r).quadraticCurveTo(w, d, w - r, d).lineTo(-w + r, d).quadraticCurveTo(-w, d, -w, d - r).lineTo(-w, -d + r).quadraticCurveTo(-w, -d, -w + r, -d);
  const geo = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: true, bevelSize: 0.3, bevelThickness: 0.2, bevelSegments: 1 });
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / W + 0.5, uv.getY(i) / D + 0.5);
  const m = new THREE.Mesh(geo, mat);
  m.position.z = -1.2;
  m.receiveShadow = m.castShadow = true;
  g.add(m);
  return g;
}

function toolhead(light) {
  const g = new THREE.Group();
  const body = paint(light ? LIGHT : DARK, 0.42), dark = paint('#2b3032', 0.5), mid = paint(MID, 0.5);
  g.add(box(52, 40, 58, 11, body, [0, 0, 57]));
  g.add(box(41, 4, 43, 5, dark, [0, -19.6, 58]));
  for (let i = 0; i < 5; i++) g.add(box(24, 1.2, 1.6, 0.6, mid, [0, -21.6, 48 + i * 4.4]));
  g.add(box(34, 30, 16, 5, dark, [0, 1, 24]));
  g.add(box(38, 9, 12, 3.5, dark, [0, -13, 20]));
  g.add(box(19, 17, 10.5, 2.4, paint('#4d5558', 0.65), [0, 0, 12]));
  const tip = new THREE.Mesh(new THREE.LatheGeometry([[0.2, 0], [0.55, 0], [2.1, 2.2], [2.9, 2.5], [2.9, 7.2], [0.2, 7.2]].map(([r, z]) => new THREE.Vector2(r, z)), 28).rotateX(Math.PI / 2), brass());
  tip.castShadow = true;
  g.add(tip);
  g.add(tube(9, 12, 'z', mid, [0, 2, 90]));
  g.userData.inlet = v3(0, 2, 96);
  return g;
}

export class Spool {
  constructor() {
    this.group = new THREE.Group();
    this.turn = new THREE.Group();
    this.fil = new THREE.MeshPhysicalMaterial({ color: '#888888', roughness: 0.34, clearcoat: 0.25, clearcoatRoughness: 0.4 });
    const pts = [[52, -27], ...Array.from({ length: 33 }, (_, i) => [84 + (i % 2 ? 0.55 : 0), -27 + (i * 54) / 32]), [52, 27]];
    const wound = new THREE.Mesh(new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), 72), this.fil);
    this.wound = wound;
    const card = new THREE.MeshPhysicalMaterial({ color: '#c9ccca', roughness: 0.55, transparent: true, opacity: 0.92 });
    this.turn.add(wound);
    for (const y of [-30, 30]) {
      const s = new THREE.Shape();
      s.absarc(0, 0, 99, 0, Math.PI * 2);
      const bore = new THREE.Path();
      bore.absarc(0, 0, 27, 0, Math.PI * 2, true);
      s.holes.push(bore);
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const h = new THREE.Path();
        h.absarc(63 * Math.cos(a), 63 * Math.sin(a), 17, 0, Math.PI * 2, true);
        s.holes.push(h);
      }
      const f = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 3, bevelEnabled: true, bevelSize: 0.6, bevelThickness: 0.6, bevelSegments: 2, curveSegments: 48 }).rotateX(Math.PI / 2), card);
      f.position.y = y + 1.5;
      this.turn.add(f);
    }
    this.turn.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    this.group.add(this.turn);
  }

  color(c) { this.fil.color.set(c); }
  spin(a) { this.turn.rotation.y = a; }
  left(k) { const s = 0.7 + 0.3 * k; this.wound.scale.set(s, 1, s); }
}

class Hose {
  constructor(a, b, mat) {
    this.n = 26;
    this.k = 8;
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    const pos = new Float32Array((this.n + 1) * (this.k + 1) * 3);
    const idx = [];
    for (let i = 0; i < this.n; i++) for (let j = 0; j < this.k; j++) { const p = i * (this.k + 1) + j, q = p + this.k + 1; idx.push(p, q, p + 1, q, q + 1, p + 1); }
    this.mesh.geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.mesh.geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length), 3).setUsage(THREE.DynamicDrawUsage));
    this.mesh.geometry.setIndex(idx);
    this.r = 2;
  }

  set(a, ta, b, tb) {
    const curve = new THREE.CubicBezierCurve3(a, a.clone().add(ta), b.clone().add(tb), b);
    const p = this.mesh.geometry.attributes.position, nn = this.mesh.geometry.attributes.normal;
    const pt = v3(0, 0, 0), t = v3(0, 0, 0), side = v3(0, 0, 0), up = v3(0, 0, 0);
    let o = 0;
    for (let i = 0; i <= this.n; i++) {
      curve.getPoint(i / this.n, pt);
      curve.getTangent(i / this.n, t);
      side.crossVectors(t, Math.abs(t.y) > 0.98 ? v3(1, 0, 0) : v3(0, 1, 0)).normalize();
      up.crossVectors(side, t);
      for (let j = 0; j <= this.k; j++, o++) {
        const c = Math.cos((j / this.k) * Math.PI * 2), s = Math.sin((j / this.k) * Math.PI * 2);
        const nx = side.x * c + up.x * s, ny = side.y * c + up.y * s, nz = side.z * c + up.z * s;
        p.setXYZ(o, pt.x + nx * this.r, pt.y + ny * this.r, pt.z + nz * this.r);
        nn.setXYZ(o, nx, ny, nz);
      }
    }
    p.needsUpdate = nn.needsUpdate = true;
  }
}

function screen(at, tilt) {
  const g = new THREE.Group();
  g.add(box(74, 9, 48, 4, paint(DARK, 0.4), [0, 0, 0]));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(64, 38), new THREE.MeshPhysicalMaterial({ color: '#0d1011', roughness: 0.12, clearcoat: 1 }));
  face.rotation.x = Math.PI / 2;
  face.position.y = -4.7;
  g.add(face);
  const bar = new THREE.Mesh(new THREE.PlaneGeometry(1, 3), new THREE.MeshBasicMaterial({ color: '#dfe5e3' }));
  bar.rotation.x = Math.PI / 2;
  bar.position.set(0, -4.9, -8);
  g.add(bar);
  g.userData.progress = (k) => { const w = 50 * clamp(k); bar.scale.x = Math.max(0.01, w); bar.position.x = -25 + w / 2; };
  g.userData.progress(0);
  g.position.set(...at);
  g.rotation.x = tilt;
  return g;
}

export function makeMachine(info) {
  const [W, D] = info.bed;
  const H = info.height;
  const root = new THREE.Group();
  const bed = new THREE.Group();
  const head = toolhead(info.brand === 'Bambu Lab' && info.kin !== 'corexy');
  const spool = new Spool();
  const light = paint(LIGHT, 0.5), dark = paint(DARK, 0.5), mid = paint(MID, 0.45), rail = paint('#9aa1a3', 0.3, 0.9);
  const hose = new Hose(null, null, new THREE.MeshPhysicalMaterial({ color: '#eceeed', roughness: 0.35, transparent: true, opacity: 0.82 }));
  root.add(bed, head, spool.group, hose.mesh);
  bed.add(plate(W, D, !!info.round));
  const inlet = v3(0, 0, 0);
  const spoolOut = v3(0, 0, 0);
  let ui = null;
  let pose;
  let P = 74;
  const parts = {};
  const linkHose = (tangent) => {
    head.updateMatrix();
    inlet.copy(head.userData.inlet).applyMatrix4(head.matrix);
    const up = clamp(spoolOut.distanceTo(inlet) * 0.42, 60, 260);
    hose.set(spoolOut, tangent.clone().multiplyScalar(up), inlet, v3(0, 0, up * 0.8));
  };

  if (info.kin === 'i3' || info.kin === 'cantilever') {
    const cx = W / 2 + 46, cy = 44, top = P + H + 96;
    const solo = info.kin === 'cantilever';
    const body = info.brand === 'Prusa' ? paint('#33373a', 0.5) : light;
    root.add(box(W * 0.6, D * 1.02, 40, 9, body, [0, 0, 26]));
    root.add(box(W * 0.6 - 22, D * 1.02 + 1.4, 9, 3, dark, [0, 0, 31]));
    root.add(box(solo ? W * 0.72 + 76 : W + 150, 92, 46, 11, body, [solo ? (W * 0.28 + 74) / 2 : 0, cy, 29]));
    for (const x of [-1, 1]) for (const y of [-1, 1]) root.add(tube(20, 8, 'z', dark, [x * W * 0.24, y * D * 0.42, 4]));
    for (const x of solo ? [1] : [-1, 1]) {
      root.add(tube(22, 8, 'z', dark, [x * (cx + 6), cy, 4]));
      root.add(box(solo ? 58 : 42, 58, top - 30, 9, body, [x * cx, cy, 30 + (top - 30) / 2]));
      root.add(box(12, 3, top - 110, 1.4, dark, [x * cx, cy - 29.2, 70 + (top - 110) / 2]));
    }
    if (!solo) root.add(box(W + 134, 46, 30, 9, body, [0, cy, top - 15]));
    for (const x of [-1, 1]) root.add(box(9, D * 1.0, 7, 2, rail, [x * W * 0.17, 0, 48]));
    bed.add(box(W + 10, D + 10, 8, 4, dark, [0, 0, -5.6]));
    bed.add(box(W * 0.46, D * 0.5, 9, 3, mid, [0, 0, -13]));
    bed.children.slice(-2).forEach((m) => { m.receiveShadow = true; });
    const beam = new THREE.Group();
    beam.add(box(solo ? W + 92 : W + 98, 24, 26, 4, rail, [solo ? 22 : 0, 0, 0]));
    beam.add(box(solo ? W + 92 : W + 98, 3, 8, 1, dark, [solo ? 22 : 0, -12.4, 0]));
    for (const x of solo ? [1] : [-1, 1]) beam.add(box(solo ? 74 : 56, 72, 58, 9, dark, [x * cx, cy - 34, 0]));
    if (solo) beam.add(box(16, 30, 32, 5, dark, [-W / 2 - 22, 0, 0]));
    root.add(beam);
    ui = screen([solo ? -W * 0.1 : W / 2 + 36, -D * 0.16 - (solo ? D * 0.36 : 0), solo ? 26 : 62], -0.42);
    if (!solo) root.add(box(30, 60, 12, 4, dark, [W / 2 + 36, 6 - D * 0.08, 46]));
    root.add(ui);
    const sx = cx + (solo ? 29 : 21) + 40, sz = Math.max(P + 130, top - 118);
    spool.group.position.set(sx, cy, sz);
    spool.group.rotation.z = Math.PI / 2;
    root.add(tube(24, 74, 'x', dark, [sx - 8, cy, sz]));
    spoolOut.set(sx, cy + 6, sz + 86);
    bed.position.z = P;
    pose = (x, y, z) => {
      bed.position.y = -(y - D / 2);
      head.position.set(x - W / 2, 0, P + z);
      beam.position.set(0, 32, P + z + 48);
      linkHose(v3(-0.45, 0, 1));
    };
    parts.top = top;
    parts.reach = v3(0, -1, 0);
  } else if (info.kin === 'delta') {
    const R = Math.max(W, D) / 2 + 62, top = P + H + 330;
    const post = [];
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 2 + (i * 2 * Math.PI) / 3;
      post.push([R * Math.cos(a), R * Math.sin(a), a]);
      const c = box(38, 30, top - 20, 7, dark, [R * Math.cos(a), R * Math.sin(a), 20 + (top - 20) / 2]);
      c.rotation.z = a;
      root.add(c);
    }
    const ring = (z, h, m) => {
      const s = new THREE.Shape();
      post.forEach(([x, y], i) => (i ? s.lineTo(x * 1.12, y * 1.12) : s.moveTo(x * 1.12, y * 1.12)));
      const o = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelSize: 14, bevelThickness: 4, bevelSegments: 4, bevelOffset: 0 }), m);
      o.position.z = z;
      o.castShadow = o.receiveShadow = true;
      root.add(o);
    };
    ring(10, 44, light);
    ring(top - 26, 22, light);
    bed.add(new THREE.Mesh(new THREE.CylinderGeometry(W / 2 + 7, W / 2 + 7, 8, 80).rotateX(Math.PI / 2).translate(0, 0, -5.4), dark));
    const arms = post.map(() => { const g = new THREE.Group(); for (const s of [-1, 1]) g.add(tube(6, 1, 'z', dark, [0, s * 20, 0], 12)); root.add(g); return g; });
    const cars = post.map(([, , a]) => { const b = box(50, 34, 46, 7, light); b.rotation.z = a; root.add(b); return b; });
    const L = Math.max(W * 0.86, R * 1.15);
    bed.position.z = P;
    spool.group.position.set(0, R + 80, top + 74);
    spoolOut.set(0, R + 80, top + 160);
    pose = (x, y, z) => {
      const hx = x - W / 2, hy = y - D / 2, hz = P + z;
      head.position.set(hx, hy, hz);
      post.forEach(([px, py, a], i) => {
        const ax = px - 28 * Math.cos(a), ay = py - 28 * Math.sin(a);
        const bx = hx + 26 * Math.cos(a), by = hy + 26 * Math.sin(a);
        const d2 = (ax - bx) ** 2 + (ay - by) ** 2;
        const cz = hz + 34 + Math.sqrt(Math.max(100, L * L - d2));
        cars[i].position.set(px - 14 * Math.cos(a), py - 14 * Math.sin(a), cz);
        const g = arms[i];
        const p0 = v3(ax, ay, cz), p1 = v3(bx, by, hz + 34);
        g.position.copy(p0).add(p1).multiplyScalar(0.5);
        const z1 = p1.clone().sub(p0).normalize(), y1 = v3(-Math.sin(a), Math.cos(a), 0), x1 = y1.clone().cross(z1).normalize();
        g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x1, z1.clone().cross(x1), z1));
        g.scale.set(1, 1, L);
      });
      linkHose(v3(0, 0, 1));
    };
    parts.top = top;
    parts.reach = v3(0, 0, 1);
  } else {
    const OW = W + 128, OD = D + 136, T = 118 + H + 128, top = T + 34;
    const skin = paint(info.brand === 'Bambu Lab' || info.closed ? '#3a3f42' : DARK, 0.42);
    const zTop = T - 112;
    P = zTop;
    const frame = (o) => { o.castShadow = false; root.add(o); return o; };
    for (const x of [-1, 1]) for (const y of [-1, 1]) frame(box(26, 26, top, 7, skin, [x * (OW / 2 - 13), y * (OD / 2 - 13), top / 2 + 6]));
    frame(box(OW, OD, 40, 9, skin, [0, 0, 26]));
    frame(box(OW, 28, 40, 7, skin, [0, OD / 2 - 14, top - 14]));
    const veil = skin.clone();
    veil.transparent = true;
    const lintel = frame(box(OW - 20, 26, 38, 7, veil, [0, -OD / 2 + 14, top - 14]));
    parts.front = (r) => { const k = clamp((r - OD * 1.5) / (OD * 1.1)); veil.opacity = k; lintel.visible = k > 0.01; };
    for (const x of [-1, 1]) frame(box(28, OD, 40, 7, skin, [x * (OW / 2 - 14), 0, top - 14]));
    frame(box(OW - 30, 5, top - 60, 2, paint('#4b5154', 0.6), [0, OD / 2 - 9, top / 2 + 12]));
    if (info.closed) {
      const glass = new THREE.MeshPhysicalMaterial({ color: '#aeb8ba', roughness: 0.08, transparent: true, opacity: 0.13, depthWrite: false, side: THREE.DoubleSide });
      for (const x of [-1, 1]) { const g = frame(box(3, OD - 50, top - 74, 1, glass, [x * (OW / 2 - 6), 0, top / 2 + 14])); g.renderOrder = 6; }
    }
    for (const x of [-1, 1]) root.add(box(12, OD - 60, 12, 2, rail, [x * (W / 2 + 30), 0, zTop + 62]));
    const beam = new THREE.Group();
    beam.add(box(W + 60, 16, 16, 2.5, rail, [0, 0, 0]));
    for (const x of [-1, 1]) beam.add(box(34, 40, 26, 5, dark, [x * (W / 2 + 30), 0, 0]));
    root.add(beam);
    for (const [x, y] of [[-W * 0.36, OD / 2 - 26], [W * 0.36, OD / 2 - 26]]) root.add(tube(9, zTop - 40, 'z', steel(), [x, y, 40 + (zTop - 40) / 2]));
    bed.add(box(W + 10, D + 10, 9, 4, dark, [0, 0, -6]));
    bed.add(box(W * 0.8, OD - 56, 10, 3, mid, [0, 0, -16]));
    ui = screen([-OW / 2 + 62, -OD / 2 - 2, top - 10], 0);
    ui.scale.set(0.9, 0.9, 0.62);
    root.add(ui);
    spool.group.position.set(OW / 2 + 42, OD / 2 - 110, top - 96);
    spool.group.rotation.z = Math.PI / 2;
    root.add(tube(24, 74, 'x', dark, [OW / 2 + 30, OD / 2 - 110, top - 96]));
    spoolOut.set(OW / 2 + 42, OD / 2 - 104, top - 8);
    pose = (x, y, z) => {
      bed.position.z = zTop - z;
      head.position.set(x - W / 2, y - D / 2, zTop);
      beam.position.set(0, y - D / 2 + 30, zTop + 62);
      linkHose(v3(-0.4, 0, 1));
    };
    parts.top = top;
    parts.reach = v3(0, 0, 0);
  }
  pose(W / 2, D / 2, 30);
  root.traverse((o) => { if (o.isMesh) o.userData.machine = true; });
  root.updateMatrixWorld(true);
  const size = new THREE.Box3();
  root.children.forEach((c) => { if (c !== hose.mesh) size.union(new THREE.Box3().setFromObject(c)); });
  return { root, bed, head, spool, pose, box: size, kin: info.kin, W, D, H, plateZ: P, reach: parts.reach, front: parts.front, progress: (k) => ui?.userData.progress(k), dispose: () => root.traverse((o) => o.geometry?.dispose()) };
}
