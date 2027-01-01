// The second product on the first page: who can make more of a coin? One press,
// one plain answer, read from Stellar's public record. All details are on token.html.
import { Chain } from '../tools/chain.mjs';
import { link, make, onPress } from './doors.js';

const chain = new Chain('mainnet');
let asked = 0;

/** The answer in everyday words. `counts` says how many ways there are of each kind. */
export function plainAnswer({ code, counts: { open, capped, delayed, unknown } }) {
  const ways = (n) => `${n} ${n === 1 ? 'way' : 'ways'}`;
  if (open) return ['open', `Yes. Somebody can make as many new ${code} as they like.`, `We found ${ways(open)} to do it without any limit.`];
  if (capped + delayed) return ['capped', `Somebody can make new ${code}, but not without a limit or a wait.`, `We found ${ways(capped + delayed)} to do it.`];
  if (unknown) return ['unknown', `We can't tell if somebody can make new ${code}.`, `We found ${ways(unknown)} that we can't look into.`];
  return ['closed', `No. Nobody can make new ${code}.`, 'Every way to do it is closed.'];
}

async function ask(place, name, asset) {
  const mine = ++asked;
  place.className = 'waiting';
  place.replaceChildren(make('p', '', `Looking at everybody who could make new ${name}.`));
  try {
    const { check } = await import('../tools/check.mjs');
    const result = await check(chain, asset);
    if (mine !== asked) return;
    const [state, answer, why] = plainAnswer(result);
    const more = link('See who, and how', `./token.html#mainnet=${asset}`);
    more.removeAttribute('target');
    const text = make('p', '', `${why} `);
    text.append(more, '.');
    place.className = state;
    place.replaceChildren(make('h3', '', answer), text);
    if (state !== 'closed') place.append(make('p', 'note', 'That does not mean that something is wrong. Many coins work like this on purpose. It shows whose keys a thief would need.'));
  } catch (error) {
    if (mine !== asked) return;
    console.error(error);
    place.className = '';
    place.replaceChildren(make('p', '', 'Stellar did not answer just now. Press the coin again in a moment.'));
  }
}

export function startCoins() {
  const place = document.querySelector('#coin-answer');
  for (const button of document.querySelectorAll('[data-coin]')) {
    onPress(button, async () => {
      document.querySelectorAll('[data-coin]').forEach((one) => one.setAttribute('aria-pressed', String(one === button)));
      await ask(place, button.textContent, button.dataset.coin);
    });
  }
}
