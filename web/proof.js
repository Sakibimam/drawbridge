// The public page of one protected wallet. It only reads.
import { StrKey } from '@stellar/stellar-sdk';
import { audit } from '../cosigner/audit.mjs';
import { Rulebook } from '../cosigner/rulebook.mjs';
import { Chain, units } from '../tools/chain.mjs';
import replay from '../deployments/replay.json';
import { link, make } from './doors.js';
import { showRoom } from './room.js';

const $ = (query) => document.querySelector(query);
const chain = new Chain('testnet');
let asked = 0;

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
    const [result, room, paused] = await Promise.all([audit(chain, rulebook), rulebook.room(), rulebook.paused()]);
    const list = await rulebook.latest();
    if (mine !== asked) return;
    const good = !result.strange.length && !result.weak.length;
    const verdict = make('div', 'verdict');
    verdict.append(
      make('h2', '', good ? 'Protected, and nothing went around it.' : 'Look at this wallet closely.'),
      make('p', '', result.protectedAt
        ? `It needs two of three keys since ${new Date(result.protectedAt).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })}. ${result.paid.length} payouts since then, and all of them are in the rulebook.`.replace('all of them are', result.paid.length === 1 ? 'it is' : 'all of them are')
        : 'It was never protected.'),
      link('The wallet on the ledger', `https://stellar.expert/explorer/testnet/account/${result.config.wallet}`),
      ...result.weak.map((text) => make('p', 'stamp bad', text)),
    );
    for (const one of result.strange) {
      const line = make('p', 'stamp bad', `${one.why}: `);
      line.append(link(one.amount ? units(one.amount) : one.type, chain.link(one.hash)));
      verdict.append(line);
    }
    answer.replaceChildren(verdict);
    showRoom($('#room'), { chain, code: 'units', room, paused, list });
  } catch (error) {
    if (mine !== asked) return;
    console.error(error);
    answer.replaceChildren(make('p', 'stamp bad', error.name === 'Refused' ? 'This contract is not a Drawbridge rulebook.' : 'Stellar did not answer. Try again in a moment.'));
  }
}

const input = $('#rulebook');
input.value = new URLSearchParams(location.search).get('rulebook') ?? replay.with.rulebook;
$('#ask').onsubmit = (event) => {
  event.preventDefault();
  const contract = input.value.trim();
  history.replaceState(null, '', `?rulebook=${encodeURIComponent(contract)}`);
  check(contract);
};
check(input.value.trim());
