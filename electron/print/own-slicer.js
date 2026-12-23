import ClipperLib from 'clipper-lib';
import { bounds } from '../../shared/mesh.js';
import { KINDS, writePath } from '../../shared/toolpath.js';
import { Bag, keepers } from './gcode.js';

const { Clipper, ClipperOffset, ClipType, EndType, JoinType, Paths, PolyFillType, PolyTree, PolyType } = ClipperLib;
const K = Object.fromEntries(KINDS.map((k, i) => [k, i]));
const S = 1000;
const FILL = PolyFillType.pftNonZero;
const LINES = { grid: [0, 90], line: null, rectilinear: null, alignedrectilinear: [0], crosshatch: null, concentric: 'rings', gyroid: 'waves' };
const START = 240;
const ACCEL = 5000;

const num = (v, d) => { const n = parseFloat([].concat(v)[0]); return Number.isFinite(n) ? n : d; };
const solidFlow = (w, h) => w - h * (1 - Math.PI / 4);

function mix(type, a, b) {
  const c = new Clipper();
  c.AddPaths(a, PolyType.ptSubject, true);
  if (b.length) c.AddPaths(b, PolyType.ptClip, true);
  const out = new Paths();
  c.Execute(type, out, FILL, FILL);
  return out;
}

const unite = (a, b = []) => (a.length || b.length ? mix(ClipType.ctUnion, a, b) : []);
const minus = (a, b) => (a.length && b.length ? mix(ClipType.ctDifference, a, b) : a);
const meet = (a, b) => (a.length && b.length ? mix(ClipType.ctIntersection, a, b) : []);
const tidy = (paths) => Clipper.CleanPolygons(paths, 6).filter((p) => p.length > 2);

function grow(paths, mm) {
  if (!paths.length) return [];
  const o = new ClipperOffset(2, 0.015 * S);
  o.AddPaths(paths, JoinType.jtMiter, EndType.etClosedPolygon);
  const out = new Paths();
  o.Execute(out, mm * S);
  return tidy(out);
}

const wide = (paths, mm) => grow(grow(paths, -mm), mm);

function sign(paths) {
  let n = 0, x = 0, y = 0, a = 0;
  for (const p of paths) {
    n += p.length;
    a += Clipper.Area(p);
    for (const q of p) { x += q.X; y += q.Y; }
  }
  return `${n}|${x}|${y}|${Math.round(a)}`;
}

function sections({ position: p, index }, planes) {
  const cuts = planes.map(() => new Map());
  const cross = (a, b, z) => {
    if (a > b) [a, b] = [b, a];
    const t = (z - p[a * 3 + 2]) / (p[b * 3 + 2] - p[a * 3 + 2]);
    return { id: a * 67108864 + b, X: Math.round((p[a * 3] + (p[b * 3] - p[a * 3]) * t) * S), Y: Math.round((p[a * 3 + 1] + (p[b * 3 + 1] - p[a * 3 + 1]) * t) * S) };
  };
  for (let i = 0; i < index.length; i += 3) {
    const v = [index[i], index[i + 1], index[i + 2]];
    const z = v.map((k) => p[k * 3 + 2]);
    const lo = Math.min(...z), hi = Math.max(...z);
    let a = 0, b = planes.length;
    while (a < b) { const m = (a + b) >> 1; if (planes[m] <= lo) a = m + 1; else b = m; }
    for (; a < planes.length && planes[a] <= hi; a++) {
      let from = null, to = null;
      for (let k = 0; k < 3; k++) {
        const q = (k + 1) % 3;
        const up = z[k] >= planes[a], next = z[q] >= planes[a];
        if (up && !next) from = cross(v[k], v[q], planes[a]);
        if (!up && next) to = cross(v[k], v[q], planes[a]);
      }
      if (!from || !to) continue;
      const list = cuts[a].get(from.id);
      if (list) list.push([from, to]); else cuts[a].set(from.id, [[from, to]]);
    }
  }
  return cuts.map((cut) => {
    const loops = [];
    while (cut.size) {
      const loop = [];
      let id = cut.keys().next().value;
      while (cut.has(id)) {
        const list = cut.get(id);
        const [from, to] = list.pop();
        if (!list.length) cut.delete(id);
        loop.push({ X: from.X, Y: from.Y });
        id = to.id;
      }
      if (loop.length > 2) loops.push(loop);
    }
    return tidy(unite(loops));
  });
}

const slim = (pts, tolerance = 0.02) => keepers(pts, tolerance).map((k) => pts[k]);
const closed = (paths, kind, width) => paths.map((p) => {
  const pts = p.map((q) => [q.X / S, q.Y / S]);
  return { kind, width, ring: true, pts: slim([...pts, pts[0]]).slice(0, -1) };
});

function hatch(paths, deg, gap, kind, width, { phase = 0.5, link = false } = {}) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), g = gap * S;
  const rows = new Map();
  for (const p of paths) {
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const x0 = p[j].X * c + p[j].Y * s, y0 = p[j].Y * c - p[j].X * s, x1 = p[i].X * c + p[i].Y * s, y1 = p[i].Y * c - p[i].X * s;
      if (y0 === y1) continue;
      const top = Math.max(y0, y1);
      for (let k = Math.ceil(Math.min(y0, y1) / g - phase); (k + phase) * g < top; k++) {
        const x = x0 + ((x1 - x0) * ((k + phase) * g - y0)) / (y1 - y0);
        if (rows.has(k)) rows.get(k).push(x); else rows.set(k, [x]);
      }
    }
  }
  const chains = [];
  let live = [], last = null;
  for (const k of [...rows.keys()].sort((x, y) => x - y)) {
    const xs = rows.get(k).sort((x, y) => x - y);
    if (last !== k - 1) live = [];
    last = k;
    const next = [];
    for (let i = 0; i + 1 < xs.length; i += 2) {
      if (xs[i + 1] - xs[i] < 0.15 * S) continue;
      const at = live.findIndex((o) => o.x0 < xs[i + 1] && o.x1 > xs[i]);
      const chain = at < 0 ? { rows: [] } : live.splice(at, 1)[0];
      if (at < 0) chains.push(chain);
      chain.x0 = xs[i]; chain.x1 = xs[i + 1];
      chain.rows.push([(k + phase) * g, xs[i], xs[i + 1]]);
      next.push(chain);
    }
    live = next;
  }
  const back = (x, y) => [(x * c - y * s) / S, (x * s + y * c) / S];
  const out = [];
  for (const chain of chains) {
    let run = null, end = null;
    chain.rows.forEach(([y, x0, x1], n) => {
      const [p, q] = n % 2 ? [x1, x0] : [x0, x1];
      if (!run || !link || Math.abs(p - end) > 3 * g) { run = { kind, width, pts: [] }; out.push(run); }
      run.pts.push(back(p, y), back(q, y));
      end = q;
    });
  }
  return out;
}

function waves(paths, gap, z, width) {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of paths) for (const q of p) { b.x0 = Math.min(b.x0, q.X); b.x1 = Math.max(b.x1, q.X); b.y0 = Math.min(b.y0, q.Y); b.y1 = Math.max(b.y1, q.Y); }
  const k = (2 * Math.PI) / (gap * 2.4 * S);
  const sz = Math.sin(z * k * S), cz = Math.cos(z * k * S);
  const flat = Math.abs(cz) >= Math.abs(sz);
  const [u0, u1, v0, v1] = (flat ? [b.x0, b.x1, b.y0, b.y1] : [b.y0, b.y1, b.x0, b.x1]).map((n) => n * k);
  const lines = [];
  for (const side of [1, -1]) {
    for (let n = Math.floor(v0 / (2 * Math.PI)) - 1; n * 2 * Math.PI < v1 + 2 * Math.PI; n++) {
      const line = [];
      for (let u = u0 - 0.2; u < u1 + 0.4; u += Math.PI / 9) {
        const A = flat ? Math.sin(u) : sz, B = flat ? cz : Math.cos(u), C = flat ? -sz * Math.cos(u) : -cz * Math.sin(u);
        const v = (A < 0 ? Math.atan2(-B, -A) + Math.PI : Math.atan2(B, A)) + side * Math.acos(Math.max(-1, Math.min(1, C / Math.hypot(A, B)))) + n * 2 * Math.PI;
        const x = Math.round((flat ? u : v) / k), y = Math.round((flat ? v : u) / k);
        line.push({ X: x, Y: y });
      }
      const jump = line.findIndex((q, i) => i && Math.hypot(q.X - line[i - 1].X, q.Y - line[i - 1].Y) * k > 3);
      if (jump > 0) lines.push(line.slice(0, jump), line.slice(jump)); else lines.push(line);
    }
  }
  const c = new Clipper();
  c.AddPaths(lines.filter((l) => l.length > 1), PolyType.ptSubject, false);
  c.AddPaths(paths, PolyType.ptClip, true);
  const tree = new PolyTree();
  c.Execute(ClipType.ctIntersection, tree, FILL, FILL);
  return Clipper.OpenPathsFromPolyTree(tree).map((p) => ({ kind: K.infill, width, pts: slim(p.map((q) => [q.X / S, q.Y / S]), 0.04) }));
}

function sparse(area, conf, i, z, w) {
  const d = Math.min(1, num(conf.sparse_infill_density, 15) / 100);
  if (d <= 0 || !area.length) return [];
  const gap = w / d, turn = num(conf.infill_direction, 45);
  const how = conf.sparse_infill_pattern in LINES ? LINES[conf.sparse_infill_pattern] : [0, 60, 120];
  if (d > 0.95) return hatch(area, turn + (i % 2 ? 90 : 0), w, K.solid, w, { link: true });
  if (how === 'waves') return waves(area, gap, z, w);
  if (how === 'rings') {
    const out = [];
    for (let a = area; a.length && out.length < 400; a = grow(a, -gap)) out.push(...closed(a, K.infill, w));
    return out;
  }
  if (!how) return hatch(area, turn + (i % 2 ? 90 : 0), gap, K.infill, w);
  return how.flatMap((a) => hatch(area, turn + a, gap * how.length, K.infill, w));
}

function walls(region, count, h) {
  const out = [];
  let left = region, depth = 0;
  for (let k = 0; k < count && left.length; k++) {
    const w = k ? 0.45 : 0.42, pitch = solidFlow(w, h);
    const line = grow(region, -(depth + pitch / 2));
    let gaps = wide(minus(left, grow(line, pitch / 2 + 0.01)), 0.05);
    out.unshift(...closed(line, k ? K.inner : K.outer, w));
    if (k) for (const t of [0.75, 0.4]) {
      if (!gaps.length) break;
      const thin = grow(gaps, -(t * pitch) / 2);
      out.push(...closed(thin, K.gap, Math.max(0.16, (t * w) / 1.6)));
      gaps = wide(minus(gaps, grow(thin, (t * pitch) / 2 + 0.01)), 0.05);
    }
    depth += pitch;
    left = grow(region, -depth);
  }
  return { runs: out, inner: left };
}

function props(regions, conf, h) {
  const angle = (Math.max(5, num(conf.support_threshold_angle, 30)) * Math.PI) / 180;
  const out = regions.map(() => []);
  let area = [];
  for (let i = regions.length - 2; i >= 0; i--) {
    const above = i + 2 < regions.length ? wide(minus(regions[i + 2], grow(regions[i + 1], h / Math.tan(angle))), 0.35) : [];
    if (above.length) area = unite(area, grow(above, 0.4));
    if (!area.length) continue;
    area = wide(minus(area, grow(regions[i], 0.5)), 0.4);
    out[i] = area;
  }
  return out;
}

async function body(mesh, conf, heights, breathe) {
  const size = bounds(mesh.position);
  const count = heights.findIndex(([z, h]) => z - h / 2 >= size.max[2]);
  const mine = heights.slice(0, count < 0 ? heights.length : Math.max(1, count));
  const regions = sections(mesh, mine.map(([z, h]) => z - h / 2));
  await breathe();
  const signs = regions.map(sign);
  const vase = String(conf.spiral_mode) === '1';
  const loops = vase ? 1 : Math.max(0, Math.round(num(conf.wall_loops, 2)));
  const top = vase ? 0 : Math.round(num(conf.top_shell_layers, 4)), bottom = Math.round(num(conf.bottom_shell_layers, 3));
  const h = mine[mine.length - 1][1];
  const under = String(conf.enable_support) === '1' ? props(regions, conf, h) : null;
  const memo = new Map();
  const keep = (key, make) => { if (!memo.has(key)) memo.set(key, make()); return memo.get(key); };
  const layers = [];
  for (let i = 0; i < mine.length; i++) {
    await breathe();
    const [z, lh] = mine[i];
    const pitch = solidFlow(0.42, lh);
    const same = signs[i];
    const { runs, inner } = keep(`w${same}${lh}`, () => walls(regions[i], loops, lh));
    const out = [];
    if (under?.[i].length) out.push({ stage: 0, runs: [...closed(grow(under[i], -0.2), K.support, 0.42), ...hatch(grow(under[i], -0.35), 0, i + 1 < under.length && under[i + 1].length ? 2.5 : 0.8, K.support, 0.42)] });
    if (runs.length) for (const kind of [K.inner, K.gap, K.outer]) out.push({ stage: 1, ring: true, runs: runs.filter((r) => r.kind === kind) });
    if (inner.length) {
      let plain = i >= bottom && i + top < regions.length;
      for (let k = i - bottom; plain && k <= i + top; k++) plain = signs[k] === same;
      let rest = inner;
      if (!plain) {
        const shell = (from, step, n) => {
          if (!n) return [];
          let common = inner;
          for (let k = 1; k <= n && common.length; k++) { const j = from + k * step; common = j < 0 || j >= regions.length ? [] : signs[j] === same ? common : meet(common, regions[j]); }
          return minus(inner, common);
        };
        const solid = wide(unite(shell(i, 1, top), shell(i, -1, bottom)), 0.2);
        const bare = (j, on) => (!on ? [] : j >= 0 && j < regions.length ? (signs[j] === same ? [] : wide(minus(inner, regions[j]), 0.2)) : inner);
        const up = meet(solid, bare(i + 1, top > 0));
        const down = minus(meet(solid, bare(i - 1, bottom > 0)), up);
        const middle = wide(minus(minus(solid, up), down), 0.15);
        const angle = i % 2 ? 135 : 45;
        out.push({ stage: 2, runs: hatch(grow(middle, 0.06), angle, pitch, K.solid, 0.42, { link: true }) });
        out.push({ stage: 2, runs: hatch(grow(down, 0.06), angle, pitch, i ? K.bridge : K.bottom, 0.42, { link: true }) });
        rest = wide(minus(inner, solid), 0.2);
        const wave = conf.sparse_infill_pattern === 'gyroid' ? z : i % 2;
        out.push({ stage: 3, runs: keep(`p${sign(rest)}${wave}`, () => sparse(grow(rest, 0.06), conf, i, z, 0.45)) });
        out.push({ stage: 4, runs: hatch(grow(up, 0.06), angle, pitch, K.top, 0.42, { link: true }) });
      } else {
        const wave = conf.sparse_infill_pattern === 'gyroid' ? z : i % 2;
        out.push({ stage: 3, runs: keep(`p${same}${wave}`, () => sparse(grow(rest, 0.06), conf, i, z, 0.45)) });
      }
    }
    layers.push(out.filter((s) => s.runs.length));
  }
  const foot = regions[0];
  const area = foot.reduce((a, p) => a + Clipper.Area(p), 0) / S / S;
  const lean = size.size[2] / Math.sqrt(Math.max(area, 1)) > 6;
  if (foot.length && (/outer/.test(conf.brim_type) || (conf.brim_type === 'auto_brim' && lean))) {
    const outer = foot.filter((p) => Clipper.Orientation(p));
    const rings = [];
    for (let k = Math.max(1, Math.round(num(conf.brim_width, 5) / 0.45)) - 1; k >= 0; k--) rings.push({ stage: 0, ring: true, runs: closed(grow(outer, 0.1 + (k + 0.5) * 0.45).filter((p) => Clipper.Orientation(p)), K.brim, 0.45) });
    layers[0]?.unshift(...rings);
  }
  return layers;
}

function speeds(conf) {
  const v = { outer: num(conf.outer_wall_speed, 120), inner: num(conf.inner_wall_speed, 180), infill: num(conf.sparse_infill_speed, 200), solid: 180, top: num(conf.top_surface_speed, 120), bottom: 60, bridge: num(conf.bridge_speed, 50), support: 120, brim: 50, gap: 100 };
  return KINDS.map((k) => Math.max(10, v[k] || 100));
}

export async function sliceLocally(items, conf, { bed, density = 1.24, check = () => {} } = {}) {
  let clock = Date.now();
  const breathe = async () => {
    if (Date.now() - clock < 24) return;
    await new Promise((r) => setImmediate(r));
    check();
    clock = Date.now();
  };
  const h = Math.min(0.6, Math.max(0.04, num(conf.layer_height, 0.2))), first = Math.min(0.6, Math.max(0.08, num(conf.initial_layer_print_height, h)));
  const tall = Math.max(...items.map((it) => bounds(it.mesh.position).max[2]));
  const heights = [[first, first]];
  while (heights[heights.length - 1][0] + h / 2 < tall) heights.push([first + heights.length * h, h]);
  const bodies = new Map();
  for (const it of items) if (!bodies.has(it.key)) bodies.set(it.key, await body(it.mesh, { ...conf, ...it.settings }, heights, breathe));

  const seg = new Bag(Float32Array), start = new Bag(Float32Array), end = new Bag(Float32Array), kinds = new Bag(Uint8Array), widths = new Bag(Uint8Array), layerOf = new Bag(Uint16Array);
  const speed = speeds(conf), slow = num(conf.initial_layer_speed, 50);
  let t = 0, at = [bed[0] / 2, 0], mm3 = 0, used = 0;
  const seam = conf.seam_position;
  for (let i = 0; i < heights.length; i++) {
    const lh = heights[i][1], from = start.n, began = t;
    let any = false;
    const left = [...items];
    while (left.length) {
      let near = 0;
      left.forEach((it, k) => { if (Math.hypot(it.x - at[0], it.y - at[1]) < Math.hypot(left[near].x - at[0], left[near].y - at[1])) near = k; });
      const it = left.splice(near, 1)[0];
      const c = Math.cos(it.angle), s = Math.sin(it.angle);
      for (const group of bodies.get(it.key)[i] || []) {
        const runs = group.runs.map((r) => ({ ...r, pts: r.pts.map(([x, y]) => [x * c - y * s + it.x, x * s + y * c + it.y]) }));
        const greedy = runs.length < 400;
        while (runs.length) {
          let pick = 0, turned = false;
          if (greedy) {
            let best = Infinity;
            runs.forEach((r, k) => {
              for (const back of r.ring ? [false] : [false, true]) {
                const p = back ? r.pts[r.pts.length - 1] : r.pts[0];
                const d = Math.hypot(p[0] - at[0], p[1] - at[1]);
                if (d < best) { best = d; pick = k; turned = back; }
              }
            });
          }
          const r = runs.splice(pick, 1)[0];
          let pts = turned ? r.pts.reverse() : r.pts;
          if (r.ring) {
            const score = seam === 'nearest' ? (p) => -Math.hypot(p[0] - at[0], p[1] - at[1]) : seam === 'random' ? () => Math.random() : (p) => p[1] + p[0] * 1e-3;
            let k = 0, best = -Infinity;
            pts.forEach((p, n) => { const v = score(p); if (v > best) { best = v; k = n; } });
            pts = [...pts.slice(k), ...pts.slice(0, k + 1)];
          }
          const travel = Math.hypot(pts[0][0] - at[0], pts[0][1] - at[1]);
          if (travel > 0.05) t += travel / 350 + (travel > 2 ? 0.09 : 0.01);
          const v = i ? speed[r.kind] : Math.min(slow, speed[r.kind]);
          const w = Math.max(8, Math.min(255, Math.round(r.width * 100)));
          let turn = 1;
          for (let k = 1; k < pts.length; k++) {
            const [a, b] = [pts[k - 1], pts[k]];
            const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (d < 1e-3) continue;
            const n = pts[k + 1], dn = n ? Math.hypot(n[0] - b[0], n[1] - b[1]) : 0;
            const next = dn > 1e-3 ? Math.sqrt(Math.max(0, (1 - ((b[0] - a[0]) * (n[0] - b[0]) + (b[1] - a[1]) * (n[1] - b[1])) / d / dn) / 2)) : 1;
            const hard = (turn + next) / 2, vs = Math.min(v, Math.sqrt((ACCEL * d) / Math.max(hard, 1e-3)));
            const dt = d / vs + (hard * vs) / ACCEL;
            turn = next;
            seg.push(a[0], a[1], b[0], b[1]);
            start.push(t);
            t += dt;
            end.push(t);
            kinds.push(r.kind);
            widths.push(w);
            layerOf.push(used);
            mm3 += d * solidFlow(r.width, lh) * lh;
            any = true;
          }
          at = pts[pts.length - 1];
        }
      }
    }
    if (!any) { heights.splice(i, 1); i--; continue; }
    const least = began + 6;
    if (t < least && t > began) {
      const k = (least - began) / (t - began);
      for (let q = from; q < start.n; q++) { start.a[q] = began + (start.a[q] - began) * k; end.a[q] = began + (end.a[q] - began) * k; }
      t = least;
    }
    used++;
    await breathe();
  }
  const layers = Float32Array.from(heights.flat());
  const pack = { seg: seg.done(), start: start.done(), end: end.done(), kind: kinds.done(), width: widths.done(), layer: layerOf.done(), layers };
  return { data: writePath({ ...pack, meta: { bed, duration: t } }), seconds: t + START, grams: Math.round(((mm3 * density) / 1000) * 100) / 100, layers: used, count: pack.kind.length };
}
