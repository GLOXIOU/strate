import { net, protocol } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './core/paths.js';
import { exists } from './core/util.js';
import { cover, printer, slicers } from './print/slicers.js';
import * as store from './project/store.js';

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' strate: blob: data:; connect-src 'self' strate: blob: data:; font-src 'self' data:; worker-src 'self' blob:; media-src 'self' blob:";
const none = () => new Response(null, { status: 404 });

function within(base, rel) {
  const file = path.join(base, ...rel.split('/').filter(Boolean).map(decodeURIComponent));
  return file.startsWith(base + path.sep) ? file : null;
}

async function file(p, headers = {}) {
  if (!p || !exists(p)) return none();
  const r = await net.fetch(pathToFileURL(p).toString());
  const h = new Headers(r.headers);
  h.set('Access-Control-Allow-Origin', '*');
  for (const [k, v] of Object.entries(headers)) h.set(k, v);
  return new Response(r.body, { status: r.status, headers: h });
}

export function serve() {
  protocol.handle('strate', async (req) => {
    const u = new URL(req.url);
    if (u.host === 'app') {
      const p = within(path.join(ROOT, 'dist'), u.pathname === '/' ? 'index.html' : u.pathname);
      return file(p, p?.endsWith('.html') ? { 'Content-Security-Policy': CSP } : {});
    }
    if (u.host === 'p') {
      const [id, ...rest] = u.pathname.split('/').filter(Boolean);
      if (!store.has(id)) return none();
      return file(within(store.folder(id), rest.join('/')), { 'Cache-Control': u.search ? 'max-age=31536000, immutable' : 'no-cache' });
    }
    if (u.host === 'cover') {
      const m = printer(u.pathname.slice(1));
      await slicers();
      const picture = m && cover(m);
      return picture ? file(picture) : new Response(null, { status: 204 });
    }
    return none();
  });
}
