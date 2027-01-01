// Reads what really happened on the other chain. The co-signer never takes the
// bridge's word for it.
//
// Here the other chain is a second Stellar network. A deposit is one payment to
// the bridge's vault, and its memo is the public key of the receiver. For a
// chain of another kind, write a class with the same `find`.
import { StrKey } from '@stellar/stellar-sdk';
import { fromBase64 } from './bytes.mjs';
import { No, stroops } from './policy.mjs';

export class StellarDeposits {
  /** `asset` is "native" or "CODE:ISSUER" on the other chain. */
  constructor(chain, { vault, asset = 'native' }) {
    Object.assign(this, { chain, vault, asset });
  }

  /** The deposit with this transaction hash, or a refusal. */
  async find(hash) {
    const server = this.chain?.network?.horizon;
    return tellServer(server, async () => ({ ...await this.look(hash), server }));
  }

  async look(hash) {
    const { tx, payments } = await this.read(hash);
    if (!tx) throw new No('no-such-deposit', 'There is no deposit behind this payout');
    if (!tx.successful) throw new No('failed-deposit', 'That deposit failed on the other chain');
    const mine = payments.filter((one) => one.type === 'payment' && one.to === this.vault);
    if (!mine.length) throw new No('no-such-deposit', 'That transaction paid nothing to the bridge');
    // Two deposits under one hash could not be told apart later.
    if (mine.length > 1) throw new No('unclear-deposit', 'That transaction holds more than one deposit');
    const [payment] = mine;
    const asset = payment.asset_type === 'native' ? 'native' : `${payment.asset_code}:${payment.asset_issuer}`;
    if (asset !== this.asset) throw new No('other-money', 'That deposit was made in something else');
    if (payment.from === this.vault) throw new No('no-such-deposit', 'The bridge paid itself');
    if (tx.memo_type !== 'hash') throw new No('no-receiver', 'That deposit does not name a receiver');
    return {
      to: StrKey.encodeEd25519PublicKey(fromBase64(tx.memo)),
      amount: stroops(payment.amount),
      from: payment.from,
    };
  }

  /** A server that fails to answer is an error and never means "no deposit". */
  async read(hash) {
    const { chain } = this;
    try {
      const [tx, payments] = await Promise.all([
        chain.patiently(() => chain.horizon.transactions().transaction(hash).call()),
        chain.patiently(() => chain.horizon.payments().forTransaction(hash).limit(200).call()),
      ]);
      return { tx, payments: payments.records };
    } catch (error) {
      if (error.response?.status === 404) return {};
      throw error;
    }
  }
}

/** A refusal and an error name the server that was asked, too. */
export async function tellServer(server, find) {
  try {
    return await find();
  } catch (error) {
    error.server = server;
    throw error;
  }
}

export function compareReceiver(payout, deposit) {
  if (payout.to !== deposit.to) throw new No('wrong-receiver', 'The deposit was made for somebody else');
}

export function compareAmount(payout, deposit) {
  if (payout.amount !== deposit.amount) throw new No('wrong-amount', 'The deposit was for another amount');
}

/** The payout has to be exactly what the deposit asked for. */
export function compare(payout, deposit) {
  compareReceiver(payout, deposit);
  compareAmount(payout, deposit);
}
