import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { toHex } from './bytes.mjs';
import { compare } from './deposits.mjs';
import { EvmDeposits } from './evm.mjs';

const VAULT = `0x${'Ab'.repeat(20)}`;
const SENDER = `0x${'12'.repeat(20)}`;
const HASH = 'ef'.repeat(32);
const BLOCK = `0x${'34'.repeat(32)}`;
const alice = Keypair.random();
const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

const hex = (number) => `0x${number.toString(16)}`;
const goodTx = {
  hash: `0x${HASH}`, from: SENDER, to: VAULT.toLowerCase(), value: hex(10n ** 15n), input: `0x${toHex(alice.rawPublicKey())}`, blockHash: BLOCK,
};
const goodReceipt = { status: '0x1', blockNumber: hex(100), blockHash: BLOCK };

/** Asks about HASH in a world where the server gives these answers. */
function found({ tx = {}, receipt = {}, head = 102, raw = {}, asked = [] } = {}) {
  const answers = {
    eth_getTransactionByHash: { result: tx && { ...goodTx, ...tx } },
    eth_getTransactionReceipt: { result: receipt && { ...goodReceipt, ...receipt } },
    eth_blockNumber: { result: hex(head) },
    ...raw,
  };
  globalThis.fetch = async (url, { method, body }) => {
    const question = JSON.parse(body);
    asked.push([url, method, question.method, ...question.params]);
    const answer = answers[question.method];
    if (answer instanceof Error) throw answer;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: question.id, ...answer }), { status: answer.http ?? 200 });
  };
  return new EvmDeposits({ rpc: 'https://rpc.example', vault: VAULT, weiPerStroop: 10_000_000n }).find(HASH);
}
const refused = (promise, code) => assert.rejects(promise, { name: 'No', code });

test('reads who gets how much', async () => {
  const asked = [];
  assert.deepEqual(await found({ asked }), { to: alice.publicKey(), amount: 100_000_000n, from: SENDER, confirmations: 3, server: 'https://rpc.example' });
  assert.deepEqual(asked, [
    ['https://rpc.example', 'POST', 'eth_getTransactionByHash', `0x${HASH}`],
    ['https://rpc.example', 'POST', 'eth_getTransactionReceipt', `0x${HASH}`],
    ['https://rpc.example', 'POST', 'eth_blockNumber'],
  ]);
});

test('refuses what is no deposit', async () => {
  await refused(found({ tx: null, receipt: null }), 'no-such-deposit');
  await assert.rejects(found({ tx: { to: SENDER } }), { name: 'No', code: 'no-such-deposit', server: 'https://rpc.example' });
  await refused(found({ tx: { to: null } }), 'no-such-deposit');
  await refused(found({ tx: { from: VAULT } }), 'no-such-deposit');
  await refused(new EvmDeposits({ rpc: '', vault: VAULT, weiPerStroop: 1 }).find('00'), 'no-such-deposit');
});

test('refuses a deposit that failed', () => refused(found({ receipt: { status: '0x0' } }), 'failed-deposit'));

test('refuses a deposit until it has three confirmations', async () => {
  await refused(found({ head: 101 }), 'not-final');
  await refused(found({ head: 99 }), 'not-final');
  await refused(found({ receipt: null }), 'not-final');
  await refused(found({ tx: { blockHash: null }, receipt: null }), 'not-final');
  await refused(found({ receipt: { blockHash: `0x${'56'.repeat(32)}` } }), 'not-final');
});

test('refuses a deposit that does not name exactly one receiver', async () => {
  for (const input of ['0x', undefined, goodTx.input.slice(0, -2), `${goodTx.input}00`, `0x${'zz'.repeat(32)}`]) {
    await refused(found({ tx: { input } }), 'no-receiver');
  }
});

test('refuses an amount that is nothing or would have to be rounded', async () => {
  await refused(found({ tx: { value: '0x0' } }), 'wrong-amount');
  await refused(found({ tx: { value: hex(10n ** 15n + 1n) } }), 'wrong-amount');
});

test('a payout for another amount or another receiver is refused, as with every deposit', async () => {
  const deposit = await found();
  assert.throws(() => compare({ ...deposit, amount: deposit.amount + 1n }, deposit), { code: 'wrong-amount' });
  assert.throws(() => compare({ ...deposit, to: Keypair.random().publicKey() }, deposit), { code: 'wrong-receiver' });
});

test('a server with a problem is an error and never "no deposit"', async () => {
  const method = 'eth_getTransactionByHash';
  for (const problem of [
    { http: 503, result: null }, { error: { code: -32_005, message: 'too many questions' } }, {}, new Error('offline'),
  ]) {
    await assert.rejects(found({ raw: { [method]: problem } }), (error) => error.name !== 'No');
  }
  await assert.rejects(found({ tx: { hash: `0x${'77'.repeat(32)}` } }), (error) => error.name !== 'No');
});

test('settings that protect nothing are refused', () => {
  const good = { rpc: '', vault: VAULT, weiPerStroop: 1 };
  for (const bad of [{ vault: 'GABC' }, { vault: undefined }, { weiPerStroop: 0 }, { confirmations: 0 }]) {
    assert.throws(() => new EvmDeposits({ ...good, ...bad }));
  }
});
