import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'resources');
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const INK = ['#2b2f2d', '#191b1a'], HOT = ['#f57a3a', '#ec6a27'];

function small(s) {
  const h = Math.round(s * 0.19), g = Math.max(1, Math.round(s * 0.06)), top = Math.round((s - 3 * h - 2 * g) / 2);
  const bead = (w, i, c) => { const x = Math.round((s - w * s) / 2); return `<rect x="${x}" y="${top + i * (h + g)}" width="${s - 2 * x}" height="${h}" rx="${h / 2}" fill="${c}"/>`; };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}"><rect width="${s}" height="${s}" rx="${s * 0.22}" fill="#f1f3f2"/>${bead(0.4, 0, '#f0702c')}${bead(0.58, 1, '#1c1e1d')}${bead(0.76, 2, '#1c1e1d')}</svg>`;
}

function large(s) {
  const k = 30, h = 5.6 * k, y0 = 512 - (19.6 * k) / 2;
  const bead = (w, i, id) => {
    const x = 512 - (w * k) / 2, y = y0 + i * 7 * k;
    return `<rect x="${x + 6}" y="${y + 20}" width="${w * k - 12}" height="${h}" rx="${h / 2}" fill="#000" opacity=".16" filter="url(#soft)"/>
      <rect x="${x}" y="${y}" width="${w * k}" height="${h}" rx="${h / 2}" fill="url(#${id})"/>
      <rect x="${x + 3}" y="${y + 3}" width="${w * k - 6}" height="${h - 6}" rx="${h / 2 - 3}" fill="none" stroke="url(#edge)" stroke-width="6" opacity="${id === 'hot' ? 0.55 : 0.3}"/>`;
  };
  const ramp = (id, [a, b]) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".62" stop-color="${b}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 1024 1024">
    <defs>${ramp('ink', INK)}${ramp('hot', HOT)}${ramp('tile', ['#fbfcfb', '#e6eae8'])}<filter id="soft" x="-20%" y="-60%" width="140%" height="240%"><feGaussianBlur stdDeviation="20"/></filter><linearGradient id="edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <rect x="24" y="24" width="976" height="976" rx="220" fill="url(#tile)"/><rect x="28" y="28" width="968" height="968" rx="216" fill="none" stroke="#fff" stroke-width="8" opacity=".8"/>
    ${bead(21, 2, 'ink')}${bead(16, 1, 'ink')}${bead(11, 0, 'hot')}</svg>`;
}

function ico(images) {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let at = head.length;
  images.forEach(({ size, data }, i) => {
    const o = 6 + i * 16;
    head.writeUInt8(size % 256, o);
    head.writeUInt8(size % 256, o + 1);
    head.writeUInt16LE(1, o + 4);
    head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(data.length, o + 8);
    head.writeUInt32LE(at, o + 12);
    at += data.length;
  });
  return Buffer.concat([head, ...images.map((x) => x.data)]);
}

app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL('data:text/html,<canvas></canvas>');
  const draw = async (size) => Buffer.from(await w.webContents.executeJavaScript(`(async () => { const i = new Image(); i.src = 'data:image/svg+xml;base64,${Buffer.from(size <= 32 ? small(size) : large(size)).toString('base64')}'; await i.decode(); const c = document.querySelector('canvas'); c.width = c.height = ${size}; c.getContext('2d').drawImage(i, 0, 0, ${size}, ${size}); return c.toDataURL('image/png').split(',')[1]; })()`), 'base64');
  const images = [];
  for (const size of SIZES) images.push({ size, data: await draw(size) });
  fs.writeFileSync(path.join(OUT, 'icon.ico'), ico(images));
  fs.writeFileSync(path.join(OUT, 'icon.png'), await draw(512));
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
