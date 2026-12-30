// The payments of one bridge: what left, what waits and what was stopped.
import { units } from '../tools/chain.mjs';
import { link, make } from './doors.js';

const LABEL = {
  Signed: 'Allowed, not sent yet', Cleared: 'Allowed', Held: 'Waiting for the owner', Cancelled: 'Stopped',
};
const LOOK = {
  Signed: 'capped', Cleared: 'capped', Held: 'capped', Cancelled: 'open',
};
const short = (address) => `${address.slice(0, 4)}…${address.slice(-4)}`;

/** `landed` holds the transactions that the ledger has. */
export function showRoom(place, {
  chain, other, code, room, paused, list, landed,
}) {
  const share = room.limit ? Number((room.used * 1000n) / room.limit) / 10 : 0;
  const head = make('div', 'gauge');
  head.append(
    make('h2', '', paused ? 'All payments are stopped' : `Up to ${units(room.room)} ${code} can leave now`),
    make('p', '', `Daily limit: ${units(room.used)} of ${units(room.limit)} ${code} used. A larger payment waits for the owner.`),
  );
  const bar = make('div', 'bar');
  const fill = make('span');
  fill.style.width = `${Math.min(100, share)}%`;
  bar.append(fill);
  head.append(bar);

  const entries = make('ul', 'entries');
  entries.append(...list.map((one) => {
    // A signature is no payment yet. Only the ledger says that it arrived.
    const paid = landed.has(one.state.tx);
    const li = make('li', `entry ${paid ? 'closed' : LOOK[one.state.name]}`);
    const title = make('h3', '', `${units(one.amount)} ${code} to ${short(one.to)}`);
    title.append(' ', make('span', 'state', paid ? 'Paid' : LABEL[one.state.name]));
    const more = make('p', 'more');
    more.append(link('What the customer paid in', other.link(one.deposit)));
    if (paid) more.append(link('What went out', chain.link(one.state.tx)));
    li.append(title, more);
    return li;
  }));
  if (!entries.children.length) entries.append(make('li', 'entry', 'Nobody has asked for money yet.'));
  place.replaceChildren(head, entries);
  place.hidden = false;
}
