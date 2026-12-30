// npm run test:lost     Payouts that got a signature and then ended, live.
//
// One was never sent, so the customer still waits for it. The other one was
// paid. Asking again has to pay the first and refuse the second.
import assert from 'node:assert/strict';
import { TransactionBuilder } from '@stellar/stellar-sdk';
import {
  balance, createBridge, makeDeposit, payOut, turnOn, writePayout,
} from '../cosigner/demo.mjs';
import { Chain, UNIT } from './chain.mjs';

const chain = new Chain('testnet');
const other = new Chain('futurenet');
const w = await createBridge(chain, other);
const to = w.customer.publicKey();
const lost = { to, amount: 10n * UNIT, life: 40 };
const paid = { to, amount: 20n * UNIT, life: 40 };
const deposits = async () => {
  for (const one of [lost, paid]) one.deposit = await makeDeposit(other, w, one);
};
await Promise.all([turnOn(chain, other, w), deposits()]);

const unsent = await w.signer.sign((await writePayout(chain, w, lost)).toXDR());
assert.equal(unsent.status, 'signed');
await payOut(chain, w, paid);
const { state } = await w.rulebook.payout(paid.deposit);
while (Number((await chain.latest()).closeTime) <= state.until) {
  await new Promise((next) => { setTimeout(next, 1_000); });
}

await assert.rejects(payOut(chain, w, { ...paid, life: 90 }), { name: 'No', code: 'already-paid' });
console.log('✓ a payout that arrived is not signed again');

await payOut(chain, w, { ...lost, life: 90 });
console.log('✓ a payout that was never sent is signed again');

await assert.rejects(chain.submit(TransactionBuilder.fromXDR(unsent.envelope, chain.network.passphrase)), { name: 'Refused' });
await chain.caughtUp((await chain.latest()).sequence);
assert.equal(await balance(chain, w, w.customer), '30.0000000');
console.log('✓ the first signature is worth nothing now, and the customer has each amount once');
