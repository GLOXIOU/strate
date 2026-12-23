export function weld(position, index, grid = 1e4) {
  const map = new Map();
  const remap = new Uint32Array(position.length / 3);
  const pts = [];
  for (let i = 0; i < remap.length; i++) {
    const x = position[i * 3], y = position[i * 3 + 1], z = position[i * 3 + 2];
    const k = `${Math.round(x * grid)},${Math.round(y * grid)},${Math.round(z * grid)}`;
    let j = map.get(k);
    if (j === undefined) {
      j = pts.length / 3;
      map.set(k, j);
      pts.push(x, y, z);
    }
    remap[i] = j;
  }
  const idx = [];
  for (let i = 0; i < index.length; i += 3) {
    const a = remap[index[i]], b = remap[index[i + 1]], c = remap[index[i + 2]];
    if (a !== b && b !== c && c !== a) idx.push(a, b, c);
  }
  return { position: Float32Array.from(pts), index: Uint32Array.from(idx) };
}

export function openEdges({ index }) {
  const seen = new Map();
  for (let i = 0; i < index.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = index[i + k], b = index[i + ((k + 1) % 3)];
      const back = `${b}_${a}`;
      const n = seen.get(back);
      if (n) { if (n === 1) seen.delete(back); else seen.set(back, n - 1); } else seen.set(`${a}_${b}`, (seen.get(`${a}_${b}`) || 0) + 1);
    }
  }
  let n = 0;
  for (const v of seen.values()) n += v;
  return n;
}

export function bounds(position) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = position[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return { min, max, size: max.map((v, k) => v - min[k]) };
}

export function volume({ position: p, index }) {
  let v = 0;
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return Math.abs(v) / 6;
}

export function rotationDown(down) {
  const n = Math.hypot(...down) || 1;
  const d = down.map((v) => v / n);
  if (d[2] < -0.999999) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (d[2] > 0.999999) return [1, 0, 0, 0, -1, 0, 0, 0, -1];
  const c = -d[2];
  const ax = [-d[1], d[0], 0];
  const s = Math.hypot(ax[0], ax[1]);
  const [x, y] = [ax[0] / s, ax[1] / s];
  const t = 1 - c;
  return [t * x * x + c, t * x * y, s * y, t * x * y, t * y * y + c, -s * x, -s * y, s * x, c];
}

export function rotate(position, r) {
  const out = new Float32Array(position.length);
  for (let i = 0; i < position.length; i += 3) {
    const x = position[i], y = position[i + 1], z = position[i + 2];
    out[i] = r[0] * x + r[1] * y + r[2] * z;
    out[i + 1] = r[3] * x + r[4] * y + r[5] * z;
    out[i + 2] = r[6] * x + r[7] * y + r[8] * z;
  }
  return out;
}

export function translate(position, x, y, z) {
  for (let i = 0; i < position.length; i += 3) {
    position[i] += x;
    position[i + 1] += y;
    position[i + 2] += z;
  }
  return position;
}

export function printFaces({ position: p, index }, angle = 45) {
  const limit = -Math.sin(((90 - angle) * Math.PI) / 180);
  let contact = 0, overhang = 0, total = 0, low = 0;
  const zones = [];
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (!l) continue;
    const area = l / 2;
    total += area;
    if (nz / l > limit - 1e-6) continue;
    const z = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
    if (z < 0.05) { contact += area; continue; }
    if (z < 0.6) low += area;
    overhang += area;
    zones.push([area, (p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3, z, nz / l]);
  }
  return { contact, overhang, total, low, zones };
}

function hull2d(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const side = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const h = [];
    for (const p of list) {
      while (h.length > 1 && side(h[h.length - 2], h[h.length - 1], p) <= 1e-9) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return [...half(pts), ...half(pts.reverse())];
}

export function footprint(position) {
  const seen = new Set();
  const pts = [];
  for (let i = 0; i < position.length; i += 3) {
    const k = `${Math.round(position[i] * 20)},${Math.round(position[i + 1] * 20)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    pts.push([position[i], position[i + 1]]);
  }
  return hull2d(pts);
}

export function flatNormals(position, index, crease = 32) {
  const tri = index.length / 3;
  const fn = new Float32Array(tri * 3);
  const around = new Map();
  for (let t = 0; t < tri; t++) {
    const a = index[t * 3] * 3, b = index[t * 3 + 1] * 3, c = index[t * 3 + 2] * 3;
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
    fn[t * 3] = uy * vz - uz * vy;
    fn[t * 3 + 1] = uz * vx - ux * vz;
    fn[t * 3 + 2] = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const v = index[t * 3 + k];
      if (around.has(v)) around.get(v).push(t); else around.set(v, [t]);
    }
  }
  const unit = (t) => { const l = Math.hypot(fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]) || 1; return [fn[t * 3] / l, fn[t * 3 + 1] / l, fn[t * 3 + 2] / l]; };
  const units = Array.from({ length: tri }, (_, t) => unit(t));
  const cos = Math.cos((crease * Math.PI) / 180);
  const outP = new Float32Array(tri * 9), outN = new Float32Array(tri * 9), outI = new Uint32Array(tri * 3);
  for (let t = 0; t < tri; t++) {
    for (let k = 0; k < 3; k++) {
      const v = index[t * 3 + k];
      let x = 0, y = 0, z = 0;
      for (const o of around.get(v)) {
        if (units[o][0] * units[t][0] + units[o][1] * units[t][1] + units[o][2] * units[t][2] < cos) continue;
        x += fn[o * 3]; y += fn[o * 3 + 1]; z += fn[o * 3 + 2];
      }
      const l = Math.hypot(x, y, z) || 1;
      const o = t * 9 + k * 3;
      outP.set([position[v * 3], position[v * 3 + 1], position[v * 3 + 2]], o);
      outN.set([x / l, y / l, z / l], o);
      outI[t * 3 + k] = t * 3 + k;
    }
  }
  return { position: outP, normal: outN, index: outI };
}

export function readStl(buf) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = buf.byteLength >= 84 ? view.getUint32(80, true) : 0;
  const pts = [];
  if (buf.byteLength === 84 + n * 50) {
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pts.push(view.getFloat32(84 + i * 50 + 12 + k * 4, true));
  } else {
    for (const m of new TextDecoder().decode(buf).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) pts.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if (!pts.length || pts.length % 9) throw new Error('STL illisible');
  return weld(Float32Array.from(pts), Uint32Array.from({ length: pts.length / 3 }, (_, i) => i));
}

export function writeStl({ position: p, index }) {
  const n = index.length / 3;
  const out = new Uint8Array(84 + n * 50);
  const view = new DataView(out.buffer);
  view.setUint32(80, n, true);
  for (let i = 0; i < n; i++) {
    const o = 84 + i * 50;
    const [a, b, c] = [index[i * 3] * 3, index[i * 3 + 1] * 3, index[i * 3 + 2] * 3];
    const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const m = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...m) || 1;
    [...m.map((x) => x / l), p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]].forEach((x, k) => view.setFloat32(o + k * 4, x, true));
  }
  return out;
}
