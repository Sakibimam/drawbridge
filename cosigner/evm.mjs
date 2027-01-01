// Reads deposits on a chain like Ethereum, here Base. It has the same `find` as
// StellarDeposits, so the co-signer does not notice a difference.
//
// A deposit is one plain transfer to the bridge's vault. Its data is the public
// key of the receiver on Stellar, 32 bytes and nothing else.
import { StrKey } from '@stellar/stellar-sdk';
import { fromHex } from './bytes.mjs';
import { tellServer } from './deposits.mjs';
import { No } from './policy.mjs';

const HASH = /^[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const TIMEOUT = 15_000;

export class EvmDeposits {
  /** `weiPerStroop` is the rate: so many wei pay for the smallest unit on Stellar. */
  constructor({ rpc, vault, confirmations = 3, weiPerStroop }) {
    this.vault = String(vault).toLowerCase();
    this.weiPerStroop = BigInt(weiPerStroop);
    if (!ADDRESS.test(this.vault)) throw new Error('The vault has to be an address like 0x…');
    if (this.weiPerStroop <= 0n) throw new Error('The rate has to be more than zero');
    if (!Number.isInteger(confirmations) || confirmations < 1) throw new Error('At least one confirmation is needed');
    Object.assign(this, { rpc, confirmations });
  }

  /** The deposit with this transaction hash, or a refusal. The hash has no 0x. */
  async find(hash) {
    return tellServer(this.rpc, async () => ({ ...await this.look(hash), server: this.rpc }));
  }

  async look(hash) {
    if (!HASH.test(hash)) throw new No('no-such-deposit', 'This is no transaction hash');
    const id = `0x${hash}`;
    const [tx, receipt, head] = await Promise.all([
      this.ask('eth_getTransactionByHash', id),
      this.ask('eth_getTransactionReceipt', id),
      this.ask('eth_blockNumber'),
    ]);
    if (!tx) throw new No('no-such-deposit', 'There is no deposit behind this payout');
    if (tx.hash?.toLowerCase() !== id) throw new Error('The server answered about another transaction');
    if (tx.to?.toLowerCase() !== this.vault) throw new No('no-such-deposit', 'That transaction paid nothing to the bridge');
    if (tx.from.toLowerCase() === this.vault) throw new No('no-such-deposit', 'The bridge paid itself');
    // A block can still be replaced by another one. Until then nothing is certain.
    if (!receipt || !tx.blockHash || receipt.blockHash !== tx.blockHash) throw new No('not-final', 'That deposit is not in a block yet. Try again in a moment');
    if (BigInt(receipt.status) !== 1n) throw new No('failed-deposit', 'That deposit failed on the other chain');
    const deep = BigInt(head) - BigInt(receipt.blockNumber) + 1n;
    if (deep < BigInt(this.confirmations)) throw new No('not-final', `That deposit needs ${this.confirmations} confirmations. Try again in a moment`);
    const data = (tx.input ?? '').toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(data)) throw new No('no-receiver', 'That deposit does not name a receiver');
    const value = BigInt(tx.value);
    // Rounding would pay out something else than what came in.
    if (value === 0n || value % this.weiPerStroop) throw new No('wrong-amount', 'That deposit is not a whole amount on Stellar');
    return {
      to: StrKey.encodeEd25519PublicKey(fromHex(data.slice(2))),
      amount: value / this.weiPerStroop,
      from: tx.from,
      confirmations: Number(deep),
    };
  }

  /** A server that fails to answer is an error and never means "no deposit". */
  async ask(method, ...params) {
    const response = await fetch(this.rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!response.ok) throw new Error(`${method}: the server answered ${response.status}`);
    const answer = await response.json();
    if (answer.error) throw new Error(`${method}: ${answer.error.message ?? 'the server has a problem'}`);
    // Only a clear null says that there is nothing.
    if (answer.result === undefined) throw new Error(`${method}: the server gave no answer`);
    return answer.result;
  }
}
