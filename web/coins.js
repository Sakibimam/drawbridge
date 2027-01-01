// The second product on the first page: who can make more of a coin? One press,
// one plain answer, read from Stellar's public record. All details are on token.html.
import { Chain } from '../tools/chain.mjs';
import { link, make, onPress } from './doors.js';

const chain = new Chain('mainnet');
let asked = 0;

/** The answer in everyday words. It never promises more than the public record shows. */
export function plainAnswer({ code, counts: { open, capped, delayed, unknown } }) {
  const ways = (n) => `${n} ${n === 1 ? 'way' : 'ways'}`;
  const known = open + capped + delayed;
  const more = unknown ? `, and ${unknown} more that we can't look into` : '';
  if (open) return ['open', `Yes. We found no limit on making new ${code}.`, `There ${open === 1 ? 'is' : 'are'} ${ways(open)} to do it without a limit${more}.`];
  if (known && unknown) return ['capped', `Yes, new ${code} can be made. We can't tell if there is always a limit.`, `There ${known === 1 ? 'is' : 'are'} ${ways(known)} with a limit or a wait${more}.`];
  if (known) return ['capped', `Yes, new ${code} can be made, but only with a limit or a wait.`, `There ${known === 1 ? 'is' : 'are'} ${ways(known)} to do it.`];
  if (unknown) return ['unknown', `We can't tell if new ${code} can be made.`, `There ${unknown === 1 ? 'is' : 'are'} ${ways(unknown)} that we can't look into.`];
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
    if (state !== 'closed') place.append(make('p', 'note', 'That does not mean that something is wrong. Many coins work like this on purpose, and for some of them several keys are needed together.'));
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
