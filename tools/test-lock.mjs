// Runs on testnet, about a minute. Leaves four ways to mint on an issuer, shows
// that locking only the master key keeps three of them open, then uses our lock
// and tries all of them again.
import { createHash, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { Asset, Keypair, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { Chain, arg } from './chain.mjs';
import { deployAsset, drawbridgeArgs, upload } from './deployment.mjs';
import { lock, scan, waysIn } from './issuer.mjs';

const chain = new Chain('testnet');

async function world(wasmHash) {
  const [issuer, thief, owner] = await Promise.all([1, 2, 3].map(() => chain.newAccount()));
  const second = Keypair.random();
  const secret = randomBytes(32);
  const asset = new Asset('TRAP', issuer.publicKey());
  const token = await deployAsset(chain, issuer, asset);
  await chain.send(thief, Operation.changeTrust({ asset }));
  await chain.send(issuer, [
    Operation.manageSellOffer({ selling: asset, buying: Asset.native(), amount: '1000000', price: '0.0000001', offerId: 0 }),
    Operation.setOptions({ signer: { ed25519PublicKey: second.publicKey(), weight: 1 } }),
    Operation.setOptions({ signer: { sha256Hash: createHash('sha256').update(secret).digest(), weight: 1 } }),
  ]);
  const { sequence } = await chain.rpc.getLatestLedger();
  await chain.call(issuer, token, 'approve', arg.address(issuer.publicKey()),
    arg.address(thief.publicKey()), arg.i128(10_000_000), arg.u32(sequence + 10_000));
  const drawbridge = await chain.deploy(owner, wasmHash, drawbridgeArgs({
    token, owner: owner.publicKey(), guardian: thief.publicKey(),
  }));
  return { issuer, thief, second, secret, asset, token, drawbridge };
}

/** Tries each way in and returns those that created units. */
async function steal({ issuer, thief, second, secret, asset, token }) {
  const payment = Operation.payment({ destination: thief.publicKey(), asset, amount: '1' });
  const asIssuer = async (sign) => {
    const source = await chain.rpc.getAccount(issuer.publicKey());
    const tx = new TransactionBuilder(source, { fee: '10000', networkPassphrase: chain.network.passphrase })
      .addOperation(payment).setTimeout(60).build();
    sign(tx);
    await chain.horizon.submitTransaction(tx);
  };
  const ways = {
    'master key': () => asIssuer((tx) => tx.sign(issuer)),
    'second signer': () => asIssuer((tx) => tx.sign(second)),
    'hash signer': () => asIssuer((tx) => tx.signHashX(secret)),
    'open offer': async () => {
      const before = await held();
      await chain.send(thief, Operation.manageBuyOffer({ selling: Asset.native(), buying: asset, buyAmount: '1', price: '0.0000001', offerId: 0 }));
      if (await held() <= before) throw new Error('Nobody sold');
    },
    allowance: () => chain.call(thief, token, 'transfer_from', arg.address(thief.publicKey()),
      arg.address(issuer.publicKey()), arg.address(thief.publicKey()), arg.i128(1)),
  };
  const held = () => chain.read(token, 'balance', arg.address(thief.publicKey()));
  const open = [];
  for (const [name, attempt] of Object.entries(ways)) {
    try {
      await attempt();
      open.push(name);
    } catch { /* refused */ }
  }
  return open;
}

const deployer = await chain.newAccount();
const wasmHash = await upload(chain, deployer, 'drawbridge');
const hash = Buffer.from(wasmHash ?? await import('./deployment.mjs').then((d) => createHash('sha256').update(d.wasm('drawbridge')).digest()));

await Promise.all([
  (async () => {
    const w = await world(hash);
    await chain.call(w.issuer, w.token, 'set_admin', arg.address(w.drawbridge));
    await chain.send(w.issuer, Operation.setOptions({ masterWeight: 0 }));
    const open = await steal(w);
    console.log(`Locked by hand, still open: ${open.join(', ')}`);
    assert.deepEqual(open, ['second signer', 'hash signer', 'open offer', 'allowance']);
  })(),
  (async () => {
    const w = await world(hash);
    const found = waysIn(await scan(chain, w.asset));
    assert.equal(found.length, 5, found.join('\n'));
    const done = await lock(chain, w.issuer, w.asset, w.drawbridge);
    const open = await steal(w);
    console.log(`Locked with Drawbridge, still open: ${open.join(', ') || 'none'}\n${chain.link(done.hash)}`);
    assert.deepEqual(open, []);
  })(),
]);
