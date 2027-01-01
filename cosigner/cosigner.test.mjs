import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  Account, Asset, Keypair, Memo, Networks, Operation, TransactionBuilder,
} from '@stellar/stellar-sdk';
import { CHECKS, Cosigner } from './cosigner.mjs';
import { No } from './policy.mjs';
import { readRefusals, recordRefusal } from './refusals.mjs';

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
function world({ state = { name: 'Cleared' }, history = missing, rpc = 'NOT_FOUND', admit, record, note = async () => 'ff', trace, find } = {}) {
  const calls = [];
  const notes = [];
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
    deposits: { find: find ?? (async () => ({ to: alice.publicKey(), amount: 50_000_000n, server: 'https://far.example' })) },
    trace,
    rulebook: {
      admit: async () => { calls.push('admit'); return admit ? admit() : state; },
      record: async () => { calls.push('record'); return record?.(); },
    },
    // The note comes later, whenever the network took it.
    report: ({ status, ...more }) => (status === 'noted' ? notes.push(more) : calls.push(status)),
    note: (chain, by, one) => { assert.equal(by, key); return note(one); },
  });
  return { signer, calls, notes };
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

test('a refusal is written down with its deposit, and nobody waits for that', async () => {
  let write;
  const { signer, notes } = world({ note: () => new Promise((done) => { write = done; }) });
  await assert.rejects(signer.sign(payout('6').toXDR()), no('wrong-amount'));
  assert.deepEqual(notes, []);
  const { noting } = signer;
  write('ff');
  await noting;
  assert.deepEqual(notes, [{ code: 'wrong-amount', deposit: DEPOSIT, hash: 'ff' }]);
});

test('a note that fails changes nothing', async () => {
  for (const note of [() => { throw new Error('no money'); }, async () => { throw new Error('no answer'); }]) {
    const { signer, notes } = world({ note });
    await assert.rejects(signer.sign(payout('6').toXDR()), no('wrong-amount'));
    assert.equal((await signer.sign(payout().toXDR())).status, 'signed');
    assert.deepEqual(notes, []);
  }
});

test('the rulebook is asked only after the note is written, because both use one account', async () => {
  let write;
  const { signer, calls } = world({ note: () => new Promise((done) => { write = done; }) });
  await assert.rejects(signer.sign(payout('6').toXDR()), no('wrong-amount'));
  const good = signer.sign(payout().toXDR());
  await new Promise((done) => { setTimeout(done, 20); });
  assert.deepEqual(calls, ['refused']);
  write('ff');
  assert.equal((await good).status, 'signed');
  assert.deepEqual(calls, ['refused', 'admit', 'signed']);
});

test('many refusals at once make one note, so they cannot hold up a payout', async () => {
  let written = 0;
  const { signer } = world({ note: () => { written += 1; return new Promise(() => {}); } });
  for (let i = 0; i < 5; i++) await assert.rejects(signer.sign(payout('6').toXDR()), no('wrong-amount'));
  assert.equal(written, 1);
});

test('a stranger cannot make the co-signer pay for notes', async () => {
  const stranger = new TransactionBuilder(new Account(wallet.publicKey(), '1'), {
    fee: '100', networkPassphrase: Networks.TESTNET, memo: Memo.hash(DEPOSIT), timebounds: { minTime: 0, maxTime: NOW + 60 },
  }).addOperation(Operation.payment({ destination: alice.publicKey(), asset, amount: '5' })).build();
  stranger.sign(alice);
  const { signer } = world({ note: () => assert.fail('this costs money') });
  await assert.rejects(signer.sign('rubbish'), no('unreadable'));
  await assert.rejects(signer.sign(stranger.toXDR()), no('not-the-bridge'));
  assert.equal(signer.noting, undefined);
});

test('the note is one transaction that sets the code and deletes it again', async () => {
  const sent = [];
  const chain = { send: async (by, operations, { memo }) => { sent.push({ by, operations, memo }); return { hash: 'ff' }; } };
  assert.equal(await recordRefusal(chain, key, { deposit: DEPOSIT, code: 'wrong-amount' }), 'ff');
  await recordRefusal(chain, key, { code: 'no-deposit' });
  const [{ by, operations, memo }, second] = sent;
  assert.equal(by, key);
  assert.equal(Buffer.from(memo.value).toString('hex'), DEPOSIT);
  assert.equal(second.memo.type, 'hash');
  assert.notEqual(Buffer.from(second.memo.value).toString('hex'), DEPOSIT);
  const tx = operations.reduce((all, one) => all.addOperation(one), new TransactionBuilder(new Account(key.publicKey(), '1'), {
    fee: '100', networkPassphrase: Networks.TESTNET,
  })).setTimeout(30).build();
  assert.deepEqual(tx.operations.map(({ type, name, value }) => [type, name, value && Buffer.from(value).toString()]), [
    ['manageData', 'drawbridge:refused', 'wrong-amount'], ['manageData', 'drawbridge:refused', undefined],
  ]);
});

test('the audit reads the notes of the co-signer and nothing else', async () => {
  const transaction_attr = { memo_type: 'hash', memo: Buffer.from(DEPOSIT, 'hex').toString('base64') };
  const note = {
    type: 'manage_data', source_account: key.publicKey(), name: 'drawbridge:refused', value: btoa('wrong-amount'), created_at: 'now', transaction_hash: 'ff', transaction_attr,
  };
  const page = { records: [note, { ...note, value: '' }, { ...note, name: 'other' }, { ...note, source_account: alice.publicKey() }, { ...note, type: 'payment' }] };
  const query = new Proxy({}, { get: (_, name) => (name === 'call' ? async () => page : () => query) });
  const chain = { patiently: (ask) => ask(), horizon: { operations: () => query } };
  assert.deepEqual(await readRefusals(chain, key.publicKey()), [{ code: 'wrong-amount', deposit: DEPOSIT, at: 'now', hash: 'ff' }]);
});

/** What `trace` hears about one payout. */
async function traced(more, amount) {
  const steps = [];
  const { signer } = world({ ...more, trace: (one) => steps.push(one) });
  await signer.sign(payout(amount).toXDR()).catch(() => {});
  await signer.noting;
  return { steps, short: steps.map(({ check, state }) => `${check} ${state}`), of: (check, state) => steps.find((one) => one.check === check && one.state === state)?.detail };
}
const upTo = (n) => CHECKS.slice(0, n).flatMap((check) => [`${check} running`, `${check} passed`]);

test('the trace tells every check in order, and what was found', async () => {
  const { short, of } = await traced({ state: { name: 'Cleared', written: 'aa' } });
  assert.deepEqual(short, upTo(6));
  assert.deepEqual(of('deposit-found', 'passed'), {
    deposit: DEPOSIT, to: alice.publicKey(), amount: 50_000_000n, server: 'https://far.example',
  });
  assert.deepEqual(of('rulebook', 'passed'), { state: 'Cleared', hash: 'aa' });
  assert.equal(of('signed-or-refused', 'passed').status, 'signed');
});

test('after a refusal the trace skips the rest and names the note', async () => {
  const { short, steps } = await traced({}, '6');
  assert.deepEqual(short, [...upTo(3), 'amount running', 'amount failed', 'rulebook skipped', 'signed-or-refused failed', 'signed-or-refused failed']);
  assert.equal(steps.at(-2).detail.code, 'wrong-amount');
  assert.equal(steps.at(-1).detail.note, 'ff');
});

test('a missing deposit stops the trace there, with the server that was asked', async () => {
  const find = async () => { throw Object.assign(new No('no-such-deposit', 'None'), { server: 'https://far.example' }); };
  const { short, of } = await traced({ find });
  assert.deepEqual(short.slice(2, 7), ['deposit-found running', 'deposit-found failed', 'receiver skipped', 'amount skipped', 'rulebook skipped']);
  assert.equal(of('deposit-found', 'failed').server, 'https://far.example');
});

test('a held payout is neither signed nor refused', async () => {
  const { short, of } = await traced({ state: { name: 'Held', written: 'aa' } });
  assert.deepEqual(short.slice(-3), ['rulebook running', 'rulebook failed', 'signed-or-refused skipped']);
  assert.equal(of('rulebook', 'failed').hash, 'aa');
  assert.equal(of('signed-or-refused', 'skipped').status, 'held');
});

test('a server with a problem is traced as unknown and not as a refusal', async () => {
  const { short, of } = await traced({ find: async () => { throw new Error('busy'); } });
  assert.equal(short.at(-1), 'signed-or-refused skipped');
  assert.equal(of('signed-or-refused', 'skipped').status, 'unknown');
});

test('a trace that breaks changes no answer', async () => {
  const trace = () => { throw new Error('broken'); };
  assert.equal((await world({ trace }).signer.sign(payout().toXDR())).status, 'signed');
  await assert.rejects(world({ trace }).signer.sign(payout('6').toXDR()), no('wrong-amount'));
});
