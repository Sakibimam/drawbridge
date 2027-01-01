// npm run test:cosigner     A bridge between two test networks, robbed and protected. Live.
import assert from 'node:assert/strict';
import { TransactionBuilder } from '@stellar/stellar-sdk';
import {
  LIMIT, balance, createBridge, makeDeposit, payOut, turnOn, writePayout,
} from '../cosigner/demo.mjs';
import { readWallet, weakSpots } from '../cosigner/wallet.mjs';
import { audit } from '../cosigner/audit.mjs';
import { readRefusals } from '../cosigner/refusals.mjs';
import { Chain, UNIT } from './chain.mjs';
import { upload } from './deployment.mjs';

const chain = new Chain('testnet');
const other = new Chain('futurenet');
const started = Date.now();
const done = (text) => console.log(`${String(Math.round((Date.now() - started) / 1000)).padStart(4)}s  ✓ ${text}`);
const no = (code) => (error) => error.name === 'No' && error.code === code;

const [w, , ...payers] = await Promise.all([
  createBridge(chain, other),
  chain.newAccount().then((payer) => upload(chain, payer, 'payouts')),
  ...Array.from({ length: 4 }, () => other.newAccount()),
]);
const [customer, thief] = [w.customer.publicKey(), w.thief.publicKey()];

await chain.submit(await writePayout(chain, w, { to: thief, amount: 500_000n * UNIT }));
done('unprotected, one stolen key takes 500,000 COIN in one payment');

// Four people deposit while the protection is turned on.
const order = { to: customer, amount: 250n * UNIT };
const small = { to: thief, amount: UNIT / 1_000n };
const large = { to: customer, amount: 5n * LIMIT };
const doubt = { to: customer, amount: 2n * LIMIT };
await Promise.all([
  turnOn(chain, other, w),
  ...[order, small, large, doubt].map(async (one, i) => { one.deposit = await makeDeposit(other, w, one, payers[i]); }),
]);
assert.deepEqual(weakSpots(await readWallet(chain, w.wallet.publicKey()), {
  wallet: w.wallet.publicKey(), cosigner: w.cosigner.publicKey(), backup: w.backup.publicKey(),
}), []);
done('the wallet needs two of three keys');

const theft = await writePayout(chain, w, { to: thief, amount: 100n * UNIT });
await assert.rejects(chain.submit(theft), { name: 'Refused' });
done('the network refuses the stolen key alone');

const paid = await payOut(chain, w, order);
assert.equal(paid.status, 'signed');
assert.equal(await balance(chain, w, w.customer), '250.0000000');
done('an honest deposit on the other chain is paid out');

await assert.rejects(payOut(chain, w, order), no('already-signed'));
done('the same deposit is not paid twice');

// One note at a time. Without this pause the next one would be left out.
await w.signer.noting;
await assert.rejects(payOut(chain, w, { to: thief, amount: 400_000n * UNIT, deposit: 'ab'.repeat(32) }), no('no-such-deposit'));
done('no deposit, no signature');

await assert.rejects(payOut(chain, w, { to: thief, amount: 400_000n * UNIT, deposit: small.deposit }), no('wrong-amount'));
await assert.rejects(payOut(chain, w, { ...order, to: thief }), no('wrong-receiver'));
assert.equal((await w.rulebook.room()).used, 250n * UNIT);
done('a tiny deposit and the deposit of somebody else do not help, and use up no room');

// The last refusal is still being written down, from the same account.
assert.equal((await payOut(chain, w, large)).status, 'held');
await w.rulebook.approve(w.owner, large.deposit);
assert.equal((await payOut(chain, w, large)).status, 'signed');
done('a real deposit over the limit waits for the owner, who approves it');

assert.equal((await payOut(chain, w, doubt)).status, 'held');
await w.rulebook.cancel(w.guardian, doubt.deposit);
await assert.rejects(payOut(chain, w, doubt), no('cancelled'));
assert.equal(await w.rulebook.paused(), true);
done('a guardian cancels one, and all payouts are paused');

const clean = await audit(chain, w.rulebook);
assert.deepEqual([clean.paid.length, clean.strange.length, clean.weak], [2, 0, []]);
done('the audit finds a rulebook entry for every payout');

await w.signer.noting;
await chain.caughtUp((await chain.latest()).sequence);
const notes = await readRefusals(chain, w.cosigner.publicKey());
assert.ok(notes.some(({ code, deposit }) => code === 'no-such-deposit' && deposit === 'ab'.repeat(32)));
done(`the refusals are on Stellar: ${notes.map(({ code }) => code).join(', ')}`);

const rescue = await writePayout(chain, w, { to: customer, amount: UNIT });
rescue.sign(w.backup);
await chain.submit(TransactionBuilder.fromXDR(rescue.toXDR(), chain.network.passphrase));
done('without the co-signer, the bridge and its backup key can still pay');

await chain.caughtUp((await chain.latest()).sequence);
assert.equal((await audit(chain, w.rulebook)).strange.length, 1);
done('and it notices the one that went around the co-signer');

assert.equal(await balance(chain, w, w.thief), '500000.0000000');
assert.equal((await w.rulebook.all()).length, 3);
console.log(`Everything held. The rulebook: https://stellar.expert/explorer/testnet/contract/${w.rulebook.contract}`);
