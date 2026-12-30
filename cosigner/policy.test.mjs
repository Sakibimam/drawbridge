import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  Account, Asset, BASE_FEE, Claimant, Keypair, Memo, MuxedAccount, Networks, Operation, TransactionBuilder,
} from '@stellar/stellar-sdk';
import { readPayout, stroops } from './policy.mjs';

const [wallet, alice, thief, issuer, cosigner] = Array.from({ length: 5 }, () => Keypair.random());
const asset = new Asset('BRDG', issuer.publicKey());
const now = 1_800_000_000;
const rules = {
  wallet: wallet.publicKey(), bridgeKey: wallet.publicKey(), asset, passphrase: Networks.TESTNET, now,
};
const deposit = 'ab'.repeat(32);
const pay = (more = {}) => Operation.payment({
  destination: alice.publicKey(), asset, amount: '12.5', ...more,
});

function build(operations = [pay()], {
  source = wallet, key = wallet, memo = Memo.hash(deposit), until = now + 60, fee = BASE_FEE, passphrase = Networks.TESTNET, change,
} = {}) {
  const builder = new TransactionBuilder(new Account(source.publicKey(), '7'), {
    fee, memo, networkPassphrase: passphrase, timebounds: { minTime: 0, maxTime: until },
  });
  operations.forEach((operation) => builder.addOperation(operation));
  change?.(builder);
  const tx = builder.build();
  [key].flat().forEach((one) => tx.sign(one));
  return tx;
}
const refused = (envelope, code) => assert.throws(
  () => readPayout(typeof envelope === 'string' ? envelope : envelope.toXDR(), rules),
  { name: 'No', code },
);

test('reads an honest payout', () => {
  const tx = build();
  // The hash is worked out here again, because the public record is only worth
  // something if it names the right transaction.
  const { to, amount, deposit: named, hash, until } = readPayout(tx.toXDR(), rules);
  assert.deepEqual({ to, amount, named, hash, until }, {
    to: alice.publicKey(), amount: 125_000_000n, named: deposit, hash: createHash('sha256').update(tx.signatureBase()).digest('hex'), until: now + 60,
  });
});

test('counts in whole stroops', () => {
  assert.equal(stroops('0.0000001'), 1n);
  assert.equal(stroops('922337203685.4775807'), 9_223_372_036_854_775_807n);
  assert.equal(stroops('3'), 30_000_000n);
});

test('refuses everything that could take the wallet over', () => {
  const me = wallet.publicKey();
  const it = thief.publicKey();
  const attacks = {
    'add a key': Operation.setOptions({ signer: { ed25519PublicKey: it, weight: 2 } }),
    'lower the bar': Operation.setOptions({ lowThreshold: 1, medThreshold: 1, highThreshold: 1 }),
    'change nothing, with setOptions': Operation.setOptions({}),
    'empty the wallet by merging': Operation.accountMerge({ destination: it }),
    'sell cheaply': Operation.manageSellOffer({ selling: asset, buying: Asset.native(), amount: '1', price: '0.0000001' }),
    'buy badly': Operation.manageBuyOffer({ selling: asset, buying: Asset.native(), buyAmount: '1', price: '1000' }),
    'leave a passive offer': Operation.createPassiveSellOffer({ selling: asset, buying: Asset.native(), amount: '1', price: '1' }),
    'pay through the market': Operation.pathPaymentStrictSend({ sendAsset: asset, sendAmount: '1', destination: it, destAsset: Asset.native(), destMin: '0.0000001' }),
    'pay through the market, the other way': Operation.pathPaymentStrictReceive({ sendAsset: asset, sendMax: '9', destination: it, destAsset: Asset.native(), destAmount: '1' }),
    'leave a claimable balance': Operation.createClaimableBalance({ asset, amount: '1', claimants: [new Claimant(it)] }),
    'fund a new account': Operation.createAccount({ destination: it, startingBalance: '5' }),
    'close the trustline': Operation.changeTrust({ asset, limit: '0' }),
    'skip ahead': Operation.bumpSequence({ bumpTo: '99999999999' }),
    'pay the fees of others': Operation.beginSponsoringFutureReserves({ sponsoredId: it }),
    'write data': Operation.manageData({ name: 'x', value: me.slice(0, 20) }),
  };
  for (const operation of Object.values(attacks)) {
    refused(build([operation]), 'not-a-payment');
    refused(build([pay(), operation]), 'one-payment');
    refused(build([operation, pay()]), 'one-payment');
  }
  // Allowing a contract to spend. The network permits neither a memo nor company.
  const approve = Operation.invokeContractFunction({ contract: asset.contractId(Networks.TESTNET), function: 'approve', args: [] });
  refused(build([approve], { memo: Memo.none() }), 'not-a-payment');
});

test('refuses a payout that the bridge did not sign', () => {
  refused(build([pay()], { key: [] }), 'not-the-bridge');
  refused(build([pay()], { key: thief }), 'not-the-bridge');
  refused(build([pay()], { key: cosigner }), 'not-the-bridge');
  refused(build([pay()], { key: [wallet, thief] }), 'not-the-bridge');
  // A signature for the same payout on another network.
  refused(build([pay()], { passphrase: Networks.FUTURENET }), 'not-the-bridge');
});

test('a changed payout needs a new signature', () => {
  const honest = build();
  const changed = build([pay({ destination: thief.publicKey() })], { key: [] });
  changed.signatures.push(honest.signatures[0]);
  refused(changed, 'not-the-bridge');
});

test('refuses payments from, to or in something else', () => {
  refused(build([pay()], { source: thief, key: wallet }), 'other-wallet');
  refused(build([pay({ source: thief.publicKey() })]), 'other-wallet');
  refused(build([pay({ asset: Asset.native() })]), 'other-asset');
  refused(build([pay({ asset: new Asset('BRDG', thief.publicKey()) })]), 'other-asset');
  refused(build([pay({ destination: wallet.publicKey() })]), 'receiver');
  const muxed = new MuxedAccount(new Account(alice.publicKey(), '0'), '5').accountId();
  refused(build([pay({ destination: muxed })]), 'receiver');
});

test('refuses signatures that could be kept for later', () => {
  refused(build([pay()], { until: 0 }), 'expired');
  refused(build([pay()], { until: now }), 'expired');
  refused(build([pay()], { until: now + 181 }), 'too-long');
  refused(build([pay()], { change: (b) => b.setMinAccountSequence('3') }), 'conditions');
  refused(build([pay()], { change: (b) => b.setLedgerbounds(5, 0) }), 'conditions');
  refused(build([pay()], { change: (b) => b.setMinAccountSequenceAge(9n) }), 'conditions');
  refused(build([pay()], { change: (b) => b.setExtraSigners([alice.publicKey()]) }), 'conditions');
});

test('refuses to burn the money as fees', () => {
  refused(build([pay()], { fee: '1000001' }), 'fee');
  const inner = build();
  const bump = TransactionBuilder.buildFeeBumpTransaction(wallet, '500', inner, Networks.TESTNET);
  bump.sign(wallet);
  refused(bump, 'fee-bump');
});

test('refuses a payout that does not name its deposit', () => {
  for (const memo of [Memo.none(), Memo.text('memo'), Memo.id('5'), Memo.return(deposit)]) {
    refused(build([pay()], { memo }), 'no-deposit');
  }
});

test('refuses rubbish', () => {
  for (const rubbish of ['', 'hello', 'AAAA']) refused(rubbish, 'unreadable');
});
