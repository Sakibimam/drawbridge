// The list under the demo: what happened, who decided it, why, and where to look.
// It shows what it is given. cosigner/story.mjs says what is true.
import evm from '../deployments/evm.json';
import { link, make } from './doors.js';

const NAMES = { testnet: 'Stellar testnet', futurenet: 'Stellar Futurenet', [evm.network]: 'Base Sepolia' };
const page = (network, kind, id) => (network === evm.network
  ? `${evm.explorer}/${kind}/${id}`
  : `https://stellar.expert/explorer/${network}/${kind}/${id}`);

export function proofPanel(place) {
  const list = place.querySelector('ol');
  const cards = new Map();

  /** One card for each step. The same step again takes the place of the first one. */
  function proof({ step, decidedBy, reason, network, tx, account, balance, unit = 'coins', note }) {
    if (!NAMES[network]) throw new Error(`Unknown network: ${network}`);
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
    const where = [NAMES[network]];
    if (tx) where.push(', ', link('see the transaction', page(network, 'tx', tx)));
    else if (balance) where.push('. There is no transaction, because it was refused before it got there.');
    const words = fact('Where', ...where);
    // The note comes some seconds after the refusal. `note` is its hash, or a promise of it.
    Promise.resolve(note).then((hash) => {
      if (hash) words.append(`${balance ? '' : '.'} Drawbridge wrote its no on Stellar: `, link('see the note', page(network, 'tx', hash)), '.');
    });
    if (balance) fact('In the wallet now', `${balance} ${unit}, `, link('see the wallet', page(network, 'account', account)));
    else if (account?.startsWith('0x')) fact('Paid to', link('see the address', page(network, 'address', account)));
    else if (account?.startsWith('C')) fact('Rulebook', link('see the contract', page(network, 'contract', account)));
    else if (account) fact('Wallet', link('see the wallet', page(network, 'account', account)));
    card.append(make('h4', '', step), facts);
    if (cards.has(step)) cards.get(step).replaceWith(card);
    else list.append(card);
    cards.set(step, card);
    place.hidden = false;
  }

  function clear() {
    cards.clear();
    list.replaceChildren();
    place.hidden = true;
  }

  return { proof, clear };
}
