// npm run test:setup     Runs on testnet, under a minute. Each of these setups
// once ended with a locked issuer and nobody, or the wrong person, in charge.
// Now each is refused before the first transaction of the lock.
import assert from 'node:assert/strict';
import { Asset, Operation } from '@stellar/stellar-sdk';
import { Chain, UNIT } from './chain.mjs';
import { deployAsset, upload } from './deployment.mjs';
import { setup } from './setup.mjs';

const chain = new Chain('testnet');
const [payer, stranger, one, two] = await Promise.all([1, 2, 3, 4].map(() => chain.newAccount()));
await upload(chain, payer, 'drawbridge');
const bridge = await chain.deploy(payer, await upload(chain, payer, 'demo_bridge'));

async function world() {
  const issuer = await chain.newAccount();
  const asset = new Asset('TRAP', issuer.publicKey());
  await deployAsset(chain, issuer, asset);
  const good = {
    payer: issuer, key: issuer, asset, owner: payer.publicKey(), guardians: [one.publicKey(), two.publicKey()], bridges: [{ bridge, limit: UNIT }],
  };
  return { issuer, asset, good };
}

const cases = {
  'the issuer as owner': async ({ issuer, good }) => [
    { ...good, owner: issuer.publicKey() }, /issuer is locked for good/],
  'the issuer as guardian': async ({ issuer, good }) => [
    { ...good, guardians: [one.publicKey(), issuer.publicKey()] }, /issuer is locked for good/],
  'an owner that nobody can sign for': async ({ good }) => {
    const dead = await chain.newAccount();
    await chain.send(dead, Operation.setOptions({ masterWeight: 0 }));
    return [{ ...good, owner: dead.publicKey() }, /Nobody can sign for/];
  },
  'a key that can start the lock but not finish it': async ({ issuer, good }) => {
    await chain.send(issuer, Operation.setOptions({ medThreshold: 1, highThreshold: 2, masterWeight: 1 }));
    return [good, /Locking needs keys with a weight of 2/];
  },
  'a Drawbridge that somebody else runs': async ({ good }) => {
    let drawbridge;
    await setup(chain, {
      ...good, payer: stranger, key: stranger, owner: stranger.publicKey(), report: (r) => { drawbridge ??= r.drawbridge; },
    }).catch(() => {});
    return [{ ...good, drawbridge }, /The owner of that Drawbridge is/];
  },
};
const results = await Promise.allSettled(Object.entries(cases).map(async ([name, prepare]) => {
  const w = await world();
  const [settings, reason] = await prepare(w);
  await assert.rejects(setup(chain, settings), reason);
  const { signers } = await chain.horizon.loadAccount(w.issuer.publicKey());
  assert.ok(signers.some((s) => s.weight > 0), 'the issuer was locked');
  assert.equal(await chain.read(w.asset.contractId(chain.network.passphrase), 'admin'), w.issuer.publicKey());
  console.log(`refused  ${name}`);
}));
for (const [i, r] of results.entries()) {
  if (r.status === 'rejected') { console.log(`WRONG    ${Object.keys(cases)[i]}: ${r.reason.message}`); process.exitCode = 1; }
}
