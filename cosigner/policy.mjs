// What the co-signer is willing to sign. Runs in Node and in the browser.
//
// This file does not talk to any network. It reads a transaction and says what
// it does, or refuses it. Everything that is not a plain payout is refused, so
// that a new feature of the network can never slip through.
import { FeeBumpTransaction, Keypair, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';

/** A signature that lives longer could be collected and used later. */
export const MAX_LIFE = 180;
/** In stroops. A thief must not burn the wallet's money as fees either. */
const MAX_FEE = 1_000_000n;

/** A clear no. `code` is for programs, the message is for people. */
export class No extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'No';
    this.code = code;
  }
}

const must = (fact, code, message) => { if (!fact) throw new No(code, message); };

/** "1.5" becomes 15000000n. */
export const stroops = (amount) => {
  const [whole, part = ''] = amount.split('.');
  return BigInt(whole + part.padEnd(7, '0'));
};

/**
 * Reads one signed payout. `wallet`, `bridgeKey` and `asset` come from the
 * settings, `now` is the network's time in seconds.
 */
export function readPayout(envelope, { wallet, bridgeKey, asset, passphrase, now }) {
  let tx;
  try {
    tx = TransactionBuilder.fromXDR(envelope, passphrase);
  } catch {
    throw new No('unreadable', 'This is not a Stellar transaction');
  }
  must(!(tx instanceof FeeBumpTransaction), 'fee-bump', 'Send the payout itself, without a fee bump around it');
  must(tx.source === wallet, 'other-wallet', 'This payout is not from the protected wallet');

  // Checked first of all, so that a stranger learns nothing and costs nothing.
  const hash = tx.hash();
  const signer = Keypair.fromPublicKey(bridgeKey);
  must(tx.signatures.length === 1 && signer.verify(hash, tx.signatures[0].signature), 'not-the-bridge', 'The bridge did not sign this');

  must(BigInt(tx.fee) <= MAX_FEE, 'fee', 'The fee is far too high');
  const until = Number(tx.timeBounds?.maxTime ?? 0);
  must(until > now, 'expired', 'This payout has no end time, or it has ended');
  must(until <= now + MAX_LIFE, 'too-long', `A payout has to end within ${MAX_LIFE} seconds`);
  must(!tx.ledgerBounds && tx.minAccountSequence === undefined && !Number(tx.minAccountSequenceAge ?? 0)
    && !tx.minAccountSequenceLedgerGap && !tx.extraSigners?.length, 'conditions', 'This payout has unusual conditions');

  must(tx.operations.length === 1, 'one-payment', 'A payout is exactly one payment');
  const [payment] = tx.operations;
  must(payment.type === 'payment', 'not-a-payment', `The wallet may only pay out. This would do something else: ${payment.type}`);
  must(!payment.source || payment.source === wallet, 'other-wallet', 'The payment is not from the protected wallet');
  must(payment.asset.equals(asset), 'other-asset', 'This is not the asset that the bridge pays out');
  must(StrKey.isValidEd25519PublicKey(payment.destination), 'receiver', 'The receiver has to be a plain account');
  must(payment.destination !== wallet, 'receiver', 'The wallet cannot pay itself');

  // The memo names the deposit, so that everybody can compare the two.
  must(tx.memo.type === 'hash', 'no-deposit', 'This payout does not name a deposit');
  return {
    to: payment.destination,
    amount: stroops(payment.amount),
    deposit: Buffer.from(tx.memo.value).toString('hex'),
    hash: Buffer.from(hash).toString('hex'),
    until,
    tx,
  };
}
