// Who can sign for a classic account. Reading and judging are separate, so the
// judging can be tested without a network.
import { Keypair, SignerKey, StrKey, xdr } from '@stellar/stellar-sdk';

const PER_QUESTION = 190;

/** Signers, thresholds and age of many accounts. Accounts that do not exist are left out. */
export async function accounts(chain, addresses) {
  const found = new Map();
  const wanted = [...new Set(addresses)];
  for (let i = 0; i < wanted.length; i += PER_QUESTION) {
    const keys = wanted.slice(i, i + PER_QUESTION).map((address) => xdr.LedgerKey.account(
      new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrAccountId() }),
    ));
    const { entries } = await chain.patiently(() => chain.rpc.getLedgerEntries(...keys));
    for (const { val, lastModifiedLedgerSeq } of entries) {
      const { account } = val;
      const [master, low, medium, high] = account.thresholds.value;
      const address = StrKey.encodeEd25519PublicKey(account.accountId.ed25519.value);
      found.set(address, {
        address,
        low,
        medium,
        high,
        changedAt: lastModifiedLedgerSeq,
        balance: account.balance,
        /** Everything it owns besides extra signers: offers, trust lines, data. */
        belongings: account.numSubEntries - account.signers.length,
        signers: [{ kind: 'key', key: address, weight: master, main: true },
          ...account.signers.map(({ key, weight }) => ({ ...signer(key), weight }))]
          .filter((s) => s.weight > 0),
      });
    }
  }
  return found;
}

function signer(key) {
  switch (key.type) {
    case 'signerKeyTypeEd25519': return { kind: 'key', key: StrKey.encodeEd25519PublicKey(key.ed25519.value) };
    case 'signerKeyTypePreAuthTx': return { kind: 'approved', key: StrKey.encodePreAuthTx(key.preAuthTx.value) };
    case 'signerKeyTypeHashX': return { kind: 'secret', key: StrKey.encodeSha256Hash(key.hashX.value) };
    default: return { kind: 'message', key: SignerKey.encodeSignerKey(key) };
  }
}

/**
 * How many signers it takes to pay out units. Paying needs the medium
 * threshold. Whoever reaches the high one can change the rules and then pay.
 * With a threshold of zero, one signer with some weight is still needed.
 */
export function reach({ signers, medium, high }) {
  const needed = Math.max(1, Math.min(medium, high));
  const count = (list) => {
    let weight = 0;
    let used = 0;
    for (const s of [...list].sort((a, b) => b.weight - a.weight)) {
      weight += s.weight;
      used += 1;
      if (weight >= needed) return used;
    }
    return Infinity;
  };
  const keys = signers.filter((s) => s.kind === 'key');
  return {
    needed,
    keys: keys.length,
    /** Fewest ordinary keys that are enough. Infinity if they never are. */
    fewest: count(keys),
    /** The same, when one-time signers help. */
    fewestOfAll: count(signers),
    oneTime: signers.filter((s) => s.kind !== 'key'),
  };
}

/**
 * Whether anybody can act as this account. Ordinary keys are not the only ones:
 * a secret word, a signed message or a transaction approved long ago also count.
 */
export function power(account) {
  const keys = whoSigns(account);
  if (keys) return { state: 'open', text: `signed by ${keys}` };
  const { fewestOfAll, oneTime } = reach(account);
  if (fewestOfAll === Infinity) return { state: 'closed', text: 'which nobody can sign for' };
  const visible = { ...account, signers: account.signers.filter((s) => s.kind !== 'approved') };
  return reach(visible).fewestOfAll < Infinity
    ? { state: 'open', text: `signed with ${oneTime.some((s) => s.kind === 'secret') ? 'a secret word' : 'a message that was signed before'}` }
    : { state: 'unknown', text: 'which has a transaction approved in advance' };
}

/** "One key", "2 of 4 keys", or null if no ordinary keys are enough. */
export function whoSigns(account) {
  const { fewest, keys } = reach(account);
  if (fewest === Infinity) return null;
  if (keys === 1) return 'one key';
  return fewest === 1 ? `any one of ${keys} keys that is strong enough` : `${fewest} of ${keys} keys together`;
}
