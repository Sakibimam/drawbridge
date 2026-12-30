import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CODE } from './rulebook.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const replay = JSON.parse(read('deployments/replay.json'));
const rows = read('data/velo-payouts.csv').toString().trim().split('\n').slice(1)
  .map((line) => line.split(','));
const drain = rows.filter(([, , to]) => to === 'drain');

test('only the code in this repository is believed, and the replay used it', () => {
  const code = createHash('sha256').update(read('artifacts/payouts.wasm')).digest('hex');
  assert.deepEqual([CODE, replay.code], [code, code]);
});

test('the replay used the real numbers', () => {
  assert.equal(drain.length, 95);
  assert.equal(drain.reduce((sum, [, amount]) => sum + BigInt(amount), 0n), 829_213_668n * 10_000_000n);
  assert.equal(replay.payments, 95);
  assert.equal(Number(replay.without.taken), 829_213_668);
  assert.equal(replay.with.taken, 0);
  assert.equal(replay.with.answers.signed, undefined);
});
