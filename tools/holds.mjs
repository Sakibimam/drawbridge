// What happened to a transfer that Drawbridge held, in words for its owner.
import { arg, units } from './chain.mjs';
import { ask, entriesOf, list, symbol } from './contracts.mjs';

/** The newest held mints for one address, newest first. `unread` were too many or too old to read. */
export async function heldFor(chain, drawbridge, to, newest = 2000) {
  const count = await ask(chain, drawbridge, 'held_count');
  if (count === undefined) throw new Error('That is not a Drawbridge');
  const ids = Array.from({ length: Math.min(count, newest) }, (_, i) => count - i);
  const read = await entriesOf(chain, drawbridge, ids.map((id) => list(symbol('Hold'), arg.u32(id))));
  const found = read.map(([[, id], hold]) => ({ id, ...hold })).filter((hold) => hold.to === to).sort((a, b) => b.id - a.id);
  const answer = { unread: count - read.length };
  if (!found.length) return Object.assign([], answer);
  // The asset refuses an address without a trustline, and one that is frozen.
  const { token } = await ask(chain, drawbridge, 'config');
  const canReceive = await ask(chain, token, 'authorized', arg.address(to)) === true;
  return Object.assign(await Promise.all(found.slice(0, 20).map(async (hold) => ({
    ...hold, canReceive, outlook: await ask(chain, drawbridge, 'outlook', arg.u32(hold.id)),
  }))), answer);
}

const when = (seconds) => new Date(Number(seconds) * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

/** `state` is one of waiting, ready, asks, stopped, done. */
export function explain({ amount, state, canReceive = true, outlook: [kind, at] = [] }, { code, decimals = 7, now = Date.now() / 1000 }) {
  const what = `${units(amount, decimals)} ${code}`;
  const open = !['Cancelled', 'Released'].includes(kind);
  if (open && !canReceive) {
    return { state: 'asks', text: `${what} is held, and your account cannot receive ${code} now. Add a trustline for it. If you have one, the issuer has frozen it.` };
  }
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
    case 'NotInControl': return { state: 'asks', text: `${what} is held, but Drawbridge does not run this token any more. Ask the issuer.` };
    case 'Cancelled': return { state: 'stopped', text: `${what} was cancelled. Nothing was created. If it was an honest transfer, ask the issuer to reopen it.` };
    case 'Released': return { state: 'done', text: 'Released in full.' };
    default: return { state: 'asks', text: `${what} is held. We could not read what it waits for.` };
  }
}
