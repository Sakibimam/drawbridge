// The recorded run is shown as real, so it has to be whole.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BY } from '../cosigner/story.mjs';

const text = readFileSync(new URL('../deployments/story.json', import.meta.url), 'utf8');
const { ranAt, steps, stopped } = JSON.parse(text);
const all = [...Object.entries(steps), ...Object.entries(stopped)];

test('every recorded step says what happened, who decided it and where to look', () => {
  assert.ok(!Number.isNaN(Date.parse(ranAt)));
  for (const [name, { said, proofs }] of all.filter(([one]) => one !== 'open')) {
    assert.ok(said && proofs.length, name);
    for (const proof of proofs) {
      assert.ok(proof.step && proof.reason && Object.values(BY).includes(proof.decidedBy), name);
      assert.ok(proof.tx || proof.account, name);
      for (const hash of [proof.tx, proof.note]) if (hash !== undefined) assert.match(hash, /^[0-9a-f]{64}$/, name);
    }
  }
});

test('the recorded thief got nothing after the second key', () => {
  assert.equal(steps.lie.left, steps.protect.left ?? steps.steal.left);
  for (const name of ['tinyTheft', 'keyOnly']) assert.equal(steps[name].left, steps.pay.left);
  assert.equal(stopped.cancel.left, steps.approve.left);
});

test('the recorded run holds no secret key', () => {
  assert.doesNotMatch(text, /\bS[A-Z2-7]{55}\b/);
});

test('the recorded deposit from Base has every link that the page shows, and no key', () => {
  const saved = readFileSync(new URL('../deployments/evm.json', import.meta.url), 'utf8');
  const { vault, deposit, payout, refusal, other } = JSON.parse(saved);
  for (const hash of [deposit.hash, other.hash]) assert.match(hash, /^0x[0-9a-f]{64}$/);
  for (const hash of [payout.hash, refusal.note]) assert.match(hash, /^[0-9a-f]{64}$/);
  assert.match(vault, /^0x[0-9a-f]{40}$/);
  assert.notEqual(other.to, vault);
  assert.match(deposit.to, /^G[A-Z2-7]{55}$/);
  assert.doesNotMatch(saved, /\bS[A-Z2-7]{55}\b/);
});
