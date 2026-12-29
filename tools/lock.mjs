// Hands an asset to Drawbridge and locks its issuer for good. A mistake here
// cannot be undone, so everything is looked at before the first transaction.
import {
  Asset, Contract, Operation, StrKey,
} from '@stellar/stellar-sdk';
import { arg } from './chain.mjs';
import { ask, instances } from './contracts.mjs';
import {
  issuerPaths, leftOpen, openAllowances, openOffers, readIssuer,
} from './issuer.mjs';
import { KNOWN } from './known.mjs';
import { accounts, whoSigns } from './signing.mjs';

const refuse = (reason) => { throw new Error(reason); };

/**
 * `keys` is one key that can sign for the issuer, or several that can together.
 * If another contract is the admin today, `handOver` has to make it let go.
 * `report` tells what each step did. Throws if anything is left at the end.
 * If it stopped halfway, calling it again goes on.
 */
export async function lock(chain, keys, asset, drawbridge, { report = () => {}, handOver, ready, ...accepted } = {}) {
  const address = asset.getIssuer();
  const as = { source: address };
  const contract = asset.contractId(chain.network.passphrase);
  const made = await inspect(chain, asset, drawbridge);
  if (made.finished) return { after: made.finished };
  const before = ready ?? await preflight(chain, keys, asset, { ...made, ...accepted, drawbridge, handOver });

  for (const { spender } of before.allowances.open) {
    const { hash } = await chain.send(keys, new Contract(contract).call('approve',
      arg.address(address), arg.address(spender), arg.i128(0), arg.u32(0)), as);
    report({ step: 'Spending permission taken back', hash });
  }
  if (before.admin !== drawbridge) {
    const { hash } = before.admin === address
      ? await chain.send(keys, new Contract(contract).call('set_admin', arg.address(drawbridge)), as)
      : await handOver();
    report({ step: 'Drawbridge is the only admin', hash });
  }

  // One transaction, so there is no moment in which half of it is done.
  let { sales } = before;
  let hash;
  for (let attempt = 1; !hash; attempt++) {
    try {
      ({ hash } = await chain.send(keys, lockOperations(address, sales, before.rawSigners), as));
    } catch (error) {
      if (error.name !== 'Refused' || attempt === 3) throw error;
      // Somebody can buy from an open sale at this very moment. Then it changed.
      sales = await openOffers(chain, address);
    }
  }
  report({ step: 'Issuer locked, sales and extra keys removed', hash });

  const after = issuerPaths(await readIssuer(chain, asset), asset.code);
  const left = leftOpen(after);
  if (left.length) refuse(`Something can still print:\n${left.map((p) => `${p.name}: ${p.text}`).join('\n')}`);
  if (await chain.read(contract, 'admin') !== drawbridge) refuse('Drawbridge is not the admin');
  return { hash, before, after };
}

const assetOf = ({ code, issuer }) => (issuer ? new Asset(code, issuer) : Asset.native());

/** Ends every sale of the issuer, also of its other assets. Nobody could later. */
function lockOperations(issuer, sales, signers) {
  return [
    ...sales.map((o) => Operation.manageSellOffer({
      selling: assetOf(o.selling), buying: assetOf(o.buying), amount: '0', price: o.price, offerId: o.id,
    })),
    ...signers.filter((s) => s.key !== issuer).map(({ key, type }) => Operation.setOptions({
      signer: { ...signerOf(key, type), weight: 0 },
    })),
    Operation.setOptions({
      masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1,
    }),
  ];
}

/** What a Drawbridge that exists says about itself. */
async function inspect(chain, asset, drawbridge) {
  const contract = asset.contractId(chain.network.passphrase);
  const code = (await instances(chain, [drawbridge])).get(drawbridge)?.hash;
  if (KNOWN[code] !== 'Drawbridge') refuse('That contract is not this version of Drawbridge');
  const [config, bridges, holds, proposals, admin] = await Promise.all([
    ...['config', 'bridges', 'held_count', 'proposal_count'].map((view) => chain.read(drawbridge, view)),
    chain.read(contract, 'admin'),
  ]);
  if (config.token !== contract) refuse('That Drawbridge was made for another asset');
  if (admin === drawbridge) {
    // An earlier run got this far. Meanwhile the bridges work, so there can be
    // held mints, and they are no reason to leave the issuer unlocked.
    const now = issuerPaths(await readIssuer(chain, asset), asset.code);
    if (!leftOpen(now).length) return { finished: now };
  } else if (holds || proposals) {
    refuse('That Drawbridge was used before. Create a new one');
  }
  return { owner: config.owner, guardians: config.guardians, bridges };
}

/**
 * Refuses everything that would fail halfway or leave nobody in charge. Nothing
 * is sent. Works before a Drawbridge exists.
 */
export async function preflight(chain, keys, asset, {
  owner, guardians, bridges, drawbridge, handOver, acceptUnknown = false, acceptOthers = false,
}) {
  const address = asset.getIssuer();
  const contract = asset.contractId(chain.network.passphrase);
  const [before, admin, sales, others] = await Promise.all([
    readIssuer(chain, asset), ask(chain, contract, 'admin'), openOffers(chain, address), otherAssets(chain, asset),
    livingPeople(chain, { address, contract, owner, guardians, bridges }),
  ]);
  if (!before.account) refuse('The issuer account does not exist');

  const mine = [keys].flat().map((key) => before.account.signers.find((s) => s.key === key.publicKey())
    ?? refuse(`The key ${key.publicKey()} cannot sign for the issuer of that asset`));
  const weight = mine.reduce((sum, s) => sum + s.weight, 0);
  const needed = Math.max(before.account.medium, before.account.high, 1);
  if (weight < needed) refuse(`Locking needs keys with a weight of ${needed} together, and these have ${weight}. Add another key`);

  if (admin && admin !== address && admin !== drawbridge && !handOver) {
    refuse(`${admin} is the admin of the token contract. It has to hand that over first`);
  }
  if (!acceptUnknown && !before.allowances.complete) {
    refuse('An old spending permission could be missed, because public servers forget them after about 7 days. It ends by itself after about 180 days at most. If you know that there is none, say so');
  }
  await checkOthers(chain, others, acceptOthers);
  const rawSigners = (await chain.patiently(() => chain.horizon.loadAccount(address))).signers;
  if (lockOperations(address, sales, rawSigners).length > 100) refuse('Too many offers for one transaction. Cancel some first');
  return { ...before, admin, sales, rawSigners };
}

/** Everybody who gets a role has to exist, be somebody else, and be able to act. */
async function livingPeople(chain, { address, contract, owner, guardians, bridges }) {
  const people = [owner, ...guardians];
  const all = [...people, ...bridges];
  if (guardians.length < 2 || guardians.length > 9) refuse('A Drawbridge needs two to nine guardians');
  if (!bridges.length) refuse('Without a bridge nothing could ever be minted');
  if (new Set(all).size < all.length) refuse('The owner, the guardians and the bridges all have to be different');
  if (all.includes(address)) refuse('The issuer is locked for good, so it cannot be the owner, a guardian or a bridge');
  if (all.includes(contract)) refuse('The token contract cannot be the owner, a guardian or a bridge');
  const [accountOf, contractOf] = await Promise.all([
    accounts(chain, all.filter((p) => p.startsWith('G'))), instances(chain, all.filter((p) => p.startsWith('C'))),
  ]);
  for (const person of all) {
    if (person.startsWith('G')) {
      if (!accountOf.has(person)) refuse(`The account ${person} does not exist`);
      if (!whoSigns(accountOf.get(person))) refuse(`Nobody can sign for ${person}`);
    } else if (!contractOf.has(person) || contractOf.get(person).isAsset) {
      refuse(`${person} is not a live contract that could act`);
    }
  }
}

/** Other assets of the same issuer. The lock ends them too. */
async function otherAssets(chain, asset) {
  const { records } = await chain.patiently(() => chain.horizon.assets().forIssuer(asset.getIssuer()).limit(200).call());
  return records.filter((r) => r.asset_code !== asset.code).map((r) => new Asset(r.asset_code, r.asset_issuer));
}

async function checkOthers(chain, others, accepted) {
  if (!others.length) return;
  const names = others.map((o) => o.code).join(', ');
  if (!accepted) refuse(`The same issuer also made ${names}. The lock ends them for good: nobody could mint them any more. If you want that, say so`);
  await Promise.all(others.map(async (other) => {
    const [admin, { open }] = await Promise.all([
      ask(chain, other.contractId(chain.network.passphrase), 'admin'), openAllowances(chain, other, other.getIssuer()),
    ]);
    if ((admin && admin !== other.getIssuer()) || open.length) {
      refuse(`${other.code} of the same issuer could still be printed after the lock. Close its spending permissions and its contract admin first`);
    }
  }));
}

function signerOf(key, type) {
  switch (type) {
    case 'ed25519_public_key': return { ed25519PublicKey: key };
    case 'sha256_hash': return { sha256Hash: StrKey.decodeSha256Hash(key) };
    case 'preauth_tx': return { preAuthTx: StrKey.decodePreAuthTx(key) };
    case 'ed25519_signed_payload': return { ed25519SignedPayload: key };
    default: throw new Error(`Unknown signer type ${type}`);
  }
}
