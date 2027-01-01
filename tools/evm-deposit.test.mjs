import assert from 'node:assert/strict';
import { createPublicKey, createECDH, createHash, verify } from 'node:crypto';
import { test } from 'node:test';
import { fromHex, toHex } from '../cosigner/bytes.mjs';
import { addressOf, rlp, sign, transfer } from './evm-deposit.mjs';

const one = fromHex('1'.padStart(64, '0'));

test('the address of a key is the one that Ethereum gives it', () => {
  assert.equal(addressOf(one), '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf');
  assert.equal(addressOf(fromHex('2'.padStart(64, '0'))), '0x2b5ad5c4795c026514f8317c7a215e218dccd6cf');
});

test('lists and texts become the bytes of the Ethereum documentation', () => {
  const text = (words) => Buffer.from(words);
  assert.equal(toHex(rlp(text('dog'))), '83646f67');
  assert.equal(toHex(rlp([text('cat'), text('dog')])), 'c88363617483646f67');
  assert.equal(toHex(rlp(text(''))), '80');
  assert.equal(toHex(rlp(text('Lorem ipsum dolor sit amet, consectetur adipisicing elit'))).slice(0, 6), 'b8384c');
});

test('OpenSSL accepts the signatures', () => {
  const curve = createECDH('secp256k1');
  curve.generateKeys();
  const key = curve.getPublicKey();
  const url = (bytes) => Buffer.from(bytes).toString('base64url');
  const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'secp256k1', x: url(key.subarray(1, 33)), y: url(key.subarray(33)) } });
  for (let i = 0; i < 30; i++) {
    const message = Buffer.from(`message ${i}`);
    const { r, s } = sign(createHash('sha256').update(message).digest(), curve.getPrivateKey());
    const signature = Buffer.from([r, s].map((n) => n.toString(16).padStart(64, '0')).join(''), 'hex');
    assert.ok(verify('sha256', message, { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature));
  }
});

test('a transfer names Base Sepolia, so it counts nowhere else', () => {
  const { raw, hash } = transfer({
    nonce: 0n, tip: 1n, fee: 2n, gas: 21_000n, to: `0x${'11'.repeat(20)}`, value: 5n, data: new Uint8Array(32),
  }, one);
  assert.match(raw, /^0x02f8..83014a34/);
  assert.match(hash, /^0x[0-9a-f]{64}$/);
});
