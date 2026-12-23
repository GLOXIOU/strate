import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';
import { userDir } from './paths.js';

let stream = null;

function file() {
  if (stream) return stream;
  const f = userDir('logs', 'strate.log');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (fs.existsSync(f) && fs.statSync(f).size > 2e6) fs.renameSync(f, `${f}.1`);
  stream = fs.createWriteStream(f, { flags: 'a' });
  return stream;
}

function write(level, args) {
  const line = `${new Date().toISOString()} ${level} ${args.map((a) => (typeof a === 'string' ? a : util.inspect(a, { depth: 3, breakLength: 160 }))).join(' ')}`;
  file().write(`${line}\n`);
  if (process.env.STRATE_DEBUG) console.log(line);
}

export const log = {
  info: (...a) => write('info ', a),
  warn: (...a) => write('warn ', a),
  error: (...a) => write('error', a),
};
