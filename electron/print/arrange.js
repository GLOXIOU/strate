import { footprint } from '../../shared/mesh.js';

function bestTurn(hull) {
  const box = (a) => {
    const c = Math.cos(a), s = Math.sin(a);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of hull) {
      const u = x * c - y * s, v = x * s + y * c;
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
    }
    return { a, w: x1 - x0, d: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  };
  const flat = box(0);
  let best = flat;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i], q = hull[(i + 1) % hull.length];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 2) continue;
    let a = -Math.atan2(q[1] - p[1], q[0] - p[0]);
    while (a > Math.PI / 4) a -= Math.PI / 2;
    while (a < -Math.PI / 4) a += Math.PI / 2;
    const b = box(a);
    if (b.w * b.d < best.w * best.d * (best === flat ? 0.94 : 0.999)) best = b;
  }
  return { flat: best, turned: box(best.a + Math.PI / 2) };
}

export function arrange(items, bed, { gap = 8, margin = 6, blocked = [], round = false } = {}) {
  const [W, D] = bed;
  const R = Math.min(W, D) / 2 - margin;
  const plates = [];
  const todo = items.map((it) => ({ ...it, ...bestTurn(it.hull || footprint(it.position)) })).sort((a, b) => b.flat.w * b.flat.d - a.flat.w * a.flat.d);
  const fits = (plate, r) => {
    if (r.x - r.w / 2 < margin || r.y - r.d / 2 < margin || r.x + r.w / 2 > W - margin || r.y + r.d / 2 > D - margin) return false;
    if (round && [-1, 1].some((i) => [-1, 1].some((j) => Math.hypot(r.x + (i * r.w) / 2 - W / 2, r.y + (j * r.d) / 2 - D / 2) > R))) return false;
    if (blocked.some((b) => r.x + r.w / 2 > b[0] && r.x - r.w / 2 < b[2] && r.y + r.d / 2 > b[1] && r.y - r.d / 2 < b[3])) return false;
    return plate.every((o) => Math.abs(o.x - r.x) >= (o.w + r.w) / 2 + gap - 1e-6 || Math.abs(o.y - r.y) >= (o.d + r.d) / 2 + gap - 1e-6);
  };
  const tooBig = [];
  for (const it of todo) {
    const place = (plate) => {
      let best = null;
      for (const shape of [it.flat, it.turned]) {
        const spots = [[W / 2, D / 2]];
        for (const o of plate) {
          const dx = (o.w + shape.w) / 2 + gap, dy = (o.d + shape.d) / 2 + gap;
          const ex = (o.w - shape.w) / 2, ey = (o.d - shape.d) / 2;
          for (const s of [-1, 1]) for (const e of [0, -1, 1]) spots.push([o.x + s * dx, o.y + e * ey], [o.x + e * ex, o.y + s * dy]);
        }
        for (const [x, y] of spots) {
          const r = { x, y, w: shape.w, d: shape.d, a: shape.a, cx: shape.cx, cy: shape.cy };
          if (!fits(plate, r)) continue;
          const all = [...plate, r];
          const bw = Math.max(...all.map((o) => o.x + o.w / 2)) - Math.min(...all.map((o) => o.x - o.w / 2));
          const bd = Math.max(...all.map((o) => o.y + o.d / 2)) - Math.min(...all.map((o) => o.y - o.d / 2));
          const score = Math.max(bw / W, bd / D) * 1000 + Math.hypot(x - W / 2, y - D / 2) + (shape === it.flat ? 0 : 0.5);
          if (!best || score < best.score) best = { ...r, score };
        }
      }
      return best;
    };
    let done = false;
    for (const plate of plates.filter((p) => p.group === it.group)) {
      const r = place(plate.items);
      if (!r) continue;
      plate.items.push({ ...r, key: it.key });
      done = true;
      break;
    }
    if (done) continue;
    const r = place([]);
    if (!r) { tooBig.push(it.key); continue; }
    plates.push({ group: it.group, items: [{ ...r, key: it.key }] });
  }
  for (const plate of plates) {
    const x0 = Math.min(...plate.items.map((o) => o.x - o.w / 2)), x1 = Math.max(...plate.items.map((o) => o.x + o.w / 2));
    const y0 = Math.min(...plate.items.map((o) => o.y - o.d / 2)), y1 = Math.max(...plate.items.map((o) => o.y + o.d / 2));
    const dx = W / 2 - (x0 + x1) / 2, dy = D / 2 - (y0 + y1) / 2;
    const moved = plate.items.map((o) => ({ ...o, x: o.x + dx, y: o.y + dy }));
    if (moved.every((r, i) => fits(moved.filter((_, k) => k !== i), r))) plate.items = moved;
    plate.items = plate.items.map((o) => ({ key: o.key, x: o.x - o.cx, y: o.y - o.cy, angle: o.a, w: o.w, d: o.d }));
  }
  return { plates, tooBig };
}
