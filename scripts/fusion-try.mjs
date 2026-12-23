import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Fusion } from '../electron/fusion/bridge.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fusion = new Fusion({ source: path.join(root, 'fusion', 'Strate'), log: (...a) => console.log('[log]', ...a) });
fusion.on('state', (s) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6), 'state', s.state));
const t0 = Date.now();
const [cmd, file, dir] = process.argv.slice(2);

if (cmd === 'install') console.log(fusion.install());
else if (cmd === 'quit') {
  await fusion.ensure();
  fusion.owned = true;
  console.log('closed', await fusion.quit());
} else {
  if (cmd !== 'start') fusion.install();
  await fusion.ensure();
  console.log('ready after', ((Date.now() - t0) / 1000).toFixed(1), 's');
  if (cmd === 'run') {
    fs.mkdirSync(path.join(dir, 'build'), { recursive: true });
    const r = await fusion.call('run', { project: 'essai', dir, build: path.join(dir, 'build', String(Date.now())), code: fs.readFileSync(file, 'utf8'), reset: true });
    console.log(JSON.stringify(r, null, 1).slice(0, 6000));
  } else if (cmd === 'op') {
    console.log(JSON.stringify(await fusion.call(file, dir ? JSON.parse(dir) : {}), null, 1).slice(0, 4000));
  }
}
fusion.dispose();
process.exit(0);
