import test from 'node:test';
import assert from 'node:assert/strict';
import { Refused, units } from './chain.mjs';
import { parseAsset, waysIn } from './issuer.mjs';

const nothing = { signers: [], offers: [], allowances: [] };

test('a locked issuer has no way in', () => assert.deepEqual(waysIn(nothing), []));

test('each leftover is named', () => {
  const ways = waysIn({
    signers: [
      { key: 'GA', type: 'ed25519_public_key', weight: 1, master: true },
      { key: 'XH', type: 'sha256_hash', weight: 1, master: false },
    ],
    offers: [{ id: '7', amount: '10.0' }],
    allowances: [{ spender: 'GB', amount: 5n }],
  });
  assert.equal(ways.length, 4);
  assert.match(ways[1], /sha256_hash XH/);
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
