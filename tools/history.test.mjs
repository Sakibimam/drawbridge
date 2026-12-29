import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { busiest, roundUp, suggest, wouldHold } from './history.mjs';
import { KNOWN } from './known.mjs';

const DAY = 86_400;
const at = (day, amount) => ({ at: day * DAY, amount });

test('the busiest day may start at any time', () => {
  assert.equal(busiest([at(0.9, 5n), at(1.1, 7n), at(1.95, 1n)], DAY), 12n);
  assert.equal(busiest([], DAY), 0n);
});

test('a suggested limit would not have held the past', () => {
  const steady = Array.from({ length: 28 }, (_, i) => at(i / 4, 100n));
  const { limit, day, held } = suggest(steady);
  assert.equal(day, 400n);
  assert.equal(held, 0);
  assert.ok(limit >= 2n * day && limit * 3n >= 2800n);
  assert.equal(suggest([]), undefined);
});

test('a limit that is too small is noticed', () => {
  assert.equal(wouldHold([at(0, 5n), at(0.5, 5n), at(2, 5n)], 9n), 1);
  assert.equal(wouldHold([0, 1.1, 2.2, 3.3].map((d) => at(d, 9n)), 9n), 1, 'the weekly cap');
});

test('limits are rounded up to two digits', () => {
  assert.equal(roundUp(1_234_567n), 1_300_000n);
  assert.equal(roundUp(7n), 7n);
});

test('the known code is the code in artifacts', () => {
  for (const [file, name] of [['drawbridge', 'Drawbridge'], ['demo_bridge', 'Demo bridge']]) {
    const hash = createHash('sha256').update(readFileSync(new URL(`../artifacts/${file}.wasm`, import.meta.url))).digest('hex');
    assert.equal(KNOWN[hash], name);
  }
});
