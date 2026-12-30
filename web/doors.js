// One row for each way to print. The little bridge shows its state: a flat road
// lets everything through, a raised one lets nothing through.
import { STATES } from '../tools/check.mjs';

const picture = `<svg viewBox="0 0 72 44" aria-hidden="true">
  <path class="water" d="M0 37h72v7H0z"/>
  <path class="pier" d="M20 28h6v12h-6zM46 28h6v12h-6z"/>
  <path class="road" d="M0 24h26v5H0zM46 24h26v5H46z"/>
  <path class="road leaf" d="M25 24h22v5H25z"/>
  <path class="arm" d="M19 24V11M19 13h19"/>
  <g class="load"><path d="M28 13h13v9H28zM42 16h4l2 3v3h-6z"/><circle cx="32" cy="22.5" r="2"/><circle cx="44" cy="22.5" r="2"/></g>
  <text x="36" y="20">?</text>
</svg>`;

export const make = (tag, className, text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
};

/**
 * Runs `action` once per press. The button is not really disabled meanwhile, or
 * people with a keyboard would lose their place on the page.
 */
export function onPress(button, action) {
  let running = false;
  // The page shows its buttons before its code has loaded. They are off until now.
  button.disabled = false;
  button.removeAttribute('aria-disabled');
  button.onclick = async () => {
    if (running) return;
    running = true;
    button.setAttribute('aria-disabled', 'true');
    await action();
    running = false;
    button.removeAttribute('aria-disabled');
  };
}

export function link(text, href) {
  const a = make('a', '', text);
  Object.assign(a, { href, target: '_blank', rel: 'noopener' });
  return a;
}

export function door({ id, state, name, text, share, who, next }, { chain, open } = {}) {
  const row = make('li', `door ${state}`);
  row.dataset.id = id;
  row.innerHTML = picture;
  const words = make('div');
  const title = make('h3', '', name);
  title.append(' ', make('span', 'state', STATES[state]));
  words.append(title, make('p', '', text));
  if (share) words.append(make('p', 'share', `That is ${share}.`));
  const more = make('p', 'more');
  if (who && chain) {
    const net = chain.network.name === 'mainnet' ? 'public' : 'testnet';
    more.append(link(`See ${who.slice(0, 4)}…${who.slice(-4)} on the ledger`, `https://stellar.expert/explorer/${net}/${who[0] === 'G' ? 'account' : 'contract'}/${who}`));
  }
  if (next && open) {
    const button = make('button', 'plain', `Check ${next.split(':')[0]} too`);
    button.type = 'button';
    button.onclick = () => open(next);
    more.append(button);
  }
  if (more.childNodes.length) words.append(more);
  row.append(words);
  return row;
}

/** Open doors first. Closed ones fold away, because they need no attention. */
export function doors(place, paths, options = {}) {
  const shown = options.all ? paths : paths.filter((p) => p.state !== 'closed');
  const closed = options.all ? [] : paths.filter((p) => p.state === 'closed');
  place.replaceChildren();
  if (shown.length) {
    const list = make('ul', 'doors');
    list.append(...shown.map((p) => door(p, options)));
    place.append(list);
  }
  if (closed.length) {
    const details = make('details');
    details.open = !shown.length;
    const list = make('ul', 'doors');
    list.append(...closed.map((p) => door(p, options)));
    details.append(make('summary', '', `${closed.length} ${closed.length === 1 ? 'way is' : 'ways are'} closed`), list);
    place.append(details);
  }
}
