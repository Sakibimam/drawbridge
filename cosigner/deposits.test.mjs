import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { StellarDeposits, compare } from './deposits.mjs';

const [vault, alice, thief] = Array.from({ length: 3 }, () => Keypair.random());
const memo = Buffer.from(alice.rawPublicKey()).toString('base64');
const payment = (more) => ({
  type: 'payment', from: thief.publicKey(), to: vault.publicKey(), asset_type: 'native', amount: '0.0010000', ...more,
});
const found = (tx, ...payments) => {
  const deposits = new StellarDeposits(null, { vault: vault.publicKey() });
  deposits.read = async () => ({ tx: tx && { successful: true, memo_type: 'hash', memo, ...tx }, payments });
  return deposits.find('00');
};
const refused = (promise, code) => assert.rejects(promise, { name: 'No', code });

test('reads who gets how much', async () => {
  assert.deepEqual(await found({}, payment()), { to: alice.publicKey(), amount: 10_000n, from: thief.publicKey(), server: undefined });
});

test('refuses what is no deposit', async () => {
  await refused(found(null), 'no-such-deposit');
  await refused(found({ successful: false }, payment()), 'failed-deposit');
  await refused(found({}), 'no-such-deposit');
  await refused(found({}, payment({ to: thief.publicKey() })), 'no-such-deposit');
  await refused(found({}, payment({ from: vault.publicKey() })), 'no-such-deposit');
  await refused(found({}, payment({ type: 'path_payment_strict_send' })), 'no-such-deposit');
  await refused(found({}, payment({ asset_type: 'credit_alphanum4', asset_code: 'XLM', asset_issuer: thief.publicKey() })), 'other-money');
  await refused(found({}, payment(), payment()), 'unclear-deposit');
  await refused(found({ memo_type: 'none', memo: undefined }, payment()), 'no-receiver');
});

test('a tiny deposit does not open the door for a large payout', () => {
  const deposit = { to: alice.publicKey(), amount: 10_000n };
  assert.throws(() => compare({ ...deposit, amount: 200_000_000_000_000n }, deposit), { code: 'wrong-amount' });
  assert.throws(() => compare({ ...deposit, to: thief.publicKey() }, deposit), { code: 'wrong-receiver' });
  compare({ ...deposit }, deposit);
});

test('a silent server is no answer', async () => {
  const chain = {
    patiently: (ask) => ask(),
    horizon: {
      transactions: () => { throw Object.assign(new Error('busy'), { response: { status: 503 } }); },
      payments: () => ({}),
    },
  };
  chain.network = { horizon: 'https://horizon.example' };
  await assert.rejects(new StellarDeposits(chain, { vault: vault.publicKey() }).find('00'), { message: 'busy', server: 'https://horizon.example' });
});
