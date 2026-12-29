// Hands an asset to Drawbridge and locks its issuer for good. A mistake here
// cannot be undone, so everything is looked at before the first transaction.
//
// Other people and programs may still sign for the issuer meanwhile. So first
// one transaction replaces all of its keys by one that only this setup has. What
// is read after that cannot change behind our back any more.
import {
  Asset, Contract, Keypair, Operation, StrKey, hash as sha256,
} from '@stellar/stellar-sdk';
import { arg } from './chain.mjs';
import { ask, instances, interfaceOf } from './contracts.mjs';
import { isMade } from './behind.mjs';
import {
  issuerPaths, leftOpen, openAllowances, openOffers, readIssuer,
} from './issuer.mjs';
import { KNOWN } from './known.mjs';
import { accounts, reach, whoSigns } from './signing.mjs';

const refuse = (reason) => { throw new Error(reason); };

/**
 * The key that signs for the issuer while the setup runs. It is made from the
 * given keys, so that another run with the same keys has it again, and nothing
 * is lost if this one breaks off. A program with one of those keys does not know it.
 */
function setupKey(keys, address) {
  const secrets = [keys].flat().map((key) => [...key.rawSecretKey()]).sort().flat();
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
  if (!before.alone) {
    const { hash } = await again(async () => {
      const account = (await accounts(chain, [address])).get(address);
      return chain.send(keys, replaceKeys(account.signers, own), as);
    });
    report({ step: 'Every other key of the issuer removed', hash });
  }

  // From here on nobody else can sign, so this is all there is.
  const { permissions } = await everything(chain, asset, own, accepted);
  for (const { contract, spender } of permissions) {
    const { hash } = await chain.send(own, new Contract(contract).call('approve',
      arg.address(address), arg.address(spender), arg.i128(0), arg.u32(0)), as);
    report({ step: 'Spending permission taken back', hash });
  }
  const contract = asset.contractId(chain.network.passphrase);
  const admin = await chain.read(contract, 'admin');
  if (admin !== drawbridge) {
    const { hash } = admin === address
      ? await chain.send(own, new Contract(contract).call('set_admin', arg.address(drawbridge)), as)
      : await handOver(own);
    report({ step: 'Drawbridge is the only admin', hash });
  }
  // One transaction, so there is no moment in which half of it is done. Somebody
  // can buy from an open sale at this very moment. Then it is tried again.
  const { hash } = await again(async () => (
    chain.send(own, endEverything(await openOffers(chain, await alone(chain, address, own)), own), as)));
  report({ step: 'Issuer locked, sales and extra keys removed', hash });

  const after = await readIssuer(chain, asset);
  const paths = issuerPaths(after, asset.code);
  const left = leftOpen(paths);
  if (left.length) refuse(`Something can still print:\n${left.map((p) => `${p.name}: ${p.text}`).join('\n')}`);
  if ((await openOffers(chain, after.account)).length) refuse('The issuer still sells something');
  if (await chain.read(contract, 'admin') !== drawbridge) refuse('Drawbridge is not the admin');
  return { hash, before, after: paths };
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

const isAlone = (account, own) => account.signers.length === 1 && account.signers[0].key === own.publicKey();

/** The issuer, once the server knows that only the setup can sign for it. */
const alone = (chain, address, own) => chain.patiently(async () => {
  const account = (await accounts(chain, [address])).get(address);
  if (!isAlone(account, own)) throw new Error('Somebody else can still sign for the issuer');
  return account;
});

/** All assets of the issuer and the spending permissions for them. */
async function everything(chain, asset, own, { acceptUnknown, acceptOthers }) {
  const account = await alone(chain, asset.getIssuer(), own);
  const others = await otherAssets(chain, asset, await openOffers(chain, account));
  await checkOthers(chain, others, { acceptOthers, acceptUnknown });
  const all = await Promise.all([asset, ...others].map(async (one) => {
    const { open } = await openAllowances(chain, one, account.address, account.changedAt);
    return open.map(({ spender }) => ({ contract: one.contractId(chain.network.passphrase), spender }));
  }));
  return { permissions: all.flat() };
}

const assetOf = ({ code, issuer }) => (issuer ? new Asset(code, issuer) : Asset.native());

const remove = (signers) => signers.filter((s) => !s.main).map((s) => Operation.setOptions({ signer: { ...signerOf(s), weight: 0 } }));

function replaceKeys(signers, own) {
  return [...remove(signers), Operation.setOptions({
    signer: { ed25519PublicKey: own.publicKey(), weight: 1 },
    masterWeight: 0,
    lowThreshold: 1,
    medThreshold: 1,
    highThreshold: 1,
  })];
}

/** Ends every sale of the issuer, also of its other assets. Nobody could later. */
function endEverything(sales, own) {
  return [
    ...sales.map((o) => Operation.manageSellOffer({
      selling: assetOf(o.selling), buying: assetOf(o.buying), amount: '0', price: o.price, offerId: o.id,
    })),
    Operation.setOptions({ signer: { ed25519PublicKey: own.publicKey(), weight: 0 } }),
  ];
}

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
  const [before, admin] = await Promise.all([
    readIssuer(chain, asset), ask(chain, contract, 'admin'),
    livingPeople(chain, { address, contract, owner, guardians, bridges, acceptContracts }),
  ]);
  const { account } = before;
  if (!account) refuse('The issuer account does not exist');

  // An earlier run may have stopped after it took over.
  const alone = isAlone(account, setupKey(keys, address));
  if (!alone) {
    const mine = [keys].flat().map((key) => account.signers.find((s) => s.key === key.publicKey())
      ?? refuse(`The key ${key.publicKey()} cannot sign for the issuer of that asset`));
    const weight = mine.reduce((sum, s) => sum + s.weight, 0);
    const needed = Math.max(account.low, account.medium, account.high, 1);
    if (weight < needed) refuse(`Locking needs keys with a weight of ${needed} together, and these have ${weight}. Add another key`);
  }
  if (admin && admin !== address && admin !== drawbridge && !handOver) {
    refuse(`${admin} is the admin of the token contract. It has to hand that over first`);
  }
  if (!acceptUnknown && !before.allowances.complete) refuse(OLD_PERMISSION);
  const sales = await openOffers(chain, account);
  await checkOthers(chain, await otherAssets(chain, asset, sales), { acceptOthers, acceptUnknown });
  if (sales.length > 99) refuse('Too many offers for one transaction. Cancel some first');
  await enoughLumens(chain, address, sales.length + account.signers.length);
  return { ...before, admin, sales, alone };
}
const OLD_PERMISSION = 'An old spending permission could be missed, because public servers forget them after about 7 days. It ends by itself after about 180 days at most. If you know that there is none, say so';

/** The setup's own key needs half a lumen while it is there, and transactions have a price. */
async function enoughLumens(chain, address, operations) {
  const account = await chain.patiently(() => chain.horizon.loadAccount(address));
  const { balance, selling_liabilities: promised } = account.balances.find((b) => b.asset_type === 'native');
  const locked = (2 + account.subentry_count + account.num_sponsoring - account.num_sponsored) * 0.5;
  const needed = 0.6 + 0.02 * operations;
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

/** Other assets of the same issuer, also those that it only sells. The lock ends them too. */
async function otherAssets(chain, asset, sales) {
  const codes = new Set(sales.filter((s) => s.selling.issuer === asset.getIssuer()).map((s) => s.selling.code));
  let page = await chain.patiently(() => chain.horizon.assets().forIssuer(asset.getIssuer()).limit(200).call());
  for (;;) {
    page.records.forEach((r) => codes.add(r.asset_code));
    if (page.records.length < 200) break;
    const last = page;
    page = await chain.patiently(() => last.next());
  }
  codes.delete(asset.code);
  return [...codes].map((code) => new Asset(code, asset.getIssuer()));
}

async function checkOthers(chain, others, { acceptOthers, acceptUnknown }) {
  if (!others.length) return;
  const names = others.map((o) => o.code).join(', ');
  if (!acceptOthers) refuse(`The same issuer also made ${names}. The lock ends them for good: nobody could mint them any more. If you want that, say so`);
  await Promise.all(others.map(async (other) => {
    const [admin, { complete }] = await Promise.all([
      ask(chain, other.contractId(chain.network.passphrase), 'admin'), openAllowances(chain, other, other.getIssuer()),
    ]);
    if (admin && admin !== other.getIssuer()) {
      refuse(`${other.code} of the same issuer could still be printed after the lock, because ${admin} is the admin of its token contract`);
    }
    if (!complete && !acceptUnknown) refuse(OLD_PERMISSION);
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
