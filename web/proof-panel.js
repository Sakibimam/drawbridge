// The list under the demo: what happened, who decided it, why, and where to look.
// It shows what it is given. cosigner/story.mjs says what is true.
import { NETWORKS, page } from '../cosigner/links.mjs';
import { link, make } from './doors.js';

export function proofPanel(place) {
  const list = place.querySelector('ol');

  /** One card for each step, in the order in which they happened. */
  function proof({ step, decidedBy, reason, network, tx, account, balance, unit = 'coins', note }) {
    const card = make('li');
    const facts = make('dl');
    const fact = (name, ...value) => {
      const row = make('div');
      const words = make('dd');
      words.append(...value);
      row.append(make('dt', '', name), words);
      facts.append(row);
      return words;
    };
    fact('Decided by', decidedBy);
    fact('Why', reason);
    const where = [NETWORKS[network]];
    if (tx) where.push(', ', link('see the transaction', page(network, 'tx', tx)));
    else if (balance) where.push('. There is no transaction, because it was refused before it got there.');
    const words = fact('Where', ...where);
    // The note comes some seconds after the refusal. `note` is its hash, or a promise of it.
    Promise.resolve(note).then((hash) => {
      if (hash) words.append(`${balance ? '' : '.'} Drawbridge wrote its no on Stellar: `, link('see the note', page(network, 'tx', hash)), '.');
    });
    if (balance) fact('In the wallet now', `${balance} ${unit}, `, link('see the wallet', page(network, 'account', account)));
    else if (account?.startsWith('0x')) fact('Paid to', link('see the address', page(network, 'account', account)));
    else if (account?.startsWith('C')) fact('Rulebook', link('see the contract', page(network, 'contract', account)));
    else if (account) fact('Wallet', link('see the wallet', page(network, 'account', account)));
    card.append(make('h3', '', step), facts);
    list.append(card);
    place.hidden = false;
  }

  function clear() {
    list.replaceChildren();
    place.hidden = true;
  }

  return { proof, clear };
}
