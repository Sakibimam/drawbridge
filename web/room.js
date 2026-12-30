// The control room: what left the wallet, what waits, and what was refused.
import { units } from '../tools/chain.mjs';
import { link, make, onPress } from './doors.js';

const LABEL = {
  Signed: 'Signed', Cleared: 'Allowed', Held: 'Waiting for the owner', Cancelled: 'Cancelled', refused: 'Refused',
};
const LOOK = {
  Signed: 'closed', Cleared: 'closed', Held: 'capped', Cancelled: 'open', refused: 'open',
};
const short = (address) => `${address.slice(0, 4)}…${address.slice(-4)}`;

function row({ title, look, lines, links = [], actions = [] }) {
  const li = make('li', `entry ${look}`);
  const heading = make('h3', '', title.text);
  heading.append(' ', make('span', 'state', title.state));
  li.append(heading, ...lines.map((text) => make('p', '', text)));
  if (links.length) {
    const more = make('p', 'more');
    more.append(...links.map(([text, href]) => link(text, href)));
    li.append(more);
  }
  if (actions.length) {
    const desk = make('div', 'actions');
    for (const [label, action, quiet] of actions) {
      const button = make('button', quiet ? 'quiet' : '', label);
      onPress(button, action);
      desk.append(button);
    }
    li.append(desk);
  }
  return li;
}

/**
 * `names` gives known addresses a name. `refused` lists what the co-signer
 * turned down. Without `actions` the room is only for reading.
 */
export function showRoom(place, {
  chain, other, code, room, paused, list, landed = new Set(), refused = [], names = {}, actions, foot,
}) {
  const share = room.limit ? Number((room.used * 1000n) / room.limit) / 10 : 0;
  const head = make('div', 'gauge');
  head.append(
    make('h2', '', paused ? 'All payouts are paused' : `At most ${units(room.room)} ${code} can leave now`),
    make('p', '', `${units(room.used)} of ${units(room.limit)} ${code} used in the last 24 hours. Everything above waits for the owner.`),
  );
  const bar = make('div', 'bar');
  const fill = make('span');
  fill.style.width = `${Math.min(100, share)}%`;
  bar.append(fill);
  head.append(bar);
  if (paused && actions) {
    const resume = make('button', '', 'Resume payouts');
    onPress(resume, actions.resume);
    head.append(resume);
  }

  const who = (address) => names[address] ?? short(address);
  const entries = make('ul', 'entries');
  // A signature is no payment yet. Only the ledger says that it arrived.
  const label = ({ state }) => (landed.has(state.tx) ? 'Paid' : LABEL[state.name]);
  // What needs a decision comes first.
  const waits = (one) => one.state.name === 'Held';
  const known = (some) => some.map((one) => row({
    title: { text: `${units(one.amount)} ${code} to ${who(one.to)}`, state: label(one) },
    look: LOOK[one.state.name],
    lines: waits(one) ? ['A real deposit is behind it, but it is over the limit.'] : [],
    links: [
      ...(other ? [['The deposit', other.link(one.deposit)]] : []),
      ...(one.state.tx ? [['The payout', chain.link(one.state.tx)]] : []),
    ],
    actions: actions && waits(one)
      ? [['Approve', () => actions.approve(one)], ['Cancel', () => actions.cancel(one), true]] : [],
  }));
  entries.append(
    ...known(list.filter(waits)),
    ...refused.map((one) => row({
      title: { text: `${units(one.amount)} ${code} to ${who(one.to)}`, state: LABEL.refused },
      look: LOOK.refused,
      lines: [one.reason],
      links: one.link ? [one.link] : [],
    })),
    ...known(list.filter((one) => !waits(one))),
  );
  if (!entries.children.length) entries.append(make('li', 'entry', 'Nobody has asked for a payout yet.'));
  place.replaceChildren(head, entries, ...(foot ? [foot] : []));
  place.hidden = false;
}
