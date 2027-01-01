// A list of checks that fills up while they happen. A row only changes when
// somebody tells it to, and that is always a real event. Only the clock runs alone.
import { link, make } from './doors.js';

/** The rows of one payout. cosigner/story.mjs uses the same names. */
export const payoutRows = (source) => [
  ['build', 'Build payout transaction'],
  ['key', 'Bridge key signs'],
  ['sent', 'Sent to Drawbridge'],
  ['deposit', `Deposit exists on ${source}`],
  ['receiver', 'Receiver matches'],
  ['amount', 'Amount matches'],
  ['rulebook', 'Not paid before and within daily limit (rulebook)'],
  ['decision', 'Drawbridge signs or refuses'],
  ['stellar', 'Sent to Stellar'],
  ['balance', 'Balance after'],
];
export const setupRows = [
  ['accounts', 'Create test accounts'],
  ['trustlines', 'Open trustlines for the coin'],
  ['issued', 'Issue coins to the bridge wallet'],
  ['far', 'Create accounts on Stellar Futurenet'],
];
export const baseSetupRows = [
  ['accounts', 'Create test accounts'],
  ['contract', 'Create the public rulebook'],
  ['keys', 'Add the second and the spare key'],
  ['proved', 'Read the wallet again'],
];
export const protectRows = [
  ['contract', 'Create the public rulebook'],
  ['keys', 'Add the second and the spare key'],
  ['proved', 'Read the wallet again'],
];
export const ownerRows = [
  ['owner', "Write the owner's decision to the rulebook"],
  ['balance', 'Balance after'],
];

const WORDS = {
  idle: '', running: 'Running', passed: 'Passed', failed: 'Refused', held: 'Held', skipped: 'Skipped', error: 'No answer',
};

export function pipeline(place) {
  const title = make('h3');
  const badge = make('span', 'badge');
  const clock = make('span', 'clock mono');
  const head = make('header');
  const list = make('ol');
  badge.hidden = true;
  // Read out once at the end by the sentence next to it, not every half second here.
  clock.setAttribute('aria-hidden', 'true');
  head.append(title, badge, clock);
  place.replaceChildren(head, list);
  let rows = new Map();
  let started;
  let timer;

  const time = (seconds = (performance.now() - started) / 1000) => { clock.textContent = `${seconds.toFixed(1)} s`; };
  function stop() {
    if (!timer) return;
    clearInterval(timer);
    timer = undefined;
    time();
  }

  /** `names` are [id, label]. Every row waits. */
  function show(name, names) {
    stop();
    clock.textContent = '';
    title.textContent = name;
    rows = new Map(names.map(([id, label]) => {
      const row = make('li');
      const words = make('span', 'found');
      const state = make('span', 'word');
      const dot = make('span', 'dot');
      dot.setAttribute('aria-hidden', 'true');
      row.dataset.state = 'idle';
      row.append(dot, make('span', 'label', label), words, state);
      return [id, { row, words, state }];
    }));
    list.replaceChildren(...[...rows.values()].map(({ row }) => row));
  }

  /** One real event. `links` are [text, address]. */
  function set({ row: id, state, detail, links = [] }) {
    const one = rows.get(id);
    if (!one) return;
    one.row.dataset.state = state;
    one.state.textContent = WORDS[state];
    one.words.replaceChildren();
    if (detail) one.words.append(make('span', 'mono', detail));
    for (const [text, href] of links) one.words.append(' ', link(text, href));
  }

  function start() {
    stop();
    started = performance.now();
    time();
    timer = setInterval(() => time(), 100);
  }

  /** "Recorded on …", or nothing for a live run. */
  function mark(text) {
    badge.textContent = text ?? '';
    badge.hidden = !text;
  }

  return {
    show, set, start, stop, mark, time,
  };
}
