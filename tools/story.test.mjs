// The recorded run is shown as real, so it has to be whole. And the page must
// never show more than what a check really said.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  BY, readAmount, readable, rowOf,
} from '../cosigner/story.mjs';

const text = readFileSync(new URL('../deployments/story.json', import.meta.url), 'utf8');
const { ranAt, steps } = JSON.parse(text);

test('every recorded step has rows, balances and a link for each proof', () => {
  assert.ok(!Number.isNaN(Date.parse(ranAt)));
  for (const [name, { title, said, rows, balances, seconds, proofs }] of Object.entries(steps)) {
    assert.ok(said && balances.ledger && seconds > 0, name);
    for (const { row, state } of rows) assert.ok(row && ['passed', 'failed', 'held', 'skipped'].includes(state), `${name}: ${row} ${state}`);
    for (const [, href] of rows.flatMap((one) => one.links)) assert.match(href, /^https:\/\/(stellar\.expert|sepolia\.basescan\.org)\/.+[0-9a-zA-Z]{40}$/, name);
    if (title !== 'setup') assert.ok(proofs.length, name);
    for (const proof of proofs) {
      assert.ok(proof.step && proof.reason && Object.values(BY).includes(proof.decidedBy), name);
      assert.ok(proof.tx || proof.account, name);
    }
  }
});

test('the recorded thief got nothing after the second key', () => {
  const had = steps.protect.balances.thief.amount;
  for (const name of ['fake', 'tiny', 'honest', 'approve']) assert.equal(steps[name].balances.thief.amount, had, name);
  for (const name of ['fake', 'tiny', 'base again', 'base other']) assert.equal(steps[name].rows.find((one) => one.row === 'decision').state, 'failed', name);
  assert.equal(steps.cancel.balances.wallet.amount, steps.honest.balances.wallet.amount);
});

test('an amount is only read if there is one meaning', () => {
  assert.equal(readAmount('500,000'), 5_000_000_000_000n);
  assert.equal(readAmount(' 0.001 '), 10_000n);
  for (const bad of ['', '0', '-5', '1,5', '1e3', '0.00000001', 'all', '5.']) assert.equal(readAmount(bad), undefined, bad);
  assert.equal(readable(99_899_899_900n), '9,989.98');
});

test('a server with a problem is never shown as a refusal', () => {
  const story = { order: {}, network: 'futurenet', code: 'COIN' };
  assert.equal(rowOf({ check: 'deposit-found', state: 'failed', detail: { reason: 'busy' } }, story).state, 'error');
  assert.equal(rowOf({ check: 'deposit-found', state: 'failed', detail: { code: 'no-such-deposit', reason: 'None.', server: 'https://far.example' } }, story).detail, 'far.example: None');
  assert.equal(rowOf({ check: 'rulebook', state: 'failed', detail: { state: 'Held', reason: 'Too much', hash: 'aa' } }, story).state, 'held');
  assert.match(rowOf({ check: 'rulebook', state: 'failed', detail: { state: 'Held', reason: 'Too much', hash: 'aa' } }, { ...story, paused: true }).detail, /paused/);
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
