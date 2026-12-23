import assert from 'node:assert/strict';
import test from 'node:test';
import { storyline } from '../src/stage/storyline.js';

const part = (id, fresh = true) => ({ e: { type: 'part', fresh, part: { id } } });
const op = (id, label) => ({ e: { type: 'op', part: id, label } });

test('garde la dernière version de chaque pièce', () => {
  const out = storyline([part('a'), op('a', 'un'), part('b'), op('b', 'deux'), part('a'), op('a', 'trois')], new Set(['a', 'b']));
  assert.deepEqual(out.filter((x) => x.e.type === 'op').map((x) => x.e.label), ['deux', 'trois']);
});

test('oublie les pièces supprimées et ce qui précède une remise à zéro', () => {
  const out = storyline([part('z'), op('z', 'avant'), { e: { type: 'reset' } }, part('a'), op('a', 'un'), part('x'), op('x', 'deux'), { e: { type: 'remove', part: 'x' } }], new Set(['a']));
  assert.deepEqual(out.map((x) => x.e.label || x.e.type), ['part', 'un']);
});

test('ne garde que le dernier jeu de visserie', () => {
  const hw = (n) => ({ e: { type: 'hardware', items: Array(n).fill({}) } });
  const out = storyline([part('a'), op('a', 'un'), hw(1), hw(2), hw(0), hw(1)], new Set(['a']));
  assert.deepEqual(out.filter((x) => x.e.type === 'hardware').map((x) => x.e.items.length), [1]);
});
