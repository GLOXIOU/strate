import * as THREE from 'three';
import { readPath } from '../../shared/toolpath.js';

const WIDTH = 2048;
const HEAD = `
uniform highp sampler2D uSeg;
uniform highp sampler2D uInfo;
uniform int uFrom;
uniform float uNow;
uniform float uFresh;
attribute vec4 aRing;
varying float vAge;
`;
const NORMAL = `
int id = gl_InstanceID + uFrom;
ivec2 at = ivec2(id % ${WIDTH}, id / ${WIDTH});
vec4 sg = texelFetch(uSeg, at, 0);
vec4 nf = texelFetch(uInfo, at, 0);
float wd = floor(nf.w / 10.) / 100.;
float ht = nf.w - floor(nf.w / 10.) * 10.;
vec2 p0 = sg.xy, p1 = sg.zw;
float grow = clamp((uNow - nf.x) / max(nf.y - nf.x, 1e-4), 0., 1.);
p1 = mix(p0, p1, grow);
vec2 dv = sg.zw - sg.xy;
vec2 dir = dv / max(length(dv), 1e-5);
vec2 nrm = vec2(-dir.y, dir.x);
vAge = clamp((uNow - nf.y) / uFresh, 0., 1.);
vec3 objectNormal = normalize(vec3(nrm * normal.y + dir * normal.x, normal.z));
`;
const POSITION = `
vec2 base = mix(p0, p1, aRing.x);
vec3 transformed = vec3(base + dir * aRing.y * wd + nrm * aRing.z * wd * .5, nf.z - ht + ht * aRing.w);
`;

function template(caps) {
  const rings = caps ? [[0, -0.46, 0.42], [0, -0.2, 0.94], [1, 0.2, 0.94], [1, 0.46, 0.42]] : [[0, -0.42, 1], [1, 0.42, 1]];
  const prof = [[-1, 0, -1, -0.25], [-1, 1, -0.72, 0.7], [1, 1, 0.72, 0.7], [1, 0, 1, -0.25]];
  const ring = [], nor = [], pos = [], idx = [];
  rings.forEach(([t, e, s], r) => {
    prof.forEach(([side, up, ny, nz]) => {
      const cap = caps && (r === 0 || r === rings.length - 1);
      ring.push(t, e, side * s, cap ? up * 0.86 : up);
      nor.push(cap ? (r === 0 ? -0.9 : 0.9) : 0, ny, nz);
      pos.push(0, 0, 0);
    });
  });
  for (let r = 0; r < rings.length - 1; r++) for (let k = 0; k < 3; k++) { const a = r * 4 + k, b = a + 4; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  if (caps) { idx.push(0, 1, 2, 0, 2, 3); const o = (rings.length - 1) * 4; idx.push(o, o + 2, o + 1, o, o + 3, o + 2); }
  return { ring: new Float32Array(ring), nor: new Float32Array(nor), pos: new Float32Array(pos), idx };
}

const SHAPES = { near: template(true), far: template(false) };

function geometry(shape) {
  const g = new THREE.InstancedBufferGeometry();
  const s = SHAPES[shape];
  g.setAttribute('position', new THREE.BufferAttribute(s.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(s.nor, 3));
  g.setAttribute('aRing', new THREE.BufferAttribute(s.ring, 4));
  g.setIndex(s.idx);
  g.instanceCount = 0;
  return g;
}

class Set_ {
  constructor(path, ids, color, opts) {
    const n = ids.length;
    this.n = n;
    this.start = new Float32Array(n);
    this.end = new Float32Array(n);
    this.layer = new Uint16Array(n);
    const rows = Math.max(1, Math.ceil(n / WIDTH));
    const a = new Float32Array(rows * WIDTH * 4), b = new Float32Array(rows * WIDTH * 4);
    for (let i = 0; i < n; i++) {
      const k = ids[i];
      a[i * 4] = path.seg[k * 4]; a[i * 4 + 1] = path.seg[k * 4 + 1]; a[i * 4 + 2] = path.seg[k * 4 + 2]; a[i * 4 + 3] = path.seg[k * 4 + 3];
      const l = path.layer[k];
      b[i * 4] = path.start[k]; b[i * 4 + 1] = path.end[k]; b[i * 4 + 2] = path.layers[l * 2]; b[i * 4 + 3] = Math.min(9.9, path.layers[l * 2 + 1]) + 10 * path.width[k];
      this.start[i] = path.start[k];
      this.end[i] = path.end[k];
      this.layer[i] = l;
    }
    const tex = (d) => { const t = new THREE.DataTexture(d, WIDTH, rows, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
    this.seg = tex(a);
    this.info = tex(b);
    this.u = { uSeg: { value: this.seg }, uInfo: { value: this.info }, uFrom: { value: 0 }, uNow: { value: 0 }, uFresh: { value: 1 } };
    const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.46, ior: 1.46, side: THREE.DoubleSide, ...opts });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${HEAD}`).replace('#include <beginnormal_vertex>', NORMAL).replace('#include <begin_vertex>', POSITION);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAge;')
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nvec3 dpx = dFdx(vViewPosition), dpy = dFdy(vViewPosition);\nvec3 face = normalize(cross(dpx, dpy));\nfloat foot = max(length(dpx), length(dpy)) / .42;\nnormal = normalize(mix(normal, dot(face, normal) < 0. ? -face : face, smoothstep(.28, .85, foot)));')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(.16, roughnessFactor, smoothstep(0., 1., vAge));\ndiffuseColor.rgb = mix(diffuseColor.rgb * 1.07 + .012, diffuseColor.rgb, smoothstep(0., .8, vAge));');
    };
    m.customProgramCacheKey = () => `strate-beads-${opts?.transparent ? 't' : 'o'}`;
    this.material = m;
    this.geos = { near: geometry('near'), far: geometry('far') };
    this.mesh = new THREE.Mesh(this.geos.far, m);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.userData.noShadow = true;
    this.mesh.raycast = () => {};
  }

  count(t) {
    let lo = 0, hi = this.n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.start[m] < t) lo = m + 1; else hi = m; }
    return lo;
  }

  firstOf(layer) {
    let lo = 0, hi = this.n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.layer[m] < layer) lo = m + 1; else hi = m; }
    return lo;
  }

  show(t, fromLayer, fresh, near) {
    const to = this.count(t), from = fromLayer > 0 ? this.firstOf(fromLayer) : 0;
    const g = this.geos[near ? 'near' : 'far'];
    if (this.mesh.geometry !== g) this.mesh.geometry = g;
    g.instanceCount = Math.max(0, to - from);
    this.mesh.visible = g.instanceCount > 0;
    this.u.uFrom.value = from;
    this.u.uNow.value = t;
    this.u.uFresh.value = fresh;
  }

  dispose() { this.seg.dispose(); this.info.dispose(); this.material.dispose(); this.geos.near.dispose(); this.geos.far.dispose(); }
}

const SHELL = new Set([0, 4, 5, 6]);
const AIDS = new Set([7, 8]);

export class Beads {
  constructor(buffer, color) {
    const p = readPath(buffer);
    this.path = p;
    const shell = [], core = [], aid = [];
    for (let i = 0; i < p.count; i++) (AIDS.has(p.kind[i]) ? aid : SHELL.has(p.kind[i]) || p.layer[i] < 1 ? shell : core).push(i);
    this.group = new THREE.Group();
    this.sets = [new Set_(p, shell, color), new Set_(p, core, color)];
    this.aid = new Set_(p, aid, new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.28), {});
    for (const s of [...this.sets, this.aid]) this.group.add(s.mesh);
    this.layers = p.layers.length / 2;
    this.duration = p.end[p.count - 1] || 1;
    this.layerStart = new Float32Array(this.layers + 1).fill(this.duration);
    for (let i = p.count - 1; i >= 0; i--) this.layerStart[p.layer[i]] = p.start[i];
    for (let l = this.layers - 1; l >= 0; l--) if (this.layerStart[l] > this.layerStart[l + 1]) this.layerStart[l] = this.layerStart[l + 1];
    this.cursor = 0;
  }

  find(t) {
    const { start, count } = this.path;
    let lo = 0, hi = count - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (start[m] <= t) lo = m; else hi = m - 1; }
    return lo;
  }

  at(t, out) {
    const p = this.path;
    const i = this.find(t);
    const s = p.start[i], e = p.end[i];
    const x0 = p.seg[i * 4], y0 = p.seg[i * 4 + 1], x1 = p.seg[i * 4 + 2], y1 = p.seg[i * 4 + 3];
    if (t <= e || i === p.count - 1) {
      const k = Math.min(1, Math.max(0, (t - s) / Math.max(1e-5, e - s)));
      out.set(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k, p.layers[p.layer[i] * 2]);
    } else {
      const j = i + 1;
      const k = (t - e) / Math.max(1e-5, p.start[j] - e);
      out.set(x1 + (p.seg[j * 4] - x1) * k, y1 + (p.seg[j * 4 + 1] - y1) * k, p.layers[p.layer[j] * 2]);
    }
    return out;
  }

  layerAt(t) { return this.path.layer[this.find(t)]; }

  show(t, fresh, near) {
    const layer = this.layerAt(t);
    this.sets[0].show(t, 0, fresh, near);
    this.sets[1].show(t, layer - 3, fresh, near);
    this.aid.show(t, 0, fresh, near);
    return layer;
  }

  textures() { return [...this.sets, this.aid].filter((s) => s.n).flatMap((s) => [s.seg, s.info]); }

  recolor(color) {
    for (const s of this.sets) s.material.color.set(color);
    this.aid.material.color.set(color).lerp(new THREE.Color('#ffffff'), 0.28);
  }

  dispose() { for (const s of [...this.sets, this.aid]) s.dispose(); this.group.removeFromParent(); }
}
