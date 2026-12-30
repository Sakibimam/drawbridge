import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  Account, Asset, Keypair, Memo, Networks, Operation, TransactionBuilder,
} from '@stellar/stellar-sdk';
import { Cosigner } from './cosigner.mjs';

const [wallet, key, alice, issuer] = Array.from({ length: 4 }, () => Keypair.random());
const asset = new Asset('BRDG', issuer.publicKey());
const NOW = 1_800_000_000;
const DEPOSIT = 'ab'.repeat(32);
const OLD = 'cd'.repeat(32);
const missing = () => { throw Object.assign(new Error('not found'), { response: { status: 404 } }); };
const busy = () => { throw Object.assign(new Error('busy'), { response: { status: 503 } }); };

function payout(amount = '5') {
  const tx = new TransactionBuilder(new Account(wallet.publicKey(), '1'), {
    fee: '100', networkPassphrase: Networks.TESTNET, memo: Memo.hash(DEPOSIT), timebounds: { minTime: 0, maxTime: NOW + 60 },
  }).addOperation(Operation.payment({ destination: alice.publicKey(), asset, amount })).build();
  tx.sign(wallet);
  return tx;
}

/** A co-signer in a world where every answer can be chosen. */
function world({ state = { name: 'Cleared' }, history = missing, rpc = 'NOT_FOUND', admit, record } = {}) {
  const calls = [];
  const signer = new Cosigner({
    chain: {
      network: { passphrase: Networks.TESTNET },
      now: async () => NOW,
      latest: async () => ({ closeTime: String(NOW), sequence: 5 }),
      caughtUp: async () => {},
      patiently: (ask) => ask(),
      rpc: { getTransaction: async () => ({ status: rpc }) },
      horizon: { transactions: () => ({ transaction: () => ({ call: async () => history() }) }) },
    },
    key,
    wallet: wallet.publicKey(),
    asset,
    deposits: { find: async () => ({ to: alice.publicKey(), amount: 50_000_000n }) },
    rulebook: {
      admit: async () => { calls.push('admit'); return admit ? admit() : state; },
      record: async () => { calls.push('record'); return record?.(); },
    },
    report: ({ status }) => calls.push(status),
  });
  return { signer, calls };
}
const signed = (until) => ({ name: 'Signed', tx: OLD, until });
const no = (code) => ({ name: 'No', code });

test('signs what the rulebook cleared, with its own key', async () => {
  const { signer, calls } = world();
  const { envelope } = await signer.sign(payout().toXDR());
  const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
  assert.equal(tx.signatures.length, 2);
  assert.ok(key.verify(tx.hash(), tx.signatures[1].signature));
  assert.deepEqual(calls, ['admit', 'signed']);
});

test('a wrong amount never reaches the rulebook, so it uses up nothing', async () => {
  const { signer, calls } = world();
  await assert.rejects(signer.sign(payout('6').toXDR()), no('wrong-amount'));
  assert.deepEqual(calls, ['refused']);
});

test('held and cancelled payouts get no signature', async () => {
  assert.deepEqual(await world({ state: { name: 'Held' } }).signer.sign(payout().toXDR()), { status: 'held', deposit: DEPOSIT });
  await assert.rejects(world({ state: { name: 'Cancelled' } }).signer.sign(payout().toXDR()), no('cancelled'));
});

test('the same transaction may be signed again, because an answer can get lost', async () => {
  const tx = payout();
  const state = { name: 'Signed', tx: Buffer.from(tx.hash()).toString('hex'), until: NOW + 60 };
  const { signer, calls } = world({ state });
  assert.equal((await signer.sign(tx.toXDR())).status, 'signed');
  assert.deepEqual(calls, ['admit', 'signed']);
});

test('no second signature while the first one can be used', async () => {
  await assert.rejects(world({ state: signed(NOW) }).signer.sign(payout().toXDR()), no('already-signed'));
});

test('no second signature if either server knows that the first one arrived', async () => {
  const state = signed(NOW - 10);
  await assert.rejects(world({ state, history: () => ({ successful: true }) }).signer.sign(payout().toXDR()), no('already-paid'));
  await assert.rejects(world({ state, rpc: 'SUCCESS' }).signer.sign(payout().toXDR()), no('already-paid'));
});

test('a second signature after the first one ended unused, and it is recorded first', async () => {
  const { signer, calls } = world({ state: signed(NOW - 10) });
  assert.equal((await signer.sign(payout().toXDR())).status, 'signed');
  assert.deepEqual(calls, ['admit', 'record', 'signed']);
});

test('after a day "not found" is no proof any more', async () => {
  const { signer, calls } = world({ state: signed(NOW - 90_000) });
  await assert.rejects(signer.sign(payout().toXDR()), no('too-old'));
  assert.ok(!calls.includes('record'));
});

test('without an answer there is no signature', async () => {
  const fail = () => { throw new Error('no answer'); };
  for (const broken of [
    { state: signed(NOW - 10), history: busy },
    { state: signed(NOW - 10), record: fail },
    { admit: fail },
  ]) {
    const { signer, calls } = world(broken);
    await assert.rejects(signer.sign(payout().toXDR()));
    assert.ok(!calls.includes('signed'));
  }
});

test('one failure does not block the next payout', async () => {
  const { signer } = world();
  const [bad, good] = await Promise.allSettled([signer.sign('rubbish'), signer.sign(payout().toXDR())]);
  assert.deepEqual([bad.status, good.status], ['rejected', 'fulfilled']);
});
