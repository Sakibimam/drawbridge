// Suggests a limit from what a token really minted. Free public servers keep
// about 7 days of events, so that is what the suggestion is based on.
import { nativeToScVal, scValToNative } from '@stellar/stellar-sdk';

const DAY = 86_400;
const LEDGERS_PER_QUESTION = 10_000;
const EVENTS_PER_ANSWER = 1000;
/** Beyond this the token is so busy that reading on would take minutes. */
const MOST_PAGES = 15;

/** Every mint that public servers remember, oldest first. */
export async function mints(chain, contract) {
  const { oldestLedger, latestLedger, oldestLedgerCloseTime } = await chain.patiently(() => chain.rpc.getHealth());
  const topics = [[nativeToScVal('mint', { type: 'symbol' }).toXDR('base64'), '**']];
  const filters = [{ type: 'contract', contractIds: [contract], topics }];
  const parts = [];
  // The server drops old ledgers while we read, so keep a distance.
  for (let from = oldestLedger + 50; from <= latestLedger; from += LEDGERS_PER_QUESTION) {
    parts.push([from, Math.min(from + LEDGERS_PER_QUESTION, latestLedger + 1)]);
  }
  let complete = true;
  const found = (await Promise.all(parts.map(async ([startLedger, endLedger]) => {
    const events = [];
    let page = await chain.patiently(() => chain.rpc.getEvents({ startLedger, endLedger, filters, limit: EVENTS_PER_ANSWER }));
    for (let i = 1; ; i++) {
      events.push(...page.events.filter((e) => e.ledger < endLedger));
      const { cursor } = page;
      const reached = cursor ? Number(BigInt(cursor.split('-')[0]) >> 32n) : endLedger;
      if (reached >= endLedger - 1 && page.events.length < EVENTS_PER_ANSWER) break;
      if (i === MOST_PAGES) { complete = false; break; }
      page = await chain.patiently(() => chain.rpc.getEvents({ cursor, filters, limit: EVENTS_PER_ANSWER }));
      if (page.cursor === cursor) break;
    }
    return events;
  }))).flat();
  const list = found.map((event) => {
    const value = scValToNative(event.value);
    return { at: Date.parse(event.ledgerClosedAt) / 1000, amount: BigInt(typeof value === 'object' ? value.amount : value) };
  }).sort((a, b) => a.at - b.at);
  return { list, complete, days: Math.floor((Date.now() / 1000 - Number(oldestLedgerCloseTime)) / DAY) };
}

/** The most that came in within any `seconds`. */
export function busiest(list, seconds) {
  let sum = 0n;
  let most = 0n;
  let first = 0;
  for (const { at, amount } of list) {
    sum += amount;
    while (list[first].at <= at - seconds) sum -= list[first++].amount;
    if (sum > most) most = sum;
  }
  return most;
}

/** How many of these mints a Drawbridge with this limit would have held. */
export function wouldHold(list, limit) {
  const passed = [];
  let held = 0;
  for (const mint of list) {
    const used = (seconds) => passed.filter((p) => p.at > mint.at - seconds).reduce((sum, p) => sum + p.amount, 0n);
    if (mint.amount + used(DAY) <= limit && mint.amount + used(7 * DAY) <= 3n * limit) passed.push(mint);
    else held += 1;
  }
  return held;
}

/** 1234567 becomes 1300000: up to two digits that a person can remember. */
export function roundUp(amount) {
  const size = 10n ** BigInt(Math.max(0, String(amount).length - 2));
  return ((amount + size - 1n) / size) * size;
}

/**
 * Twice the busiest day, or enough for the busiest week at three limits a week,
 * whichever is more.
 */
export function suggest(list) {
  if (!list.length) return undefined;
  const day = busiest(list, DAY);
  const week = busiest(list, 7 * DAY);
  const limit = roundUp(2n * day > (week + 1n) / 2n ? 2n * day : (week + 1n) / 2n);
  return { day, week, limit, largest: list.reduce((m, x) => (x.amount > m ? x.amount : m), 0n), held: wouldHold(list, limit), count: list.length };
}
