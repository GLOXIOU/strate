import { bus } from './bus.js';
import { documentsDir, userDir } from './paths.js';
import { readJson, writeJson } from './util.js';

const file = () => userDir('settings.json');
const DEFAULTS = {
  library: null,
  port: 7788,
  printer: null,
  filament: { type: 'PLA', color: '#f0702c' },
  ai: { model: null, effort: null },
  labels: [],
  sounds: true,
  fusionAtStart: true,
  seen: {},
};
let cache = null;

export function settings() {
  if (!cache) {
    cache = { ...DEFAULTS, ...(readJson(file()) || {}) };
    if (!cache.library) cache.library = process.env.STRATE_LIBRARY || documentsDir('Strate');
  }
  return cache;
}

export function saveSettings(patch) {
  cache = { ...settings(), ...patch };
  writeJson(file(), cache);
  bus.emit('settings', cache);
  return cache;
}
