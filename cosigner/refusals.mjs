// Writes refusals on Stellar, so that they can be seen without asking the
// co-signer. It is a note and no proof: the co-signer writes about itself.
import { Memo, Operation } from '@stellar/stellar-sdk';
import { fromBase64, toHex } from './bytes.mjs';

const NAME = 'drawbridge:refused';

/** Anybody can cause these without any key of the bridge, so they must cost nothing. */
const FREE = new Set(['unreadable', 'fee-bump', 'other-wallet', 'not-the-bridge']);
export const worthNoting = (code) => !FREE.has(code);

/**
 * One transaction from the co-signer's own account. Its memo is the deposit that
 * the payout named. The entry is deleted at once, and the ledger still shows it.
 */
export async function recordRefusal(chain, key, { deposit, code }) {
  const memo = Memo.hash(deposit ?? toHex(crypto.getRandomValues(new Uint8Array(32))));
  const { hash } = await chain.send(key, [
    Operation.manageData({ name: NAME, value: code }),
    Operation.manageData({ name: NAME, value: null }),
  ], { memo });
  return hash;
}

/** The newest notes of one co-signer, the newest first. Looks at its last `limit` operations. */
export async function readRefusals(chain, cosigner, limit = 200) {
  const { records } = await chain.patiently(() => chain.horizon.operations().forAccount(cosigner)
    .join('transactions').order('desc').limit(limit).call());
  return records
    .filter((one) => one.type === 'manage_data' && one.source_account === cosigner && one.name === NAME && one.value)
    .map((one) => {
      const tx = one.transaction_attr ?? one.transaction;
      return {
        code: new TextDecoder().decode(fromBase64(one.value)),
        deposit: tx?.memo_type === 'hash' ? toHex(fromBase64(tx.memo)) : undefined,
        at: one.created_at,
        hash: one.transaction_hash,
      };
    });
}
