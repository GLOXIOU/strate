import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = { user: path.join(os.tmpdir(), 'strate-dev'), documents: path.join(os.tmpdir(), 'strate-dev', 'documents'), temp: os.tmpdir() };

export const ROOT = path.join(here, '..', '..');
export const unpacked = (p) => p.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked');
export const RESOURCES = path.join(ROOT, 'resources');
export const ADDIN = path.join(ROOT, 'fusion', 'Strate');
export const BIN = unpacked(path.join(ROOT, 'bin'));

export function initPaths(dirs) { Object.assign(base, dirs); }
export const userDir = (...p) => path.join(base.user, ...p);
export const documentsDir = (...p) => path.join(base.documents, ...p);

export function tempDir(...p) {
  const d = path.join(base.temp, 'strate', ...p);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
