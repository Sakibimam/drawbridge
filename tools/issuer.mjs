// Every way in which an issuer's own account can create units, even after a
// contract became the admin of its asset. `npm run ways` shows each one on
// testnet. Ceiling described the issuer's leftovers before us:
// https://github.com/mikemoulder/ceiling. This is our own implementation.
import {
  Asset, StrKey, nativeToScVal, scValToNative,
} from '@stellar/stellar-sdk';
import { arg, units } from './chain.mjs';
import { accounts, reach, whoSigns } from './signing.mjs';

/** The longest life the network allows an allowance: about half a year. */
export const LONGEST_ALLOWANCE = 3_110_400;
const LEDGERS_PER_QUESTION = 10_000;
const EVENTS_PER_ANSWER = 1000;

export function parseAsset(text) {
  const [address] = /\bG[A-Z2-7]{55}\b/.exec(text ?? '') ?? [];
  if (address && !StrKey.isValidEd25519PublicKey(address)) throw new Error('That issuer address has a typing mistake in it');
  const [, code, issuer] = /^\s*([A-Za-z0-9]{1,12})[:\-\s]+(G[A-Z2-7]{55})(?:-\d)?\s*$/.exec(text ?? '') ?? [];
  if (!code || !StrKey.isValidEd25519PublicKey(issuer)) throw new Error('Name the asset as CODE:ISSUER');
  return new Asset(code, issuer);
}

/** Reads everything about the issuer that matters for creating units. */
export async function readIssuer(chain, asset) {
  const issuer = asset.getIssuer();
  const [found, latest] = await Promise.all([accounts(chain, [issuer]), chain.latest()]);
  const account = found.get(issuer) ?? null;
  const offers = await openOffers(chain, account, asset);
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

/** All units of a classic asset, from what Horizon counts. */
export const inExistence = (r) => [r.balances.authorized, r.balances.authorized_to_maintain_liabilities, r.balances.unauthorized,
  r.claimable_balances_amount, r.liquidity_pools_amount, r.contracts_amount]
  .reduce((sum, v) => sum + BigInt((v ?? '0').replace('.', '')), 0n);

/**
 * Offers of one asset, or everything that the account sells. A new offer changes
 * the account, so Horizon has to know at least the account's last change.
 */
export async function openOffers(chain, account, asset) {
  if (!account?.belongings) return [];
  await chain.caughtUp(account.changedAt);
  const found = [];
  const questions = chain.horizon.offers().seller(account.address).limit(200);
  let page = await chain.patiently(() => (asset ? questions.selling(asset) : questions).call());
  while (page.records.length) {
    found.push(...page.records);
    const last = page;
    page = page.records.length < 200 ? { records: [] } : await chain.patiently(() => last.next());
  }
  return found.map((o) => ({
    id: o.id,
    amount: o.amount,
    selling: { code: o.selling.asset_code ?? 'XLM', issuer: o.selling.asset_issuer },
    price: o.price_r,
    buying: { code: o.buying.asset_code ?? 'XLM', issuer: o.buying.asset_issuer },
  }));
}

/** The ledger of the last thing that a locked issuer signed. */
async function lastSigned(chain, { address, changedAt }, latest) {
  if (latest - changedAt > LONGEST_ALLOWANCE) return changedAt;
  await chain.caughtUp(changedAt);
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
export async function openAllowances(chain, assets, issuer, atLeast = 0) {
  const contracts = [assets].flat().map((asset) => asset.contractId(chain.network.passphrase));
  const { oldestLedger, latestLedger } = await chain.patiently(async () => {
    const health = await chain.rpc.getHealth();
    if (health.latestLedger < atLeast) throw new Error('The server is behind');
    return health;
  });
  // The server drops old ledgers while we read, so keep a distance.
  const startLedger = oldestLedger + 50;
  // Ledgers take 5 seconds or more, so this is never too early.
  const since = new Date(Date.now() - (latestLedger - startLedger) * 5000);
  const topic = [
    nativeToScVal('approve', { type: 'symbol' }).toXDR('base64'),
    arg.address(issuer).toXDR('base64'), '*', '*',
  ];
  // Only the network's own token contracts are asked, because any other contract
  // could answer with something made up. A question has room for 5 filters with 5
  // contracts each.
  const parted = (all, size) => Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));
  const questions = parted(parted(contracts, 5).map((contractIds) => ({ type: 'contract', contractIds, topics: [topic] })), 5);
  const found = new Set();
  // A server looks at 10,000 ledgers per question at most, so ask for all parts at once.
  const parts = [];
  for (let from = startLedger; from <= latestLedger; from += LEDGERS_PER_QUESTION) {
    questions.forEach((filters) => parts.push([from, Math.min(from + LEDGERS_PER_QUESTION, latestLedger + 1), filters]));
  }
  await Promise.all(parts.map(async ([from, to, filters]) => {
    let page = await chain.patiently(() => chain.rpc.getEvents({ startLedger: from, endLedger: to, filters, limit: EVENTS_PER_ANSWER }));
    for (;;) {
      page.events.forEach((event) => found.add(`${event.contractId} ${scValToNative(event.topic[2])}`));
      const { cursor } = page;
      const reached = cursor ? Number(BigInt(cursor.split('-')[0]) >> 32n) : to;
      if (page.events.length < EVENTS_PER_ANSWER && reached >= to - 1) break;
      page = await chain.patiently(() => chain.rpc.getEvents({ cursor, filters, limit: EVENTS_PER_ANSWER }));
      if (page.cursor === cursor) break;
    }
  }));
  const open = [];
  for (const [contract, spender] of [...found].map((both) => both.split(' '))) {
    const amount = await chain.read(contract, 'allowance', arg.address(issuer), arg.address(spender));
    if (amount > 0n) open.push({ contract, spender, amount });
  }
  return { open, since, complete: await isYounger(chain, issuer, startLedger) };
}

/** True only if the account was created after `ledger`. */
async function isYounger(chain, issuer, ledger) {
  let first;
  try {
    first = await chain.patiently(() => chain.horizon.operations().forAccount(issuer).order('asc').limit(1).call());
  } catch (error) {
    // There never was such an account.
    if (error.response?.status === 404) return false;
    throw error;
  }
  const created = first.records[0];
  return created?.type === 'create_account' && created.account === issuer
    && Number(BigInt(created.paging_token) >> 32n) >= ledger;
}

/** Paths that are known to work, or that may work for all we can see. Old allowances aside. */
export const leftOpen = (paths) => paths.filter((p) => p.state !== 'closed'
  && !(p.id === 'allowance' && p.state === 'unknown'));
