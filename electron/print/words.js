import fs from 'node:fs';
import path from 'node:path';

const KNOWN = {
  bed_temperature_too_high_than_filament: 'Plateau chaud pour ce filament : laisse la porte ou le capot ouvert',
  nozzle_hrc_checker: 'Ce filament demande une buse renforcée',
};
const books = new Map();

function read(dir) {
  let name;
  try { name = fs.readdirSync(dir).find((n) => n.endsWith('.mo')); } catch { return null; }
  if (!name) return null;
  const b = fs.readFileSync(path.join(dir, name));
  if (b.readUInt32LE(0) !== 0x950412de) return null;
  const n = b.readUInt32LE(8), from = b.readUInt32LE(12), to = b.readUInt32LE(16);
  const text = (at, i) => { const len = b.readUInt32LE(at + i * 8), p = b.readUInt32LE(at + i * 8 + 4); return b.toString('utf8', p, p + len); };
  const map = new Map();
  for (let i = 0; i < n; i++) map.set(text(from, i), text(to, i));
  return { map, forms: null };
}

const HOLE = /%(\d+)%|%(\d+)\$[sd]|%[-+0-9.]*[sdfiu]/g;
const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function forms(b) {
  if (b.forms) return b.forms;
  b.forms = [];
  for (const [en, fr] of b.map) {
    const holes = [...en.matchAll(HOLE)];
    if (!holes.length || !fr || en.replace(HOLE, '').trim().length < 12) continue;
    const order = [];
    let pattern = '', at = 0;
    for (const h of holes) {
      pattern += `${quote(en.slice(at, h.index))}(.+?)`;
      order.push(h[1] || h[2] || String(order.length + 1));
      at = h.index + h[0].length;
    }
    b.forms.push({ test: new RegExp(`^${pattern}${quote(en.slice(at))}$`, 's'), order, fr });
  }
  return b.forms;
}

export function french(message, exe) {
  const text = String(message || '').trim();
  if (KNOWN[text]) return KNOWN[text];
  if (/^\w+$/.test(text)) return null;
  const dir = exe && path.join(path.dirname(exe), 'resources', 'i18n', 'fr');
  if (!dir) return text;
  if (!books.has(dir)) books.set(dir, read(dir));
  const b = books.get(dir);
  if (!b) return text;
  const same = b.map.get(text) || b.map.get(`${text}\n`);
  if (same) return same.trim();
  for (const f of forms(b)) {
    const m = f.test.exec(text);
    if (!m) continue;
    const values = Object.fromEntries(f.order.map((k, i) => [k, m[i + 1]]));
    let n = 0;
    return f.fr.replace(HOLE, (_, a, c) => { const v = values[a || c || String(++n)] ?? ''; return b.map.get(v) || v; }).trim();
  }
  return text;
}
