import test from 'node:test';
import assert from 'node:assert/strict';
import { Chain, Refused, units } from './chain.mjs';
import { issuerPaths, leftOpen, parseAsset } from './issuer.mjs';
import { power, reach, whoSigns } from './signing.mjs';
import { explain } from './holds.mjs';

const key = (weight, name = 'K') => ({ kind: 'key', key: name, weight });
const facts = (account, more = {}) => ({
  account: account && { medium: 0, high: 0, signers: [], ...account },
  offers: [],
  allowances: { open: [], complete: true },
  ...more,
});
const states = (f) => Object.fromEntries(issuerPaths(f, 'T').map((p) => [p.id, p.state]));

test('a locked issuer has no way in', () => assert.deepEqual(leftOpen(issuerPaths(facts({}))), []));

test('a zero threshold still needs somebody', () => {
  assert.equal(states(facts({ signers: [key(1)] }))['issuer-keys'], 'open');
  assert.equal(states(facts({ medium: 0, high: 0 }))['issuer-keys'], 'closed');
});

test('keys that are too weak together are closed', () => {
  const weak = { medium: 3, high: 3, signers: [key(1), key(1)] };
  assert.equal(states(facts(weak))['issuer-keys'], 'closed');
  assert.equal(whoSigns({ ...weak, signers: [...weak.signers, key(1)] }), '3 of 3 keys together');
});

test('whoever can change the rules can print', () => {
  assert.equal(states(facts({ medium: 9, high: 1, signers: [key(1)] }))['issuer-keys'], 'open');
});

test('the fewest keys are counted from the strongest', () => {
  assert.equal(reach({ medium: 5, high: 5, signers: [key(1), key(4), key(1)] }).fewest, 2);
});

test('one-time signers are named, and a hidden transaction is never called safe', () => {
  const found = states(facts({ medium: 1, high: 1, signers: [{ kind: 'secret', weight: 1 }, { kind: 'approved', weight: 1 }] }));
  assert.equal(found['secret-word'], 'open');
  assert.equal(found['approved-transaction'], 'unknown');
});

test('a deleted issuer is open', () => assert.equal(states(facts(null))['deleted-issuer'], 'open'));

test('unseen allowances are not called closed', () => {
  const f = facts({}, { allowances: { open: [], complete: false, since: new Date(0) } });
  assert.equal(states(f).allowance, 'unknown');
});

test('an asset needs a code and an issuer', () => {
  assert.throws(() => parseAsset('SAFE'), /CODE:ISSUER/);
  assert.throws(() => parseAsset(undefined), /CODE:ISSUER/);
});

test('amounts are shown without losing digits', () => {
  assert.equal(units(10_000_000_000_000n), '1,000,000');
  assert.equal(units(12_345_678n), '1.2345678');
  assert.equal(units(1n), '0.0000001');
});

test('the contract\'s error number is kept', () => {
  assert.equal(new Refused('HostError: Error(Contract, #211)').code, 211);
  assert.equal(new Refused('other').code, undefined);
});

test('an account without ordinary keys is not always dead', () => {
  const locked = { medium: 1, high: 1, signers: [] };
  const only = (kind) => power({ ...locked, signers: [{ kind, key: 'x', weight: 1 }] });
  assert.equal(power(locked).state, 'closed');
  assert.equal(only('secret').state, 'open');
  assert.equal(only('message').state, 'open');
  assert.equal(only('approved').state, 'unknown');
  assert.equal(power({ ...locked, medium: 2, high: 2, signers: [{ kind: 'secret', key: 'x', weight: 1 }] }).state, 'closed');
});

test('an answer that we do not understand is never called released', () => {
  const hold = { amount: 10_000_000n, state: ['Waiting'] };
  assert.equal(explain({ ...hold, outlook: undefined }, { code: 'X' }).state, 'asks');
  assert.equal(explain({ ...hold, outlook: ['Else'] }, { code: 'X' }).state, 'asks');
  assert.equal(explain({ ...hold, outlook: ['Released'] }, { code: 'X' }).state, 'done');
});

test('a server with a problem is not the network saying no', async () => {
  const chain = new Chain('testnet');
  chain.patiently = (question) => question();
  const answer = (error) => { chain.servers = [{ simulateTransaction: async () => ({ error }) }]; };
  answer('HostError: Error(Contract, #7)');
  await assert.rejects(chain.dryRun(), { name: 'Refused', code: 7 });
  answer('internal error: database is busy');
  await assert.rejects(chain.dryRun(), { name: 'Error' });
});
