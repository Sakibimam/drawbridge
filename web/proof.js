// The public page of one protected wallet. It only reads.
import { StrKey } from '@stellar/stellar-sdk';
import { audit } from '../cosigner/audit.mjs';
import { Rulebook } from '../cosigner/rulebook.mjs';
import { Chain, units } from '../tools/chain.mjs';
import { link, make } from './doors.js';
import { showRoom } from './room.js';

const $ = (query) => document.querySelector(query);
const chain = new Chain('testnet');
let asked = 0;

/** An honest example: a wallet from `npm run test:server` that paid once. */
const EXAMPLE = 'CDYN2RPTPYQ4MNQUXM2DLKYXNCYQKCH7UFYWQH5RL3YNIXZTG7MKAOP5';

function since({ protectedAt, paid }) {
  if (!protectedAt) return 'It was never protected.';
  const day = new Date(protectedAt).toLocaleDateString('en-GB', { dateStyle: 'long' });
  const count = { 0: 'Nothing was paid out since then.', 1: 'One payout since then, and the rulebook allowed it.' }[paid.length]
    ?? `${paid.length} payouts since then that the rulebook allowed.`;
  return `It needs two of three keys since ${day}. ${count}`;
}

async function check(contract) {
  const mine = ++asked;
  const answer = $('#answer');
  $('#room').hidden = true;
  if (!StrKey.isValidContract(contract)) {
    answer.replaceChildren(make('p', 'stamp bad', 'This is no contract address. It starts with C and has 56 characters.'));
    return;
  }
  answer.replaceChildren(make('p', 'waiting', 'Comparing the wallet with its rulebook.'));
  const rulebook = new Rulebook(chain, contract);
  try {
    const result = await audit(chain, rulebook);
    const [room, paused, list] = await Promise.all([rulebook.room(), rulebook.paused(), rulebook.latest()]);
    if (mine !== asked) return;
    const good = !result.strange.length && !result.weak.length;
    const verdict = make('div', 'verdict');
    verdict.append(
      make('h2', '', good ? 'Protected, and nothing went around it.' : 'Look at this wallet closely.'),
      make('p', '', since(result)),
      link('The wallet on the ledger', `https://stellar.expert/explorer/testnet/account/${result.config.wallet}`),
      ...result.weak.map((text) => make('p', 'stamp bad', text)),
    );
    for (const one of result.strange) {
      const line = make('p', 'stamp bad', `${one.why}: `);
      line.append(link(one.amount ? units(one.amount) : one.type, chain.link(one.hash)));
      verdict.append(line);
    }
    answer.replaceChildren(verdict);
    showRoom($('#room'), {
      chain, code: result.code, room, paused, list, landed: new Set(result.paid.map(({ hash }) => hash)),
    });
  } catch (error) {
    if (mine !== asked) return;
    console.error(error);
    answer.replaceChildren(make('p', 'stamp bad', error.name === 'No' ? `${error.message}.` : 'Stellar did not answer. Try again in a moment.'));
  }
}

const input = $('#rulebook');
input.value = new URLSearchParams(location.search).get('rulebook') ?? EXAMPLE;
$('#ask').onsubmit = (event) => {
  event.preventDefault();
  const contract = input.value.trim();
  history.replaceState(null, '', `?rulebook=${encodeURIComponent(contract)}`);
  check(contract);
};
check(input.value.trim());
