// npm run replay     The VELO drain again, on testnet, without and with a co-signer.
//
// Uses the real amounts and order from data/velo-payouts.csv, with a test token.
// We do not know which deposits existed on the other chain in December. Here
// the thief has what the public ledger shows: the bridge's key and tiny payments.
import { readFileSync, writeFileSync } from 'node:fs';
import { Asset, Operation } from '@stellar/stellar-sdk';
import {
  createBridge, makeDeposit, money, turnOn, writePayout,
} from '../cosigner/demo.mjs';
import { toHex } from '../cosigner/bytes.mjs';
import { Chain, units } from './chain.mjs';
import { upload } from './deployment.mjs';

const file = (path) => new URL(`../${path}`, import.meta.url);
const drain = readFileSync(file('data/velo-payouts.csv'), 'utf8').trim().split('\n').map((line) => line.split(','))
  .filter(([, , to]) => to === 'drain').map(([, amount]) => BigInt(amount));
const total = drain.reduce((sum, one) => sum + one, 0n);
const chain = new Chain('testnet');
const other = new Chain('futurenet');

const [w, wasm] = await Promise.all([
  createBridge(chain, other), chain.newAccount().then((payer) => upload(chain, payer, 'payouts')).then(toHex),
]);
const fill = () => chain.send(w.issuer, Operation.payment({ destination: w.wallet.publicKey(), asset: w.asset, amount: money(total) }));
const thief = w.thief.publicKey();
const have = async () => {
  await chain.caughtUp((await chain.latest()).sequence);
  const { balances } = await chain.horizon.loadAccount(thief);
  return balances.find((one) => one.asset_code === 'COIN').balance;
};

await fill();
// All 95 in one transaction, to save time. The amounts are the real ones.
const { hash: robbed } = await chain.send(w.wallet, drain.map((amount) => Operation.payment({
  destination: thief, asset: new Asset('COIN', w.issuer.publicKey()), amount: money(amount),
})));
const before = await have();
console.log(`Without: ${drain.length} payments, the thief has ${before} COIN  ${chain.link(robbed)}`);

const [refill] = await Promise.all([fill(), other.latest()]);
await turnOn(chain, other, w, wasm);
const tiny = await makeDeposit(other, w, { to: thief, amount: 10_000n });
const answers = {};
for (const amount of drain) {
  const tx = await writePayout(chain, w, { to: thief, amount, deposit: tiny });
  try {
    await w.signer.sign(tx.toXDR());
    answers.signed = (answers.signed ?? 0) + 1;
  } catch (error) {
    if (error.name !== 'No') throw error;
    answers[error.code] = (answers[error.code] ?? 0) + 1;
  }
}
const alone = await writePayout(chain, w, { to: thief, amount: drain[0], deposit: tiny });
const refused = await chain.submit(alone).then(() => 'accepted', (error) => error.message);
const gained = Number(await have()) - Number(before);
console.log(`With: ${JSON.stringify(answers)}, the thief got ${gained} more. Alone, the stolen key is "${refused}"`);
writeFileSync(file('deployments/replay.json'), `${JSON.stringify({
  ranAt: new Date().toISOString(),
  code: wasm,
  payments: drain.length,
  total: units(total),
  without: { taken: before, transaction: robbed },
  with: {
    taken: gained, answers, stolenKeyAlone: refused, tinyDeposit: tiny, rulebook: w.rulebook.contract, wallet: w.wallet.publicKey(), refilled: refill.hash,
  },
}, null, 2)}\n`);
