// The second product on the first page: who can mint this token? One press,
// one plain answer, read from Stellar's public record. All details are on token.html.
import { Chain } from '../tools/chain.mjs';
import { link, make, onPress } from './doors.js';

const chain = new Chain('mainnet');
let asked = 0;

/** Tokens that stand for money somewhere else. Their issuer makes and removes them as it comes and goes. */
const STABLECOINS = ['USDC', 'USDT0'];

/** The answer in everyday words. It never promises more than the public record shows. */
export function plainAnswer({ code, counts: { open, capped, delayed, unknown } }) {
  const ways = (n) => `${n} ${n === 1 ? 'way' : 'ways'}`;
  const known = open + capped + delayed;
  const more = unknown ? `, and ${unknown} more that we can't look into` : '';
  if (open) return ['open', `${code} can be minted with no limit on the ledger${STABLECOINS.includes(code) ? ', which is normal for a stablecoin' : ''}.`, `There ${open === 1 ? 'is' : 'are'} ${ways(open)} to do it${more}.`];
  if (known && unknown) return ['capped', `${code} can be minted. We can't tell if there is always a limit.`, `There ${known === 1 ? 'is' : 'are'} ${ways(known)} with a limit or a wait${more}.`];
  if (known) return ['capped', `${code} can be minted, with a limit or a wait.`, `There ${known === 1 ? 'is' : 'are'} ${ways(known)} to do it.`];
  if (unknown) return ['unknown', `We can't tell if ${code} can be minted.`, `There ${unknown === 1 ? 'is' : 'are'} ${ways(unknown)} that we can't look into.`];
  return ['closed', `Nobody can mint ${code}.`, 'Every way to do it is closed.'];
}

async function ask(place, name, asset) {
  const mine = ++asked;
  place.className = 'waiting';
  place.replaceChildren(make('p', '', `Reading who can mint ${name}.`));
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
    if (state !== 'closed') place.append(make('p', 'note', 'This is what the ledger shows, not a judgement. An issuer can have rules outside of it, and some need several keys together.'));
  } catch (error) {
    if (mine !== asked) return;
    console.error(error);
    place.className = '';
    place.replaceChildren(make('p', '', 'Stellar did not answer just now. Press the token again in a moment.'));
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
