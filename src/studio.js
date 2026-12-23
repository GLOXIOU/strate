import * as THREE from 'three';
import { Builder } from './stage/builder.js';
import { Engine } from './stage/engine.js';
import { makePieces } from './stage/pieces.js';
import { AssemblyShow } from './stage/assembly-show.js';
import { DIRS } from './stage/rig.js';

const canvas = document.createElement('canvas');
document.body.append(canvas);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const NAMES = { iso: '3/4 front', iso_back: '3/4 back', iso_below: 'from below', front: 'front (-Y)', back: 'back (+Y)', left: 'left (-X)', right: 'right (+X)', top: 'top', bottom: 'bottom' };

let flat = null;
let clear = null;
const engine = (alpha) => {
  if (alpha) {
    clear ||= new Engine(document.createElement('canvas'), { ratio: 1, live: false, alpha: true });
    return clear;
  }
  flat ||= new Engine(canvas, { ratio: 1, live: false });
  return flat;
};

async function place(e, scene) {
  const b = new Builder(e);
  await b.sync(scene);
  return b;
}

const b64 = (blob) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result.slice(f.result.indexOf(',') + 1)); f.readAsDataURL(blob); });
const file = (c, type, q) => new Promise((r) => c.toBlob(r, type, q)).then(b64);

function triad(g, e, x, y) {
  const { right, up } = e.rig.basis();
  g.lineWidth = 2;
  g.font = '600 12px sans-serif';
  for (const [n, d, c] of [['X', V(1, 0, 0), '#c0392b'], ['Y', V(0, 1, 0), '#2f7d3b'], ['Z', V(0, 0, 1), '#2456a6']]) {
    const dx = d.dot(right) * 24, dy = -d.dot(up) * 24;
    g.strokeStyle = g.fillStyle = c;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + dx, y + dy);
    g.stroke();
    if (Math.hypot(dx, dy) > 6) g.fillText(n, x + dx * 1.35 - 4, y + dy * 1.35 + 4);
  }
}

async function sheet({ project, views, width = 1200, focus = null, parts = null, section = null, explode = 0, xray = false }) {
  const e = engine(false);
  const scene = parts?.length ? { ...project, parts: project.parts.filter((p) => parts.includes(p.id)), hardware: [] } : project;
  const b = await place(e, scene);
  let show = null, pieces = null;
  if (explode > 0) {
    b.group.visible = false;
    pieces = await makePieces(scene, null);
    pieces.forEach((p) => { e.scene.add(p.root); p.material.userData.u.uGroove.value = 0; p.wire.visible = true; });
    show = new AssemblyShow(e, { pieces, items: scene.hardware, assembly: parts?.length ? null : scene.assembly });
    show.dish && (show.dish.visible = false);
    show.whole_();
    show.setExplode(explode * 1.2);
  }
  const box = b.box();
  if (show) pieces.forEach((p) => box.union(p.box()));
  if (section) {
    const n = V(section.axis === 'x' ? 1 : 0, section.axis === 'y' ? 1 : 0, section.axis === 'z' ? 1 : 0);
    const side = section.keep === 'above' ? -1 : 1;
    for (const v of b.parts.values()) {
      const u = v.material.userData.u;
      const inv = v.items[0].home.clone().invert();
      const o = n.clone().transformDirection(inv);
      u.uPlane.value.set(o.x, o.y, o.z, section.at - n.dot(V().setFromMatrixPosition(v.items[0].home)));
      u.uSide.value = side;
      v.wires(false);
    }
    for (const t of b.tools.values()) t.root.visible = false;
  }
  if (xray) for (const v of b.parts.values()) { v.material.transparent = true; v.material.opacity = 0.32; v.material.depthWrite = false; }
  e.setTone('day', true);
  e.gridOn = 1;
  e.setBounds(box, box.min.z);
  const cells = views.map((v) => ({ view: v, box, name: NAMES[v] }));
  if (focus?.length && !show) {
    const near = b.box(focus);
    if (!near.isEmpty() && near.getSize(V()).length() < box.getSize(V()).length() * 0.55) cells.push({ view: 'iso', box: near, name: focus.map((id) => project.parts.find((p) => p.id === id)?.name).join(', ').slice(0, 40) });
  }
  const cols = cells.length <= 2 ? cells.length : cells.length === 4 ? 2 : 3;
  const w = Math.round(Math.min(width, cells.length === 1 ? 900 : width) / cols), h = Math.round(w * (cells.length === 1 ? 0.72 : 0.8));
  const out = document.createElement('canvas');
  out.width = w * cols;
  out.height = h * Math.ceil(cells.length / cols);
  const g = out.getContext('2d');
  e.resize(w, h);
  cells.forEach((c, i) => {
    const below = DIRS[c.view][1] < -0.1;
    e.floor.visible = e.contact.mesh.visible = !below;
    e.rig.frame(c.box, { view: c.view, margin: 1.12, duration: 0 });
    e.still(10);
    const x = (i % cols) * w, y = Math.floor(i / cols) * h;
    g.drawImage(e.canvas, x, y, w, h);
    g.fillStyle = '#20302c';
    g.font = '600 14px sans-serif';
    g.fillText(c.name, x + 12, y + 22);
    triad(g, e, x + 38, y + h - 36);
    if (i) { g.strokeStyle = 'rgba(20,30,28,.18)'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1); }
  });
  const s = box.getSize(V());
  g.font = '500 13px sans-serif';
  g.fillStyle = '#20302c';
  const dims = `${s.x.toFixed(1)} × ${s.y.toFixed(1)} × ${s.z.toFixed(1)} mm${section ? `  ·  section ${section.axis} = ${section.at}` : ''}`;
  g.fillText(dims, w - g.measureText(dims).width - 12, h - 14);
  e.floor.visible = e.contact.mesh.visible = true;
  show?.dispose();
  pieces?.forEach((p) => p.dispose());
  b.dispose();
  return file(out, 'image/jpeg', 0.86);
}

async function spin({ project }) {
  const e = engine(true);
  const pieces = await makePieces(project, null);
  pieces.filter((p) => !p.spare).forEach((p) => { e.scene.add(p.root); p.put(p.home); });
  const show = new AssemblyShow(e, { pieces, items: project.hardware, assembly: project.assembly });
  if (show.dish) show.dish.visible = false;
  show.whole_();
  e.setTone('day', true);
  e.gridOn = 0;
  const box = show.whole;
  e.setBounds(box, box.min.z);
  const n = 30, size = 320;
  const c = box.getCenter(V()), r = box.getSize(V()).length() / 2;
  const phi = 0.36;
  e.resize(size, size);
  let radius = 0;
  for (let i = 0; i < n; i++) radius = Math.max(radius, e.rig.fit(box, (i / n) * Math.PI * 2, phi, 1.16).radius);
  const at = (theta) => { e.rig.put({ target: c.clone().add(V(0, 0, -r * 0.03)), theta, phi, radius }); e.rig.apply(); };
  const strip = document.createElement('canvas');
  strip.width = size * n;
  strip.height = size;
  const g = strip.getContext('2d');
  const start = -Math.PI / 2 - 0.55;
  for (let i = 0; i < n; i++) {
    at(start + (i / n) * Math.PI * 2);
    e.still(6);
    g.drawImage(e.canvas, i * size, 0);
  }
  e.resize(640, 640);
  at(start);
  e.still(32);
  const still = await file(e.canvas, 'image/png');
  const sprite = await file(strip, 'image/webp', 0.86);
  show.dispose();
  pieces.forEach((p) => p.dispose());
  return { sprite, still };
}

const JOBS = { sheet, spin };
window.strate.studio.onJob(async ({ id, kind, payload }) => {
  try {
    window.strate.studio.done(id, await JOBS[kind](payload), null);
  } catch (err) {
    window.strate.studio.done(id, null, err.message);
  }
});
window.strate.studio.ready();
