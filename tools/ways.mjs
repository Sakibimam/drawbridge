// npm run ways     On testnet, about a minute.
// Every way we know to create units of an asset whose main key is locked. Each
// one gets its own asset, is set up, locked and then really used by a thief.
// Then the ways that look dangerous and are not.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  Asset, Keypair, Operation, StrKey, TransactionBuilder, authorizeEntry,
} from '@stellar/stellar-sdk';
import { Chain, UNIT, arg } from './chain.mjs';
import { deployAsset, hashOf, upload } from './deployment.mjs';

const chain = new Chain('testnet');
const lockMain = Operation.setOptions({ masterWeight: 0 });
const sha256 = (bytes) => createHash('sha256').update(bytes).digest();

async function world(name) {
  const [issuer, thief] = await Promise.all([chain.newAccount(), chain.newAccount()]);
  const asset = new Asset('PRINT', issuer.publicKey());
  const w = {
    issuer, thief, asset, name,
    async contract() {
      w.token = await deployAsset(chain, thief, asset);
      return w.token;
    },
    pay: (amount = '1') => Operation.payment({ destination: thief.publicKey(), asset, amount }),
    /** A transaction of the issuer, signed however the thief can. */
    async asIssuer(operations, sign) {
      const source = await chain.rpc.getAccount(issuer.publicKey());
      const tx = build(source, operations);
      sign(tx);
      return (await chain.horizon.submitTransaction(tx)).hash;
    },
    async held() {
      const account = await chain.horizon.loadAccount(thief.publicKey());
      const line = account.balances.find((b) => b.asset_issuer === issuer.publicKey());
      return line ? BigInt(line.balance.replace('.', '')) : 0n;
    },
  };
  await chain.send(thief, Operation.changeTrust({ asset }));
  return w;
}

const build = (source, operations) => {
  const builder = new TransactionBuilder(source, { fee: '100000', networkPassphrase: chain.network.passphrase });
  [operations].flat().forEach((operation) => builder.addOperation(operation));
  return builder.setTimeout(600).build();
};

/**
 * Each returns the hash of the transaction that created units. With `w.leave`
 * it stops just before, so that the checker has an unused trap to find.
 */
const ways = {
  'second-key': async (w) => {
    const other = Keypair.random();
    await chain.send(w.issuer, [Operation.setOptions({ signer: { ed25519PublicKey: other.publicKey(), weight: 1 } }), lockMain]);
    return w.asIssuer(w.pay(), (tx) => tx.sign(other));
  },
  'weak-keys-together': async (w) => {
    const [a, b] = [Keypair.random(), Keypair.random()];
    await chain.send(w.issuer, [a, b].map((k) => Operation.setOptions({ signer: { ed25519PublicKey: k.publicKey(), weight: 1 } }))
      .concat(Operation.setOptions({ masterWeight: 0, medThreshold: 2, highThreshold: 2 })));
    return w.asIssuer(w.pay(), (tx) => tx.sign(a, b));
  },
  'rule-changer': async (w) => {
    // Too weak to pay, strong enough to change the rules, which is enough.
    const other = Keypair.random();
    await chain.send(w.issuer, [Operation.setOptions({ signer: { ed25519PublicKey: other.publicKey(), weight: 1 } }),
      Operation.setOptions({ masterWeight: 0, medThreshold: 2, highThreshold: 1 })]);
    await assertRefused(() => w.asIssuer(w.pay(), (tx) => tx.sign(other)));
    await w.asIssuer(Operation.setOptions({ medThreshold: 1 }), (tx) => tx.sign(other));
    return w.asIssuer(w.pay(), (tx) => tx.sign(other));
  },
  'secret-word': async (w) => {
    const secret = randomBytes(32);
    await chain.send(w.issuer, [Operation.setOptions({ signer: { sha256Hash: sha256(secret), weight: 1 } }), lockMain]);
    return w.asIssuer(w.pay(), (tx) => tx.signHashX(secret));
  },
  'approved-transaction': async (w) => {
    const source = await chain.rpc.getAccount(w.issuer.publicKey());
    source.incrementSequenceNumber(); // the transaction that adds the signer comes first
    const later = build(source, w.pay());
    await chain.send(w.issuer, [Operation.setOptions({ signer: { preAuthTx: later.hash(), weight: 1 } }), lockMain]);
    if (w.leave) return undefined;
    return (await chain.horizon.submitTransaction(later)).hash;
  },
  'signed-message': async (w) => {
    const other = Keypair.random();
    const message = randomBytes(32);
    const key = StrKey.encodeSignedPayload(Buffer.concat([other.rawPublicKey(), Buffer.from([0, 0, 0, 32]), message]));
    await chain.send(w.issuer, [Operation.setOptions({ signer: { ed25519SignedPayload: key, weight: 1 } }), lockMain]);
    return w.asIssuer(w.pay(), (tx) => tx.addDecoratedSignature(other.signPayloadDecorated(message)));
  },
  'open-offer': async (w) => {
    await chain.send(w.issuer, [Operation.manageSellOffer({ selling: w.asset, buying: Asset.native(), amount: '1000000', price: '0.0000001', offerId: 0 }), lockMain]);
    return (await chain.send(w.thief, Operation.manageBuyOffer({ selling: Asset.native(), buying: w.asset, buyAmount: '1', price: '0.0000001', offerId: 0 }))).hash;
  },
  allowance: async (w) => {
    await w.contract();
    const { sequence } = await chain.rpc.getLatestLedger();
    await chain.call(w.issuer, w.token, 'approve', arg.address(w.issuer.publicKey()), arg.address(w.thief.publicKey()), arg.i128(UNIT), arg.u32(sequence + 2_000_000));
    await chain.send(w.issuer, lockMain);
    if (w.leave) return undefined;
    return (await chain.call(w.thief, w.token, 'transfer_from', arg.address(w.thief.publicKey()), arg.address(w.issuer.publicKey()), arg.address(w.thief.publicKey()), arg.i128(UNIT))).hash;
  },
  'admin-account': async (w) => {
    await w.contract();
    await chain.call(w.issuer, w.token, 'set_admin', arg.address(w.thief.publicKey()));
    await chain.send(w.issuer, lockMain);
    return (await chain.call(w.thief, w.token, 'mint', arg.address(w.thief.publicKey()), arg.i128(UNIT))).hash;
  },
  'admin-contract': async (w) => {
    await w.contract();
    const admin = await chain.deploy(w.thief, hashOf('demo_minter'));
    await chain.call(w.issuer, w.token, 'set_admin', arg.address(admin));
    await chain.send(w.issuer, lockMain);
    return (await chain.call(w.thief, admin, 'print', arg.address(w.token), arg.address(w.thief.publicKey()), arg.i128(UNIT))).hash;
  },
  'replaced-code': async (w) => {
    await w.contract();
    const admin = await chain.deploy(w.thief, hashOf('demo_upgradable'), [arg.address(w.thief.publicKey())]);
    await chain.call(w.issuer, w.token, 'set_admin', arg.address(admin));
    await chain.send(w.issuer, lockMain);
    if (w.leave) return undefined;
    await chain.call(w.thief, admin, 'upgrade', arg.bytes(hashOf('demo_minter')));
    return (await chain.call(w.thief, admin, 'print', arg.address(w.token), arg.address(w.thief.publicKey()), arg.i128(UNIT))).hash;
  },
  'deleted-issuer': async (w) => {
    // Nobody can sign for an account that is gone, until somebody makes it again.
    await chain.send(w.issuer, Operation.accountMerge({ destination: w.thief.publicKey() }));
    if (w.leave) return undefined;
    await chain.send(w.thief, Operation.createAccount({ destination: w.issuer.publicKey(), startingBalance: '5' }));
    return (await chain.send(w.issuer, w.pay())).hash;
  },
};

/** Look dangerous, create nothing. Each throws if units appear. */
const harmless = {
  'a payment that the main key signed before the lock': async (w) => {
    const source = await chain.rpc.getAccount(w.issuer.publicKey());
    source.incrementSequenceNumber();
    const early = build(source, w.pay());
    early.sign(w.issuer);
    await chain.send(w.issuer, lockMain);
    await assertRefused(() => chain.horizon.submitTransaction(early));
  },
  'a contract permission that the main key signed before the lock': async (w) => {
    await w.contract();
    const call = Operation.invokeContractFunction({ contract: w.token, function: 'mint', args: [arg.address(w.thief.publicKey()), arg.i128(UNIT)] });
    const simulated = await chain.rpc.simulateTransaction(build(await chain.rpc.getAccount(w.thief.publicKey()), call));
    const { sequence } = await chain.rpc.getLatestLedger();
    const signed = await Promise.all(simulated.result.auth.map((entry) => authorizeEntry(entry, w.issuer, sequence + 500, chain.network.passphrase)));
    const use = Operation.invokeContractFunction({ contract: w.token, function: 'mint', args: [arg.address(w.thief.publicKey()), arg.i128(UNIT)], auth: signed });
    // The same permission works while the key does, so the test means something.
    await chain.rpc.simulateTransaction(build(await chain.rpc.getAccount(w.thief.publicKey()), use)).then((s) => { if (s.error) throw new Error(`Control failed: ${s.error}`); });
    await chain.send(w.issuer, lockMain);
    await assertRefused(() => chain.send(w.thief, use));
  },
  'an asset contract that somebody creates after the lock': async (w) => {
    await chain.send(w.issuer, lockMain);
    await w.contract();
    if (await chain.read(w.token, 'admin') !== w.issuer.publicKey()) throw new Error('Someone else became the admin');
    await assertRefused(() => chain.call(w.thief, w.token, 'mint', arg.address(w.thief.publicKey()), arg.i128(UNIT)));
  },
  'thresholds of zero and no key at all': async (w) => {
    await chain.send(w.issuer, Operation.setOptions({ masterWeight: 0, lowThreshold: 0, medThreshold: 0, highThreshold: 0 }));
    await assertRefused(() => w.asIssuer(w.pay(), (tx) => tx.sign(w.thief)));
    await assertRefused(() => w.asIssuer(w.pay(), (tx) => tx.sign(w.issuer)));
  },
};

async function assertRefused(attempt) {
  try { await attempt(); } catch { return; }
  throw new Error('This was meant to be refused');
}

/** Without names it tries everything. */
const only = process.argv.slice(2);
const deployer = await chain.newAccount();
for (const name of ['demo_minter', 'demo_upgradable']) await upload(chain, deployer, name);

/** Using these once closes them again. */
const usedUp = ['approved-transaction', 'allowance', 'replaced-code', 'deleted-issuer'];
const found = {};
let wrong = 0;
const jobs = [
  ...Object.entries(ways).map(([name, run]) => async () => {
    const w = await world(name);
    const hash = await run(w);
    if (await w.held() !== UNIT) throw new Error('No unit arrived');
    found[name] = { asset: w.asset.toString(), hash };
    if (usedUp.includes(name)) {
      const unused = await world(name);
      await run(Object.assign(unused, { leave: true }));
      found[name].unused = unused.asset.toString();
    }
    console.log(`PRINTS   ${name}  ${chain.link(hash)}`);
  }),
  ...Object.entries(harmless).map(([name, run]) => async () => {
    const w = await world(name);
    await run(w);
    if (await w.held() !== 0n) throw new Error('A unit arrived');
    console.log(`refused  ${name}`);
  }),
].map((job, i) => ({ job, name: [...Object.keys(ways), ...Object.keys(harmless)][i] }))
  .filter(({ name }) => !only.length || only.includes(name));
await Promise.all(Array.from({ length: 8 }, async () => {
  while (jobs.length) {
    const { job, name } = jobs.shift();
    try { await job(); } catch (error) {
      wrong += 1;
      console.log(`WRONG    ${name}: ${error.message} ${JSON.stringify(error.response?.data?.extras?.result_codes ?? '')}`);
    }
  }
}));
const file = new URL('../deployments/ways.json', import.meta.url);
const known = { ...(existsSync(file) ? JSON.parse(readFileSync(file)) : {}), ...found };
const order = Object.fromEntries(Object.keys(ways).filter((n) => known[n]).map((name) => [name, known[name]]));
writeFileSync(file, `${JSON.stringify(order, null, 2)}\n`);
process.exitCode = wrong ? 1 : 0;
