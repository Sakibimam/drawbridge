// npm run test:setup [-- words]     Runs on testnet, some minutes. With words, only
// the setups whose name has them. The setups in `cases`
// have to be refused before the issuer is locked, because most of them once ended
// with nobody, or the wrong person, in charge. Those in `good` have to work.
import assert from 'node:assert/strict';
import { Asset, Contract, Keypair, Operation } from '@stellar/stellar-sdk';
import { Chain, UNIT, arg } from './chain.mjs';
import { deployAsset, hashOf, upload } from './deployment.mjs';
import { create, drawbridgeArgs, setup } from './setup.mjs';

const chain = new Chain('testnet');
const [payer, stranger, one, two] = await Promise.all([1, 2, 3, 4].map(() => chain.newAccount()));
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

/** Does something else right after the Drawbridge was created. */
function interrupted(meanwhile) {
  const other = Object.create(chain);
  other.deployed = false;
  other.send = async (...request) => {
    const answer = await chain.send(...request);
    if (!other.deployed && typeof answer.value === 'string') {
      other.deployed = true;
      await meanwhile();
    }
    return answer;
  };
  return other;
}

/** These are refused after the setup took over, so it has to give the keys back. */
const undone = {
  'an admin that only promises to hand over': async ({ asset, good }) => [asset, { ...good, handOver: () => chain.send(stranger, Operation.bumpSequence({ bumpTo: '0' })) }],
  'somebody else becomes the admin meanwhile': async ({ asset, good }) => [asset, good],
  'somebody else becomes the admin of another asset meanwhile': async ({ issuer, good }) => {
    const other = new Asset('OTHER', issuer.publicKey());
    await deployAsset(chain, issuer, other);
    return [other, { ...good, acceptOthers: true }];
  },
};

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
    await chain.send(issuer, Operation.payment({ asset: other, destination: stranger.publicKey(), amount: '1' }));
    return [good, /also made OTHER/];
  },
  'another asset that is only on sale': async ({ issuer, good }) => {
    await chain.send(issuer, Operation.manageSellOffer({
      selling: new Asset('OTHER', issuer.publicKey()), buying: Asset.native(), amount: '5', price: '1',
    }));
    return [good, /also made OTHER/];
  },
  'a key that is too weak for the low threshold': async ({ issuer, good }) => {
    await chain.send(issuer, Operation.setOptions({ lowThreshold: 5 }));
    return [good, /Locking needs keys with a weight of 5/];
  },
  'one key for the owner and a guardian': async ({ good }) => {
    const same = await chain.newAccount();
    await chain.send(same, Operation.setOptions({ signer: { ed25519PublicKey: one.publicKey(), weight: 1 } }));
    return [{ ...good, owner: same.publicKey() }, /The same key can sign for/];
  },
  'an owner contract that is no wallet': async ({ good }) => [
    { ...good, owner: await chain.deploy(await chain.newAccount(), hashOf('demo_bridge')) }, /no contract wallet/],
  'real code that the foundry did not create': async ({ good }) => {
    const token = good.asset.contractId(chain.network.passphrase);
    const drawbridge = await chain.deploy(await chain.newAccount(), hashOf('drawbridge'), drawbridgeArgs({ ...good, token }));
    return [{ ...good, drawbridge }, /not created by the foundry/];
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
    const { id: drawbridge } = await create(chain, thief, { ...good, token, owner: thief.publicKey() });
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
  'two keys with a high medium threshold': async ({ issuer, good: settings }) => {
    const second = Keypair.random();
    await chain.send(issuer, Operation.setOptions({
      signer: { ed25519PublicKey: second.publicKey(), weight: 1 }, lowThreshold: 1, medThreshold: 2, highThreshold: 1,
    }));
    return { ...settings, key: [issuer, second], payer: await chain.newAccount() };
  },
  'a sale of another asset': async ({ issuer, good: settings }) => {
    await chain.send(issuer, Operation.manageSellOffer({
      selling: new Asset('OTHER', issuer.publicKey()), buying: Asset.native(), amount: '5', price: '1',
    }));
    return { ...settings, acceptOthers: true };
  },
  // A program with the issuer's own key goes on selling until nobody lets it.
  'a program that keeps selling': async ({ issuer, asset, good: settings }) => {
    const [bot, account] = await Promise.all([chain.newAccount(), chain.newAccount()]);
    const sell = () => chain.send([bot, issuer], Operation.manageSellOffer({
      source: issuer.publicKey(), selling: asset, buying: Asset.native(), amount: '5', price: '1',
    }), { source: bot.publicKey() });
    await sell();
    (async () => { for (;;) await sell(); })().catch(() => {});
    return { ...settings, payer: account };
  },
  // The setup removes the keys that it read. These come a moment later.
  'keys that a program keeps adding': async ({ issuer, good: settings }) => {
    const bots = await Promise.all([1, 2, 3].map(() => chain.newAccount()));
    const payer = await chain.newAccount();
    const add = (bot) => chain.send([bot, issuer], Operation.setOptions({
      source: issuer.publicKey(), signer: { ed25519PublicKey: Keypair.random().publicKey(), weight: 1 },
    }), { source: bot.publicKey() });
    return {
      ...settings,
      payer,
      report: ({ drawbridge }) => { if (drawbridge) bots.forEach(async (bot) => { try { for (;;) await add(bot); } catch { /* it lost its power */ } }); },
    };
  },
  // More contracts than one question to the server can name.
  'a permission for the last of 31 assets': async ({ issuer, good: settings }) => {
    const { sequence } = await chain.latest();
    const others = Array.from({ length: 30 }, (_, i) => `N${i}`).map((code) => new Asset(code, issuer.publicKey()));
    await chain.send(await chain.newAccount(), others.map((other) => Operation.changeTrust({ asset: other })));
    await chain.send(issuer, new Contract(await deployAsset(chain, issuer, others[29])).call('approve',
      arg.address(issuer.publicKey()), arg.address(two.publicKey()), arg.i128(5n * UNIT), arg.u32(sequence + 5000)));
    let taken = 0;
    return { ...settings, report: ({ step }) => { taken += /permission/.test(step); if (/locked/.test(step)) assert.equal(taken, 1); } };
  },
  // Right after the setup looked, somebody adds a key, a sale and a permission.
  'changes between the look and the lock': async ({ issuer, asset, good: settings }) => {
    const { sequence } = await chain.latest();
    const meanwhile = async () => {
      await chain.send(issuer, [
        Operation.setOptions({ signer: { ed25519PublicKey: Keypair.random().publicKey(), weight: 1 } }),
        Operation.manageSellOffer({ selling: new Asset('OTHER', issuer.publicKey()), buying: Asset.native(), amount: '5', price: '1' }),
      ]);
      await chain.send(issuer, new Contract(asset.contractId(chain.network.passphrase)).call('approve',
        arg.address(issuer.publicKey()), arg.address(two.publicKey()), arg.i128(5n * UNIT), arg.u32(sequence + 5000)));
    };
    return { ...settings, acceptOthers: true, chain: interrupted(meanwhile) };
  },
  'more sales than fit into one transaction': async ({ issuer, asset, good: settings }) => {
    const sell = () => Operation.manageSellOffer({ selling: asset, buying: Asset.native(), amount: '5', price: '1' });
    await chain.send(issuer, Array.from({ length: 99 }, sell));
    return { ...settings, chain: interrupted(() => chain.send(issuer, [sell(), sell()])) };
  },
  'a trust line that a stranger opened': async ({ issuer, good: settings }) => {
    await chain.send(await chain.newAccount(), Operation.changeTrust({ asset: new Asset('SCAM', issuer.publicKey()) }));
    return { ...settings, key: [issuer, issuer] };
  },
  'a forged mint while the setup was broken off': async ({ asset, good: settings }) => {
    let drawbridge;
    await setup(chain, { ...settings, report: (news) => { drawbridge ??= news.drawbridge; if (/only admin/.test(news.step)) throw new Error('stop'); } }).catch(() => {});
    const token = asset.contractId(chain.network.passphrase);
    await chain.call(two, bridge, 'forge', arg.address(token), arg.address(two.publicKey()), arg.i128(5n * UNIT));
    return { ...settings, drawbridge };
  },
};
const only = process.argv.slice(2).join(' ');
const chosen = (all) => Object.entries(all).filter(([name]) => name.includes(only));
const works = chosen(good).map(async ([name, prepare]) => {
  const w = await world();
  const { chain: through = chain, ...settings } = await prepare(w);
  const { result } = await setup(through, settings);
  const { signers } = await chain.horizon.loadAccount(w.issuer.publicKey());
  const { records } = await chain.horizon.offers().seller(w.issuer.publicKey()).call();
  assert.ok(signers.every((s) => s.weight === 0) && !records.length && !result.counts.open && !result.counts.unknown);
  console.log(`closed   ${name}`);
});

const undoing = chosen(undone).map(async ([name, prepare]) => {
  const w = await world();
  const second = Keypair.random();
  await chain.send(w.issuer, Operation.setOptions({ signer: { ed25519PublicKey: second.publicKey(), weight: 1 } }));
  const [asset, settings] = await prepare(w);
  const through = interrupted(() => chain.call(w.issuer, asset.contractId(chain.network.passphrase), 'set_admin', arg.address(stranger.publicKey())));
  await assert.rejects(setup(through, settings), /the issuer has its keys back/);
  const { signers } = await chain.horizon.loadAccount(w.issuer.publicKey());
  assert.deepEqual(signers.map((s) => [s.key, s.weight]).sort(), [[w.issuer.publicKey(), 1], [second.publicKey(), 1]].sort());
  console.log(`undone   ${name}`);
});

const results = await Promise.allSettled([...works, ...undoing, ...chosen(cases).map(async ([name, prepare]) => {
  const w = await world();
  const [settings, reason] = await prepare(w);
  await assert.rejects(setup(chain, settings), reason);
  const { signers } = await chain.horizon.loadAccount(w.issuer.publicKey());
  assert.ok(signers.some((s) => s.weight > 0), 'the issuer was locked');
  assert.equal(await chain.read(w.asset.contractId(chain.network.passphrase), 'admin'), w.issuer.publicKey());
  console.log(`refused  ${name}`);
})]);
for (const [i, r] of results.entries()) {
  if (r.status === 'rejected') { console.log(`WRONG    ${[...chosen(good), ...chosen(undone), ...chosen(cases)][i][0]}: ${r.reason.message}`); process.exitCode = 1; }
}
