// Hands an asset to Drawbridge and locks its issuer for good. A mistake here
// cannot be undone, so everything is looked at before the first transaction.
//
// Other people and programs may still sign for the issuer meanwhile. So first
// one transaction replaces all of its keys by one that only this setup has. What
// is read after that cannot change behind our back any more. If it finds something
// that it must not lock, it gives the keys back.
import {
  Asset, Contract, Keypair, Operation, StrKey, hash as sha256,
} from '@stellar/stellar-sdk';
import { arg } from './chain.mjs';
import { ask, instances, interfaceOf } from './contracts.mjs';
import { isMade } from './behind.mjs';
import {
  inExistence, issuerPaths, leftOpen, openAllowances, openOffers, readIssuer,
} from './issuer.mjs';
import { KNOWN } from './known.mjs';
import { accounts, reach, whoSigns } from './signing.mjs';

const refuse = (reason) => { throw Object.assign(new Error(reason), { refusal: true }); };

const unique = (keys) => [...new Map([keys].flat().map((key) => [key.publicKey(), key])).values()];

/**
 * The key that signs for the issuer while the setup runs. It is made from the
 * given keys, so that another run with the same keys has it again, and nothing
 * is lost if this one breaks off. A program with one of those keys does not know it.
 */
export function setupKey(keys, address) {
  const secrets = unique(keys).map((key) => [...key.rawSecretKey()]).sort().flat();
  return Keypair.fromRawEd25519Seed(sha256(Uint8Array.from([...new TextEncoder().encode(`Drawbridge setup of ${address}`), ...secrets])));
}

/**
 * `keys` is one key that can sign for the issuer, or several that can together.
 * If another contract is the admin today, `handOver` has to make it let go. It
 * gets the key that signs for the issuer then.
 * `report` tells what each step did. Throws if anything is left at the end.
 * If it stopped halfway, calling it again goes on.
 */
export async function lock(chain, keys, asset, drawbridge, { report = () => {}, handOver, ready, ...accepted } = {}) {
  const address = asset.getIssuer();
  const as = { source: address };
  const made = await inspect(chain, asset, drawbridge);
  if (made.finished) return { after: made.finished };
  const before = ready ?? await preflight(chain, keys, asset, { ...made, ...accepted, drawbridge, handOver });

  const own = setupKey(keys, address);
  let original;
  if (!before.alone) {
    const { hash } = await again(async () => {
      original = (await accounts(chain, [address])).get(address);
      return chain.send(before.signing, replaceKeys(original.signers, own), as);
    });
    report({ step: 'Every other key of the issuer removed', hash });
  }

  const contract = asset.contractId(chain.network.passphrase);
  try {
    // From here on nobody else can sign, so this is all there is.
    const { admin, permissions } = await everything(chain, asset, own, { ...accepted, drawbridge, handOver });
    for (const permission of permissions) {
      const { hash } = await chain.send(own, new Contract(permission.contract).call('approve',
        arg.address(address), arg.address(permission.spender), arg.i128(0), arg.u32(0)), as);
      report({ step: 'Spending permission taken back', hash });
    }
    if (admin !== drawbridge) {
      const { hash } = admin === address
        ? await chain.send(own, new Contract(contract).call('set_admin', arg.address(drawbridge)), as)
        : await handOver(own);
      // Some contracts only announce a new admin at first.
      if (await chain.read(contract, 'admin') !== drawbridge) refuse('The admin of the token contract did not hand over');
      report({ step: 'Drawbridge is the only admin', hash });
    }
  } catch (error) {
    // After a lost connection, another run goes on. After a refusal it could not.
    if (!error.refusal && error.name !== 'Refused') throw error;
    if (await chain.read(contract, 'admin') === drawbridge) throw error;
    await giveBack(chain, keys, asset, original).catch((second) => {
      const had = original?.signers.map((s) => `${s.key} (${s.weight})`).join(', ');
      throw new Error(`${error.message}. The issuer could not get its keys back: ${second.message}. Repeat that with --give-back.${had ? ` Its keys were ${had}` : ''}`);
    });
    refuse(`${error.message}. Nothing was locked, and ${original ? 'the issuer has its keys back' : 'the keys that you gave can sign for the issuer again'}`);
  }
  // More than a hundred sales do not fit into one transaction.
  for (;;) {
    const sales = await openOffers(chain, await alone(chain, address, own));
    if (sales.length < 100) break;
    await again(async () => chain.send(own, endSales((await openOffers(chain, await alone(chain, address, own))).slice(0, 100)), as));
  }
  // The rest is one transaction. Somebody
  // can buy from an open sale at this very moment. Then it is tried again.
  const { hash } = await again(async () => (
    chain.send(own, [...endSales(await openOffers(chain, await alone(chain, address, own))), removeKey(own)], as)));
  report({ step: 'Issuer locked, sales and extra keys removed', hash });

  const after = await readIssuer(chain, asset);
  const paths = issuerPaths(after, asset.code);
  const left = leftOpen(paths);
  if (left.length) refuse(`Something can still print:\n${left.map((p) => `${p.name}: ${p.text}`).join('\n')}`);
  if ((await openOffers(chain, after.account)).length) refuse('The issuer still sells something');
  if (await chain.read(contract, 'admin') !== drawbridge) refuse('Drawbridge is not the admin');
  return { hash, before, after: paths };
}

/**
 * Undoes the first step of the setup. Without `original`, which only the run that
 * did it knows, the given keys can sign again, all of them together.
 */
export async function giveBack(chain, keys, asset, original) {
  const address = asset.getIssuer();
  const own = setupKey(keys, address);
  await alone(chain, address, own);
  const given = unique(keys);
  // One transaction cannot carry more signatures.
  const together = Math.min(given.length, 20);
  const { signers, low, medium, high } = original ?? {
    signers: given.map((key) => ({ kind: 'key', key: key.publicKey(), weight: 1, main: key.publicKey() === address })),
    low: together,
    medium: together,
    high: together,
  };
  return chain.send(own, [
    removeKey(own),
    ...signers.filter((s) => !s.main).map((s) => Operation.setOptions({ signer: { ...signerOf(s), weight: s.weight } })),
    Operation.setOptions({
      masterWeight: signers.find((s) => s.main)?.weight ?? 0, lowThreshold: low, medThreshold: medium, highThreshold: high,
    }),
  ], { source: address });
}

async function again(action) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (error.name !== 'Refused' || attempt === 3) throw error;
    }
  }
}

const ALL = 255;
const isOurs = ({ signers, low, medium, high }, own) => signers.some((s) => s.key === own.publicKey()
  && s.weight >= Math.max(low, medium, high));

/**
 * The issuer, once nobody but the setup can sign for it. A key that somebody added
 * in the very moment of the takeover is still there and has to go too.
 */
async function alone(chain, address, own) {
  for (let i = 0; i < 10; i++) {
    const account = await chain.patiently(async () => {
      const now = (await accounts(chain, [address])).get(address);
      if (!isOurs(now, own)) throw new Error('The issuer does not know the key of this setup');
      return now;
    });
    const others = account.signers.filter((s) => s.key !== own.publicKey());
    if (!others.length) return account;
    await chain.send(own, [...remove(others), Operation.setOptions({ masterWeight: 0 })], { source: address })
      .catch((error) => { if (error.name !== 'Refused') throw error; });
  }
  throw new Error('Somebody goes on adding keys to the issuer');
}

/** All assets of the issuer and the spending permissions for them. */
async function everything(chain, asset, own, { acceptOthers, drawbridge, handOver }) {
  const account = await alone(chain, asset.getIssuer(), own);
  const admin = await chain.read(asset.contractId(chain.network.passphrase), 'admin');
  if (![account.address, drawbridge].includes(admin) && !handOver) refuse(foreign(admin));
  const others = await otherAssets(chain, asset, await openOffers(chain, account), account);
  await checkOthers(chain, others, acceptOthers);
  const { open } = await openAllowances(chain, [asset, ...others], account.address, account.changedAt);
  return { admin, permissions: open };
}

const foreign = (admin) => `${admin} is the admin of the token contract. It has to hand that over first`;

const assetOf = ({ code, issuer }) => (issuer ? new Asset(code, issuer) : Asset.native());

const removeKey = (key) => Operation.setOptions({ signer: { ed25519PublicKey: key.publicKey(), weight: 0 } });
const remove = (signers) => signers.filter((s) => !s.main).map((s) => Operation.setOptions({ signer: { ...signerOf(s), weight: 0 } }));

function replaceKeys(signers, own) {
  return [...remove(signers), Operation.setOptions({
    signer: { ed25519PublicKey: own.publicKey(), weight: ALL },
    masterWeight: 0,
    lowThreshold: ALL,
    medThreshold: ALL,
    highThreshold: ALL,
  })];
}

/** Ends every sale of the issuer, also of its other assets. Nobody could later. */
const endSales = (sales) => sales.map((o) => Operation.manageSellOffer({
  selling: assetOf(o.selling), buying: assetOf(o.buying), amount: '0', price: o.price, offerId: o.id,
}));

/** What a Drawbridge that exists says about itself. */
export async function inspect(chain, asset, drawbridge) {
  const contract = asset.contractId(chain.network.passphrase);
  const code = (await instances(chain, [drawbridge])).get(drawbridge)?.hash;
  if (KNOWN[code] !== 'Drawbridge') refuse('That contract is not this version of Drawbridge');
  if (!await isMade(chain, drawbridge)) refuse('That Drawbridge was not created by the foundry, so it can have hidden settings. Create a new one');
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
  owner, guardians, bridges, drawbridge, handOver, acceptUnknown = false, acceptOthers = false, acceptContracts = false,
}) {
  const address = asset.getIssuer();
  const contract = asset.contractId(chain.network.passphrase);
  const [before, admin] = await Promise.all([readIssuer(chain, asset), ask(chain, contract, 'admin')]);
  const { account } = before;
  if (!account) refuse('The issuer account does not exist');
  if (reach(account).fewestOfAll === Infinity) refuse('Nobody can sign for that issuer any more. It is locked already');
  // Once Drawbridge has the asset, an unlocked issuer is worse than any of these.
  if (!drawbridge || admin !== drawbridge) {
    await livingPeople(chain, { address, contract, owner, guardians, bridges, acceptContracts });
  }

  // An earlier run may have stopped after it took over.
  const alone = isOurs(account, setupKey(keys, address));
  const signing = [];
  if (!alone) {
    const mine = unique(keys).map((key) => ({
      key,
      weight: account.signers.find((s) => s.key === key.publicKey())?.weight
        ?? refuse(`The key ${key.publicKey()} cannot sign for the issuer of that asset. If an earlier run stopped halfway, give exactly the same keys as then`),
    })).sort((a, b) => b.weight - a.weight);
    // Replacing the keys takes the high threshold. After that the new key can do all.
    const needed = Math.max(account.low, account.high, 1);
    let weight = 0;
    // The network refuses a signature that is not needed.
    for (const one of mine) {
      if (weight < needed) signing.push(one.key);
      weight += one.weight;
    }
    if (weight < needed) refuse(`Locking needs keys with a weight of ${needed} together, and these have ${weight}. Add another key`);
  }
  if (admin && admin !== address && admin !== drawbridge && !handOver) {
    refuse(foreign(admin));
  }
  if (!acceptUnknown && !before.allowances.complete) refuse(OLD_PERMISSION);
  const sales = await openOffers(chain, account);
  await checkOthers(chain, await otherAssets(chain, asset, sales, account), acceptOthers);
  await enoughLumens(chain, address, sales.length + account.signers.length);
  return { ...before, admin, alone, signing };
}
const OLD_PERMISSION = 'An old spending permission could be missed, because public servers forget them after about 7 days. It ends by itself after about 180 days at most. If you know that there is none, say so';

/** The setup's own key needs half a lumen while it is there, and transactions have a price. */
async function enoughLumens(chain, address, operations) {
  const account = await chain.patiently(() => chain.horizon.loadAccount(address));
  const { balance, selling_liabilities: promised } = account.balances.find((b) => b.asset_type === 'native');
  const locked = (2 + account.subentry_count + account.num_sponsoring - account.num_sponsored) * 0.5;
  // Keys that somebody else pays for cost the issuer half a lumen when they come back.
  const sponsored = account.signers.filter((s) => s.sponsor).length;
  const needed = 0.6 + 0.02 * operations + 0.5 * sponsored;
  if (balance - promised - locked < needed) refuse(`The issuer needs ${needed.toFixed(1)} lumens that it can spend, for the setup. Send it some first`);
}

/** Everybody who gets a role has to exist, be somebody else, and be able to act. */
async function livingPeople(chain, { address, contract, owner, guardians, bridges, acceptContracts }) {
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
  // One key in two roles would make it look as if two people had to agree.
  const holds = new Map();
  for (const person of people.filter((p) => p.startsWith('G'))) {
    const account = accountOf.get(person);
    for (const { key } of account.signers.filter((s) => s.kind === 'key' && s.weight >= reach(account).needed)) {
      if (holds.has(key)) refuse(`The same key can sign for ${holds.get(key)} and for ${person}. The owner and the guardians need keys of their own`);
      holds.set(key, person);
    }
  }
  if (acceptContracts) return;
  await Promise.all(people.filter((p) => p.startsWith('C')).map(async (person) => {
    const { functions } = await interfaceOf(chain, person, contractOf.get(person).hash);
    if (!functions.has('__check_auth')) refuse(`${person} is a contract, but no contract wallet. It may never be able to act as the owner or a guardian. If you know that it can, say so`);
  }));
}

/**
 * Other assets of the same issuer, also those that it only sells. The lock ends
 * them too. Anybody can open a trust line to a name that the issuer never used, so
 * one of which nothing exists is not `used`.
 */
async function otherAssets(chain, asset, sales, { changedAt }) {
  await chain.caughtUp(changedAt);
  const codes = new Map(sales.filter((s) => s.selling.issuer === asset.getIssuer()).map((s) => [s.selling.code, true]));
  let page = await chain.patiently(() => chain.horizon.assets().forIssuer(asset.getIssuer()).limit(200).call());
  for (;;) {
    page.records.forEach((r) => codes.set(r.asset_code, codes.has(r.asset_code) || inExistence(r) > 0n));
    if (page.records.length < 200) break;
    const last = page;
    page = await chain.patiently(() => last.next());
  }
  codes.delete(asset.code);
  return [...codes].map(([code, used]) => Object.assign(new Asset(code, asset.getIssuer()), { used }));
}

async function checkOthers(chain, others, acceptOthers) {
  const names = others.filter((o) => o.used).map((o) => o.code).join(', ');
  if (names && !acceptOthers) refuse(`The same issuer also made ${names}. The lock ends them for good: nobody could mint them any more. If you want that, say so`);
  await Promise.all(others.map(async (other) => {
    const admin = await ask(chain, other.contractId(chain.network.passphrase), 'admin');
    if (admin && admin !== other.getIssuer()) {
      refuse(`${other.code} of the same issuer could still be printed after the lock, because ${admin} is the admin of its token contract`);
    }
  }));
}

function signerOf({ kind, key }) {
  switch (kind) {
    case 'key': return { ed25519PublicKey: key };
    case 'secret': return { sha256Hash: StrKey.decodeSha256Hash(key) };
    case 'approved': return { preAuthTx: StrKey.decodePreAuthTx(key) };
    default: return { ed25519SignedPayload: key };
  }
}
