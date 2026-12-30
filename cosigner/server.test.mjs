import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { No } from './policy.mjs';
import { fromSettings, serve } from './server.mjs';

const answers = {
  good: () => ({ status: 'signed', envelope: 'AAAA' }),
  large: () => ({ status: 'held' }),
  bad: () => { throw new No('no-such-deposit', 'There is no deposit behind this payout'); },
  broken: () => { throw new Error('secret detail'); },
};
const server = serve({
  wallet: 'G', rulebook: { contract: 'C' }, key: Keypair.random(), sign: async (envelope) => answers[envelope](),
});
await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
after(() => server.close());
const url = `http://127.0.0.1:${server.address().port}`;
const send = async (body) => {
  const answer = await fetch(`${url}/payouts`, { method: 'POST', body });
  return [answer.status, await answer.json()];
};

test('says yes, wait and no in a way that programs understand', async () => {
  assert.equal((await send('{"envelope":"good"}'))[0], 200);
  assert.equal((await send('{"envelope":"large"}'))[0], 202);
  const [status, { code }] = await send('{"envelope":"bad"}');
  assert.deepEqual([status, code], [403, 'no-such-deposit']);
});

test('a failed check never signs and tells nothing about the inside', async (t) => {
  t.mock.method(console, 'error', () => {});
  const [status, body] = await send('{"envelope":"broken"}');
  assert.equal(status, 503);
  assert.doesNotMatch(JSON.stringify(body), /secret/);
});

test('refuses rubbish and very long messages', async () => {
  for (const body of ['', 'null', '[]', '{"envelope":5}', `{"envelope":"${'A'.repeat(9_000)}"}`]) {
    assert.equal((await send(body))[0], 400);
  }
  assert.equal((await fetch(`${url}/other`)).status, 404);
});

test('does not run on mainnet', async () => {
  await assert.rejects(fromSettings({ network: 'mainnet' }, Keypair.random()), /test networks only/);
});
