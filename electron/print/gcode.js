import { KINDS, writePath } from '../../shared/toolpath.js';

const K = Object.fromEntries(KINDS.map((k, i) => [k, i]));
const FEATURES = {
  'outer wall': K.outer, 'overhang wall': K.outer, 'external perimeter': K.outer, 'overhang perimeter': K.outer, 'thin wall': K.outer, 'inner wall': K.inner, perimeter: K.inner,
  'sparse infill': K.infill, 'internal infill': K.infill, 'internal solid infill': K.solid, 'solid infill': K.solid, 'floating vertical shell': K.solid,
  'top surface': K.top, 'top solid infill': K.top, ironing: K.top, 'bottom surface': K.bottom, bridge: K.bridge, 'internal bridge': K.bridge, 'bridge infill': K.bridge, 'internal bridge infill': K.bridge,
  support: K.support, 'support interface': K.support, 'support transition': K.support, 'support material': K.support, 'support material interface': K.support,
  brim: K.brim, skirt: K.brim, 'skirt/brim': K.brim, 'gap infill': K.gap, 'gap fill': K.gap,
};

export class Bag {
  constructor(T, size = 1 << 16) { this.T = T; this.a = new T(size); this.n = 0; }
  push(...v) {
    if (this.n + v.length > this.a.length) { const b = new this.T(this.a.length * 2); b.set(this.a); this.a = b; }
    for (const x of v) this.a[this.n++] = x;
  }
  done() { return this.a.slice(0, this.n); }
}

export function keepers(pts, tolerance) {
  const keep = [0];
  let a = 0;
  for (let i = 2; i < pts.length; i++) {
    const [ax, ay] = pts[a], [bx, by] = pts[i];
    const l = Math.hypot(bx - ax, by - ay);
    let bad = l > 60 || l < 1e-6;
    for (let k = a + 1; k < i && !bad; k++) {
      const d = Math.abs((bx - ax) * (pts[k][1] - ay) - (by - ay) * (pts[k][0] - ax)) / l;
      const along = ((pts[k][0] - ax) * (bx - ax) + (pts[k][1] - ay) * (by - ay)) / l;
      if (d > tolerance || along < 0 || along > l || i - a > 40) bad = true;
    }
    if (bad) { a = i - 1; keep.push(a); }
  }
  keep.push(pts.length - 1);
  return keep;
}

export function parseGcode(text, { seconds = 0, tolerance = 0.012, offset = [0, 0] } = {}) {
  const seg = new Bag(Float32Array), start = new Bag(Float32Array), end = new Bag(Float32Array), kinds = new Bag(Uint8Array), widths = new Bag(Uint8Array), layerOf = new Bag(Uint16Array), layers = [];
  let x = 0, y = 0, z = 0, f = 3000, e = 0, fed = 0, relative = false, kind = -1, width = 0.42, height = 0.2, layer = -1, t = 0, layerZ = 0;
  let run = null;

  const flush = () => {
    if (!run) return;
    const pts = run.pts;
    const keep = keepers(pts, tolerance);
    for (let i = 1; i < keep.length; i++) {
      const p = pts[keep[i - 1]], q = pts[keep[i]];
      seg.push(p[0] + offset[0], p[1] + offset[1], q[0] + offset[0], q[1] + offset[1]);
      start.push(p[2]);
      end.push(q[2]);
      kinds.push(run.kind);
      widths.push(Math.max(8, Math.min(255, Math.round(run.width * 100))));
      layerOf.push(run.layer);
    }
    run = null;
  };

  const speedTime = (d) => {
    const v = Math.max(f / 60, 1);
    return d / v + Math.min(0.012, Math.sqrt(d / 8000));
  };

  const go = (nx, ny, nz, de) => {
    if (layer >= 0) fed += de;
    const d = Math.hypot(nx - x, ny - y);
    const dt = d > 0 ? speedTime(d) : Math.abs(nz - z) > 0 ? speedTime(Math.abs(nz - z)) : Math.abs(de) / Math.max(f / 60, 1);
    if (de > 1e-6 && d > 1e-4 && kind >= 0 && layer >= 0) {
      if (!run || run.kind !== kind || run.layer !== layer || Math.abs(run.width - width) > 0.02) {
        flush();
        run = { kind, layer, width, pts: [[x, y, t]] };
      }
      run.pts.push([nx, ny, t + dt]);
    } else if (d > 1e-4 || de < 0) {
      flush();
    }
    t += dt;
    x = nx; y = ny; z = nz;
  };

  let i = 0;
  const n = text.length;
  while (i < n) {
    let j = text.indexOf('\n', i);
    if (j < 0) j = n;
    const c = text.charCodeAt(i);
    if (c === 59) {
      const line = text.slice(i + 1, j).trim();
      if (line.startsWith('FEATURE:') || line.startsWith('TYPE:')) {
        flush();
        const k = FEATURES[line.slice(line.indexOf(':') + 1).trim().toLowerCase()];
        kind = k === undefined ? -1 : k;
      } else if (line.startsWith('LINE_WIDTH:') || line.startsWith('WIDTH:')) width = parseFloat(line.slice(line.indexOf(':') + 1)) || width;
      else if (line.startsWith('LAYER_HEIGHT:') || line.startsWith('HEIGHT:')) {
        height = parseFloat(line.slice(line.indexOf(':') + 1)) || height;
        if (layer >= 0) layers[layer * 2 + 1] = Math.max(layers[layer * 2 + 1], 0) || height;
      } else if (line.startsWith('Z_HEIGHT:') || line.startsWith('Z:')) {
        layerZ = parseFloat(line.slice(line.indexOf(':') + 1)) || layerZ;
        if (layer >= 0) layers[layer * 2] = layerZ;
      } else if (line === 'CHANGE_LAYER' || line === 'LAYER_CHANGE') {
        flush();
        layer += 1;
        layers.push(layerZ, 0);
      } else if (line.startsWith('EXECUTABLE_BLOCK_END') || line.startsWith('MACHINE_END_GCODE')) kind = -1;
    } else if (c === 71) {
      const code = text.charCodeAt(i + 1) - 48;
      const next = text.charCodeAt(i + 2);
      if (code <= 3 && (next === 32 || next === 9)) {
        let nx = x, ny = y, nz = z, ne = relative ? 0 : e, I = 0, J = 0, has = false;
        let p = i + 3;
        while (p < j) {
          const w = text.charCodeAt(p);
          if (w === 59) break;
          if (w >= 65 && w <= 90) {
            let q = p + 1;
            while (q < j) { const d = text.charCodeAt(q); if (d === 32 || d === 59 || d === 13) break; q++; }
            const v = parseFloat(text.slice(p + 1, q));
            if (w === 88) { nx = v; has = true; } else if (w === 89) { ny = v; has = true; } else if (w === 90) { nz = v; has = true; } else if (w === 69) { ne = v; has = true; } else if (w === 70) f = v; else if (w === 73) I = v; else if (w === 74) J = v;
            p = q;
          } else p++;
        }
        const de = relative ? ne : ne - e;
        if (!relative) e = ne;
        if (code >= 2) {
          const cx = x + I, cy = y + J, r = Math.hypot(I, J);
          const a0 = Math.atan2(y - cy, x - cx);
          let sweep = Math.atan2(ny - cy, nx - cx) - a0;
          if (code === 2 && sweep >= -1e-9) sweep -= 2 * Math.PI;
          if (code === 3 && sweep <= 1e-9) sweep += 2 * Math.PI;
          const steps = Math.max(1, Math.ceil(Math.abs(sweep) / Math.max(0.12, 2 * Math.acos(Math.max(0, 1 - 0.02 / Math.max(r, 0.03))))));
          const z0 = z;
          for (let s = 1; s <= steps; s++) {
            const a = a0 + (sweep * s) / steps;
            go(s === steps ? nx : cx + r * Math.cos(a), s === steps ? ny : cy + r * Math.sin(a), z0 + ((nz - z0) * s) / steps, de / steps);
          }
        } else if (has) go(nx, ny, nz, de);
      } else if (text.startsWith('G92', i)) {
        const m = text.slice(i, j).match(/E([-\d.]+)/);
        if (m) e = parseFloat(m[1]);
      } else if (text.startsWith('G4 ', i)) {
        const m = text.slice(i, j).match(/([SP])([\d.]+)/);
        if (m && kind >= 0) t += parseFloat(m[2]) / (m[1] === 'P' ? 1000 : 1);
      }
    } else if (c === 77) {
      if (text.startsWith('M83', i)) relative = true;
      else if (text.startsWith('M82', i)) relative = false;
    }
    i = j + 1;
  }
  flush();
  const s = start.done(), en = end.done();
  const t0 = s[0] || 0, t1 = en[en.length - 1] || 1;
  const k = seconds > 0 ? seconds / Math.max(t1 - t0, 1e-3) : 1;
  for (let q = 0; q < s.length; q++) { s[q] = (s[q] - t0) * k; en[q] = (en[q] - t0) * k; }
  for (let q = 0; q < layers.length; q += 2) if (!layers[q + 1]) layers[q + 1] = height;
  return { seg: seg.done(), start: s, end: en, kind: kinds.done(), width: widths.done(), layer: layerOf.done(), layers: Float32Array.from(layers), duration: (t1 - t0) * k, fed };
}

export const packGcode = (text, opts, meta = {}) => {
  const p = parseGcode(text, opts);
  return { data: writePath({ ...p, meta: { ...meta, duration: p.duration } }), count: p.kind.length, layers: p.layers.length / 2, duration: p.duration, fed: p.fed };
};
