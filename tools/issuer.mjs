// Every way in which an issuer's own account can create units, even after a
// contract became the admin of its asset. `npm run ways` shows each one on
// testnet. Ceiling described the issuer's leftovers before us:
// https://github.com/mikemoulder/ceiling. This is our own implementation.
import {
  Asset, Contract, Operation, StrKey, nativeToScVal, scValToNative,
} from '@stellar/stellar-sdk';
import { arg, units } from './chain.mjs';
import { instances } from './contracts.mjs';
import { KNOWN } from './known.mjs';
import { accounts, reach, whoSigns } from './signing.mjs';

/** The longest life the network allows an allowance: about half a year. */
export const LONGEST_ALLOWANCE = 3_110_400;
const LEDGERS_PER_QUESTION = 10_000;
const EVENTS_PER_ANSWER = 1000;

export function parseAsset(text) {
  const [, code, issuer] = /^\s*([A-Za-z0-9]{1,12})[:\-\s]+(G[A-Z2-7]{55})(?:-\d)?\s*$/.exec(text ?? '') ?? [];
  if (!code || !StrKey.isValidEd25519PublicKey(issuer)) throw new Error('Name the asset as CODE:ISSUER');
  return new Asset(code, issuer);
}

/** Reads everything about the issuer that matters for creating units. */
export async function readIssuer(chain, asset) {
  const issuer = asset.getIssuer();
  const [found, offers, latest] = await Promise.all([
    accounts(chain, [issuer]), openOffers(chain, asset),
    chain.latest(),
  ]);
  const account = found.get(issuer) ?? null;
  const silentSince = account && reach(account).fewestOfAll === Infinity
    ? await lastSigned(chain, account, latest.sequence) : null;
  // The issuer signs every allowance, so a long silence proves there is none.
  const none = silentSince !== null && latest.sequence - silentSince > LONGEST_ALLOWANCE;
  const allowances = none ? { open: [], complete: true } : await openAllowances(chain, asset, issuer);
  return { issuer, account, offers, allowances };
}

/** Judges what was read. Never says "closed" about something it could not see. */
export function issuerPaths({ account, offers, allowances }, code = 'units') {
  if (!account) {
    return [{
      id: 'deleted-issuer',
      name: 'A deleted issuer account',
      state: 'open',
      text: 'The issuer account does not exist. Anyone can create it again, and then its first key can print.',
    }, ...offerAndAllowance(offers, allowances, code)];
  }
  const { fewest, fewestOfAll, oneTime, needed } = reach(account);
  const who = whoSigns(account);
  const kinds = {
    secret: ['secret-word', 'A secret word', 'Whoever learns the secret word can print.'],
    message: ['signed-message', 'A signed message', 'Whoever holds one certain signed message can print.'],
  };
  const paths = [{
    id: 'issuer-keys',
    name: 'The issuer\'s own keys',
    state: who ? 'open' : 'closed',
    text: who
      ? `${capital(who)} can print any amount. No contract is asked.`
      : 'Locked. No key can sign for the issuer.',
  }];
  for (const kind of ['secret', 'message']) {
    const some = oneTime.filter((s) => s.kind === kind);
    const [id, name, text] = kinds[kind];
    const enough = some.some((s) => s.weight >= needed);
    if (some.length) {
      paths.push({
        id,
        name,
        state: enough || fewestOfAll < fewest ? 'open' : 'closed',
        text: enough ? text : 'It is too weak alone. It only helps other signers.',
      });
    }
  }
  const approved = oneTime.filter((s) => s.kind === 'approved');
  if (approved.length) {
    paths.push({
      id: 'approved-transaction',
      name: 'A transaction approved in advance',
      state: 'unknown',
      text: `${approved.length} waiting. Anyone who has it can send it, even after the keys are locked. Nobody can see what it does before that.`,
    });
  }
  return [...paths, ...offerAndAllowance(offers, allowances, code)];
}

function offerAndAllowance(offers, allowances, code) {
  const paths = offers.map((offer) => ({
    id: 'open-offer',
    name: 'An open sale by the issuer',
    state: 'capped',
    most: { amount: BigInt(offer.amount.replace('.', '')) },
    text: `Anyone who pays ${price(offer.price)} ${offer.buying.code} for each one can create up to ${units(offer.amount.replace('.', ''))} ${code}. This needs no signature from the issuer.`,
    next: offer.buying.issuer ? `${offer.buying.code}:${offer.buying.issuer}` : undefined,
    offer,
  }));
  if (!offers.length) {
    paths.push({ id: 'open-offer', name: 'An open sale by the issuer', state: 'closed', text: 'The issuer sells nothing on the exchange.' });
  }
  for (const { spender, amount } of allowances.open) {
    paths.push({
      id: 'allowance',
      name: 'A spending permission from the issuer',
      state: 'capped',
      most: { amount },
      text: `${short(spender)} can create ${units(amount)} ${code} by spending from the issuer.`,
      spender,
    });
  }
  // Finding one does not mean that there is no older one.
  if (!allowances.open.length || !allowances.complete) {
    paths.push({
      id: 'allowance',
      name: 'A spending permission from the issuer',
      state: allowances.complete ? 'closed' : 'unknown',
      text: allowances.complete
        ? 'There is none.'
        : `${allowances.open.length ? 'There can be older ones.' : 'None is visible.'} We see those given since ${allowances.since.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}. Public servers forget the rest, and one can live for half a year.`,
    });
  }
  return paths;
}

const price = ({ n, d }) => {
  const value = Number(n) / Number(d);
  return value >= 0.001 ? String(Number(value.toPrecision(4))) : value.toFixed(12).replace(/(\.0*[1-9]{1,3}).*$/, '$1');
};
export const short = (address) => `${address.slice(0, 4)}…${address.slice(-4)}`;
const capital = (text) => text[0].toUpperCase() + text.slice(1);

async function openOffers(chain, asset) {
  const found = [];
  let page = await chain.patiently(() => chain.horizon.offers()
    .seller(asset.getIssuer()).selling(asset).limit(200).call());
  while (page.records.length) {
    found.push(...page.records);
    page = page.records.length < 200 ? { records: [] } : await page.next();
  }
  return found.map((o) => ({
    id: o.id,
    amount: o.amount,
    price: o.price_r,
    buying: { code: o.buying.asset_code ?? 'XLM', issuer: o.buying.asset_issuer },
  }));
}

/** The ledger of the last thing that a locked issuer signed. */
async function lastSigned(chain, { address, changedAt }, latest) {
  if (latest - changedAt > LONGEST_ALLOWANCE) return changedAt;
  let page = await chain.patiently(() => chain.horizon.operations()
    .forAccount(address).order('desc').limit(200).call());
  for (let i = 0; i < 5; i++) {
    for (const operation of page.records) {
      const ledger = Number(BigInt(operation.paging_token) >> 32n);
      if (operation.source_account === address || latest - ledger > LONGEST_ALLOWANCE) return ledger;
    }
    if (page.records.length < 200) break;
    page = await page.next();
  }
  return latest;
}

/** Allowances can only be looked up by spender, so spenders come from past events. */
async function openAllowances(chain, asset, issuer) {
  const contract = asset.contractId(chain.network.passphrase);
  const { oldestLedger, latestLedger } = await chain.patiently(() => chain.rpc.getHealth());
  // The server drops old ledgers while we read, so keep a distance.
  const startLedger = oldestLedger + 50;
  // Ledgers take 5 seconds or more, so this is never too early.
  const since = new Date(Date.now() - (latestLedger - startLedger) * 5000);
  const topic = [
    nativeToScVal('approve', { type: 'symbol' }).toXDR('base64'),
    arg.address(issuer).toXDR('base64'), '*', '*',
  ];
  const filters = [{ type: 'contract', contractIds: [contract], topics: [topic] }];
  const spenders = new Set();
  // A server looks at 10,000 ledgers per question at most, so ask for all parts at once.
  const parts = [];
  for (let from = startLedger; from <= latestLedger; from += LEDGERS_PER_QUESTION) {
    parts.push([from, Math.min(from + LEDGERS_PER_QUESTION, latestLedger + 1)]);
  }
  await Promise.all(parts.map(async ([from, to]) => {
    let page = await chain.patiently(() => chain.rpc.getEvents({ startLedger: from, endLedger: to, filters, limit: EVENTS_PER_ANSWER }));
    for (;;) {
      page.events.forEach((event) => spenders.add(scValToNative(event.topic[2])));
      const { cursor } = page;
      const reached = cursor ? Number(BigInt(cursor.split('-')[0]) >> 32n) : to;
      if (page.events.length < EVENTS_PER_ANSWER && reached >= to - 1) break;
      page = await chain.patiently(() => chain.rpc.getEvents({ cursor, filters, limit: EVENTS_PER_ANSWER }));
      if (page.cursor === cursor) break;
    }
  }));
  const open = [];
  for (const spender of spenders) {
    const amount = await chain.read(contract, 'allowance', arg.address(issuer), arg.address(spender));
    if (amount > 0n) open.push({ spender, amount });
  }
  return { open, since, complete: await isYounger(chain, issuer, startLedger) };
}

/** True only if the account was created after `ledger`. */
async function isYounger(chain, issuer, ledger) {
  const first = await chain.patiently(() => chain.horizon.operations().forAccount(issuer).order('asc').limit(1).call());
  const created = first.records[0];
  return created?.type === 'create_account' && created.account === issuer
    && Number(BigInt(created.paging_token) >> 32n) >= ledger;
}

/** Paths that are known to work, or that may work for all we can see. Old allowances aside. */
export const leftOpen = (paths) => paths.filter((p) => p.state !== 'closed'
  && !(p.id === 'allowance' && p.state === 'unknown'));

/**
 * Hands the asset to Drawbridge and locks the issuer for good. `key` is a key
 * that can sign for the issuer. If another contract is the admin today,
 * `handOver` has to make that contract let go.
 * `report` tells what each step did. Throws if anything is left at the end.
 */
export async function lock(chain, key, asset, drawbridge, { report = () => {}, handOver, acceptUnknown = false } = {}) {
  const address = asset.getIssuer();
  const as = { source: address };
  const contract = asset.contractId(chain.network.passphrase);
  // Everything that could go wrong is looked at before the first transaction.
  const before = await inspect(chain, key, asset, drawbridge, { handOver, acceptUnknown });
  if (before.finished) return { before, after: before.finished };

  for (const { spender } of before.allowances.open) {
    const { hash } = await chain.send(key, new Contract(contract).call('approve',
      arg.address(address), arg.address(spender), arg.i128(0), arg.u32(0)), as);
    report({ step: 'Spending permission taken back', hash });
  }
  if (before.admin !== drawbridge) {
    const { hash } = before.admin === address
      ? await chain.send(key, new Contract(contract).call('set_admin', arg.address(drawbridge)), as)
      : await handOver();
    report({ step: 'Drawbridge is the only admin', hash });
  }

  // One transaction, so there is no moment in which half of it is done.
  let { offers } = before;
  let hash;
  for (let attempt = 1; !hash; attempt++) {
    try {
      ({ hash } = await chain.send(key, lockOperations(asset, offers, before.rawSigners), as));
    } catch (error) {
      if (error.name !== 'Refused' || attempt === 3) throw error;
      // Somebody can buy from an open sale at this very moment. Then it changed.
      offers = await openOffers(chain, asset);
    }
  }
  report({ step: 'Issuer locked, sales and extra keys removed', hash });

  const after = issuerPaths(await readIssuer(chain, asset), asset.code);
  const left = leftOpen(after);
  if (left.length) throw new Error(`Something can still print:\n${left.map((p) => `${p.name}: ${p.text}`).join('\n')}`);
  if (await chain.read(contract, 'admin') !== drawbridge) throw new Error('Drawbridge is not the admin');
  return { hash, before, after };
}

function lockOperations(asset, offers, signers) {
  return [
    ...offers.map((o) => Operation.manageSellOffer({
      selling: asset,
      buying: o.buying.issuer ? new Asset(o.buying.code, o.buying.issuer) : Asset.native(),
      amount: '0',
      price: o.price,
      offerId: o.id,
    })),
    ...signers.filter((s) => s.key !== asset.getIssuer()).map(({ key: signer, type }) => Operation.setOptions({
      signer: { ...signerOf(signer, type), weight: 0 },
    })),
    Operation.setOptions({
      masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1,
    }),
  ];
}

/** Refuses a lock that would fail halfway or leave nobody in charge. */
async function inspect(chain, key, asset, drawbridge, { handOver, acceptUnknown }) {
  const address = asset.getIssuer();
  const contract = asset.contractId(chain.network.passphrase);
  const code = (await instances(chain, [drawbridge])).get(drawbridge)?.hash;
  if (KNOWN[code] !== 'Drawbridge') throw new Error('That contract is not this version of Drawbridge');
  const [config, bridges, holds, proposals, before, admin] = await Promise.all([
    ...['config', 'bridges', 'held_count', 'proposal_count'].map((view) => chain.read(drawbridge, view)),
    readIssuer(chain, asset), chain.read(contract, 'admin'),
  ]);
  if (config.token !== contract) throw new Error('That Drawbridge was made for another asset');
  if (!bridges.length) throw new Error('That Drawbridge has no bridge, so nothing could ever be minted');
  // An earlier run may have got this far and lost its connection.
  const now = issuerPaths(before, asset.code);
  if (admin === drawbridge && !leftOpen(now).length) return { ...before, finished: now };
  if (holds || proposals) throw new Error('That Drawbridge was used before. Create a new one');

  const mine = before.account?.signers.find((s) => s.key === key.publicKey());
  if (!mine) throw new Error('This key cannot sign for the issuer of that asset');
  const needed = Math.max(before.account.medium, before.account.high, 1);
  if (mine.weight < needed) {
    throw new Error(`Locking needs keys with a weight of ${needed}, and this one has ${mine.weight}. Give it more weight first`);
  }
  const people = [config.owner, ...config.guardians];
  if (people.includes(address)) throw new Error('The issuer is locked for good, so it cannot be the owner or a guardian');
  const found = await accounts(chain, people.filter((p) => p.startsWith('G')));
  for (const [person, account] of found) {
    if (!whoSigns(account)) throw new Error(`Nobody can sign for ${person}, so it cannot be the owner or a guardian`);
  }
  if (config.owner.startsWith('G') && !found.has(config.owner)) throw new Error('The account of the owner does not exist');
  if (admin !== address && admin !== drawbridge && !handOver) {
    throw new Error(`${admin} is the admin of the token contract. It has to hand that over first`);
  }
  if (!acceptUnknown && !before.allowances.complete) {
    throw new Error('An old spending permission could be missed, because public servers forget them after about 7 days');
  }
  const rawSigners = (await chain.patiently(() => chain.horizon.loadAccount(address))).signers;
  if (lockOperations(asset, before.offers, rawSigners).length > 100) {
    throw new Error('Too many offers for one transaction. Cancel some first');
  }
  return { ...before, admin, rawSigners };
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
