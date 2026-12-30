// Turns an ordinary wallet into one that needs two of three keys.
import { Operation } from '@stellar/stellar-sdk';
import { openAllowances } from '../tools/issuer.mjs';

const NEEDED = 2;

/** What is wrong with the protection of a wallet. An empty list means nothing. */
export function weakSpots({ signers, thresholds, offers = [] }, { wallet, cosigner, backup }) {
  const list = [];
  const expected = new Set([wallet, cosigner, backup]);
  for (const { key, weight } of signers) {
    if (!weight) continue;
    if (!expected.delete(key)) list.push(`Somebody else can sign too: ${key}`);
    else if (weight !== 1) list.push(`${key} counts ${weight} times`);
  }
  for (const missing of expected) list.push(`This key cannot sign yet: ${missing}`);
  for (const [name, value] of Object.entries(thresholds)) {
    if (name.endsWith('_threshold') && value !== NEEDED) list.push(`${name.replace('_', ' ')} is ${value} and should be ${NEEDED}`);
  }
  if (offers.length) list.push('The wallet has open offers on the market, which need no signature');
  return list;
}

/**
 * Contracts and people that may spend from the wallet without its signature. A
 * thief who had the key before the protection could have allowed himself to.
 * `complete` is false if the wallet is older than the memory of public servers.
 */
export async function spenders(chain, wallet, asset) {
  const { open, complete, since } = await openAllowances(chain, asset, wallet);
  return { open: open.map(({ spender }) => spender), complete, since };
}

const permitted = (open) => `Somebody may spend from this wallet without a signature: ${open.join(', ')}. Take that back first.`;

export async function readWallet(chain, wallet) {
  const [account, offers] = await Promise.all([
    chain.patiently(() => chain.horizon.loadAccount(wallet)),
    chain.patiently(() => chain.horizon.offers().forAccount(wallet).limit(1).call()),
  ]);
  return { signers: account.signers, thresholds: account.thresholds, balances: account.balances, offers: offers.records };
}

/**
 * One transaction, so there is no moment in which the wallet is half protected.
 * `backup` is a public key. Its secret stays offline and never comes here.
 */
export async function protect(chain, walletKey, { cosigner, backup, asset }) {
  const wallet = walletKey.publicKey();
  if (new Set([wallet, cosigner, backup]).size !== 3) throw new Error('The three keys have to be different');
  const before = await readWallet(chain, wallet);
  if (before.signers.some(({ key, weight }) => key !== wallet && weight)) {
    throw new Error('This wallet has other keys already. Remove them first, so that none of them is forgotten.');
  }
  if (before.offers.length) throw new Error('This wallet has open offers. Cancel them first, because they need no signature.');
  const early = await spenders(chain, wallet, asset);
  if (early.open.length) throw new Error(permitted(early.open));
  const { hash } = await chain.send(walletKey, [
    Operation.setOptions({ signer: { ed25519PublicKey: cosigner, weight: 1 } }),
    Operation.setOptions({ signer: { ed25519PublicKey: backup, weight: 1 } }),
    Operation.setOptions({ masterWeight: 1, lowThreshold: NEEDED, medThreshold: NEEDED, highThreshold: NEEDED }),
  ]);
  // Once more, because a thief with the key could have been quicker. From now on
  // a new permission needs two keys.
  const late = await spenders(chain, wallet, asset);
  if (late.open.length) throw new Error(`The wallet needs two keys now, but it is not safe. ${permitted(late.open)}`);
  return { hash, unseenBefore: late.complete ? undefined : late.since };
}
