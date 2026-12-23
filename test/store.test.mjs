import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'strate-é-'));
process.env.STRATE_LIBRARY = path.join(HOME, 'Objets');
const { initPaths } = await import('../electron/core/paths.js');
initPaths({ user: path.join(HOME, 'profil'), documents: HOME });

const write = (dir, data) => { fs.mkdirSync(path.join(process.env.STRATE_LIBRARY, dir), { recursive: true }); fs.writeFileSync(path.join(process.env.STRATE_LIBRARY, dir, 'project.json'), JSON.stringify(data)); };
write('ancien', {
  id: 'p_ancien', name: 'Ancien', print: { busy: true, config: null, result: null },
  chat: { session: null, messages: [{ role: 'ai', done: false, thinking: true, blocks: [{ type: 'tool', state: 'run' }, { type: 'text', text: 'ok' }] }] },
});
write('ancien copié à la main', { id: 'p_ancien', name: 'Ancien 2' });
write('abîmé', 'pas un projet');
const store = await import('../electron/project/store.js');
const { setAssembly } = await import('../electron/services.js');
test.after(() => { store.flush(); fs.rmSync(HOME, { recursive: true, force: true }); });

test('referme ce qu\'une fermeture brutale a laissé en cours', () => {
  const p = store.get('p_ancien');
  assert.equal(p.print.busy, false);
  assert.equal(p.chat.messages[0].done, true);
  assert.equal(p.chat.messages[0].blocks[0].state, 'stop');
});

test('un dossier copié à la main reste un projet à part', () => {
  const names = store.list().map((p) => p.name).sort();
  assert.deepEqual(names, ['Ancien', 'Ancien 2']);
  assert.equal(new Set(store.list().map((p) => p.id)).size, 2);
});

test('nomme le projet d\'après la demande et ne réutilise pas un dossier', () => {
  const a = store.create({ brief: 'une boîte pour mes piles. Avec un couvercle' });
  const b = store.create({ brief: 'une boîte pour mes piles. Avec un tiroir' });
  assert.equal(a.name, 'Une boîte pour mes piles');
  assert.equal(path.basename(store.folder(a.id)), 'une-boite-pour-mes-piles');
  assert.equal(path.basename(store.folder(b.id)), 'une-boite-pour-mes-piles-2');
});

test('duplique le projet avec ses fichiers', () => {
  const a = store.create({ name: 'Étagère', brief: 'une étagère' });
  store.addPhoto(a.id, Buffer.from('x'), 'png', { w: 1, h: 1 });
  const b = store.duplicate(a.id);
  assert.equal(b.name, 'Étagère (copie)');
  assert.ok(fs.existsSync(store.inside(b.id, b.photos[0].file)));
  fs.rmSync(store.inside(b.id, b.photos[0].file));
  assert.ok(fs.existsSync(store.inside(a.id, store.get(a.id).photos[0].file)));
});

test('compte les exemplaires imprimés', () => {
  const p = store.create({ name: 'Pieds', parts: [{ id: 'pied', name: 'Pied', instances: [1, 2, 3, 4] }, { id: 'bureau', name: 'Bureau', ref: true }], printed: { pied: 9 } });
  const s = store.list().find((x) => x.id === p.id);
  assert.equal(s.parts, 4);
  assert.equal(s.printed, 4);
});

test('une notice d\'une seule pièce la met en place toute seule', () => {
  const one = store.create({ name: 'Cube' });
  store.update(one.id, { parts: [{ id: 'cube', name: 'Cube', size: [20, 20, 20] }] });
  setAssembly(one.id, { steps: [{ title: 'Décoller', text: 'Retire le cube du plateau.' }] });
  assert.deepEqual(store.get(one.id).assembly.steps[0].parts, ['cube']);
  const two = store.create({ name: 'Boîte' });
  store.update(two.id, { parts: [{ id: 'fond', name: 'Fond', size: [20, 20, 20] }, { id: 'capot', name: 'Capot', size: [20, 20, 5] }] });
  assert.throws(() => setAssembly(two.id, { steps: [{ title: 'Fermer', text: 'Pose le capot.', parts: ['Capot'] }] }), /in no step: Fond/);
});
