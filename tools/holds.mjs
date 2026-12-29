// What happened to a transfer that Drawbridge held, in words for its owner.
import { arg, units } from './chain.mjs';
import { ask, entriesOf, list, symbol } from './contracts.mjs';

/** The newest held mints for one address, newest first. */
export async function heldFor(chain, drawbridge, to, newest = 2000) {
  const count = await ask(chain, drawbridge, 'held_count');
  if (count === undefined) throw new Error('That is not a Drawbridge');
  const ids = Array.from({ length: Math.min(count, newest) }, (_, i) => count - i);
  const found = (await entriesOf(chain, drawbridge, ids.map((id) => list(symbol('Hold'), arg.u32(id)))))
    .map(([[, id], hold]) => ({ id, ...hold })).filter((hold) => hold.to === to).sort((a, b) => b.id - a.id);
  return Promise.all(found.slice(0, 20).map(async (hold) => ({ ...hold, outlook: await ask(chain, drawbridge, 'outlook', arg.u32(hold.id)) })));
}

const when = (seconds) => new Date(Number(seconds) * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

/** `state` is one of waiting, ready, asks, stopped, done. */
export function explain({ amount, state, outlook: [kind, at] }, { code, decimals = 7, now = Date.now() / 1000 }) {
  const what = `${units(amount, decimals)} ${code}`;
  switch (kind) {
    case 'From': return Number(at) <= now
      ? { state: 'ready', text: `${what} can be released now. Anybody can do it, and it goes to the address it was sent to.` }
      : {
        state: 'waiting',
        text: state[0] === 'Approved' ? `${what} was approved by the issuer. Release from ${when(at)}.`
          : `${what} waits for room under the limit. Release from ${when(at)} at the earliest.`,
      };
    case 'NeedsOwner': return { state: 'asks', text: `${what} is larger than this bridge's limit. The issuer has to approve it. Nothing was created yet.` };
    case 'Paused': return { state: 'asks', text: `${what} is safe, but its bridge is paused. The issuer has to approve it or open the bridge again.` };
    case 'Cancelled': return { state: 'stopped', text: `${what} was cancelled. Nothing was created. If it was an honest transfer, ask the issuer to reopen it.` };
    default: return { state: 'done', text: `${what} was released.` };
  }
}
