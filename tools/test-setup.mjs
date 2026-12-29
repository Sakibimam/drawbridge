// npm run test:setup     Runs on testnet, about a minute. The setups in `cases`
// have to be refused before the issuer is locked, because most of them once ended
// with nobody, or the wrong person, in charge. Those in `good` have to work.
import assert from 'node:assert/strict';
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk';
import { Chain, UNIT, arg } from './chain.mjs';
import { deployAsset, upload } from './deployment.mjs';
import { CODE, drawbridgeArgs, setup } from './setup.mjs';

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
  'another asset of the issuer that nobody mentioned': async ({ issuer, good }) => {
    const other = new Asset('OTHER', issuer.publicKey());
    await chain.send(stranger, Operation.changeTrust({ asset: other }));
    return [good, /also made OTHER/];
  },
  'an owner contract that does not exist': async ({ good }) => [
    { ...good, owner: new Asset('NEVER', payer.publicKey()).contractId(chain.network.passphrase) }, /not a live contract/],
  'a guardian that does not exist': async ({ good }) => [
    { ...good, guardians: [one.publicKey(), Keypair.random().publicKey()] }, /does not exist/],
  'the same guardian twice': async ({ good }) => [
    { ...good, guardians: [one.publicKey(), one.publicKey()] }, /have to be different/],
  'a Drawbridge that counts per hour': async ({ issuer, good }) => {
    let drawbridge;
    await setup(chain, { ...good, window: 3600, report: (news) => { drawbridge ??= news.drawbridge; if (drawbridge) throw new Error('stop'); } }).catch(() => {});
    assert.ok(drawbridge && issuer);
    return [{ ...good, drawbridge }, /counts per 3600 seconds/];
  },
  'a Drawbridge that somebody else runs': async ({ good }) => {
    const token = good.asset.contractId(chain.network.passphrase);
    const thief = await chain.newAccount();
    const drawbridge = await chain.deploy(thief, CODE, drawbridgeArgs({ ...good, token, owner: thief.publicKey() }));
    return [{ ...good, drawbridge }, /The owner of that Drawbridge is/];
  },
};

/** These have to end with a locked issuer and nothing open. */
const good = {
  'an issuer that needs two keys': async ({ issuer, good: settings }) => {
    const second = Keypair.random();
    await chain.send(issuer, Operation.setOptions({
      signer: { ed25519PublicKey: second.publicKey(), weight: 1 }, lowThreshold: 2, medThreshold: 2, highThreshold: 2,
    }));
    return { ...settings, key: [issuer, second], payer: await chain.newAccount() };
  },
  'a sale of another asset': async ({ issuer, good: settings }) => {
    await chain.send(issuer, Operation.manageSellOffer({
      selling: new Asset('OTHER', issuer.publicKey()), buying: Asset.native(), amount: '5', price: '1',
    }));
    return { ...settings, acceptOthers: true };
  },
  'a forged mint while the setup was broken off': async ({ asset, good: settings }) => {
    let drawbridge;
    await setup(chain, { ...settings, report: (news) => { drawbridge ??= news.drawbridge; if (/only admin/.test(news.step)) throw new Error('stop'); } }).catch(() => {});
    const token = asset.contractId(chain.network.passphrase);
    await chain.call(two, bridge, 'forge', arg.address(token), arg.address(two.publicKey()), arg.i128(5n * UNIT));
    return { ...settings, drawbridge };
  },
};
const works = Object.entries(good).map(async ([name, prepare]) => {
  const w = await world();
  const { result } = await setup(chain, await prepare(w));
  const { signers } = await chain.horizon.loadAccount(w.issuer.publicKey());
  const { records } = await chain.horizon.offers().seller(w.issuer.publicKey()).call();
  assert.ok(signers.every((s) => s.weight === 0) && !records.length && !result.counts.open && !result.counts.unknown);
  console.log(`closed   ${name}`);
});

const results = await Promise.allSettled([...works, ...Object.entries(cases).map(async ([name, prepare]) => {
  const w = await world();
  const [settings, reason] = await prepare(w);
  await assert.rejects(setup(chain, settings), reason);
  const { signers } = await chain.horizon.loadAccount(w.issuer.publicKey());
  assert.ok(signers.some((s) => s.weight > 0), 'the issuer was locked');
  assert.equal(await chain.read(w.asset.contractId(chain.network.passphrase), 'admin'), w.issuer.publicKey());
  console.log(`refused  ${name}`);
})]);
for (const [i, r] of results.entries()) {
  if (r.status === 'rejected') { console.log(`WRONG    ${[...Object.keys(good), ...Object.keys(cases)][i]}: ${r.reason.message}`); process.exitCode = 1; }
}
