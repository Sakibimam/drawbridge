// The public page of one protected bridge. It only reads.
import { StrKey } from '@stellar/stellar-sdk';
import { audit } from '../cosigner/audit.mjs';
import { Rulebook } from '../cosigner/rulebook.mjs';
import { Chain, units } from '../tools/chain.mjs';
import example from '../deployments/example.json';
import { link, make } from './doors.js';
import { last } from './mine.js';
import { showRoom } from './room.js';

const $ = (query) => document.querySelector(query);
const chain = new Chain('testnet');
const other = new Chain('futurenet');
let asked = 0;

function since({ protectedAt, paid }) {
  if (!protectedAt) return 'It never got a second key.';
  const day = new Date(protectedAt).toLocaleDateString('en-GB', { dateStyle: 'long' });
  const count = { 0: 'No money has left since then.', 1: 'One payment left since then, and it was allowed.' }[paid.length]
    ?? `${paid.length} payments left since then, and all of them were allowed.`;
  return `It has needed two keys since ${day}. ${count}`;
}

async function check(contract) {
  const mine = ++asked;
  const answer = $('#answer');
  $('#room').hidden = true;
  if (!StrKey.isValidContract(contract)) {
    answer.replaceChildren(make('p', 'stamp bad', 'This is not a Drawbridge address. It starts with C and has 56 characters.'));
    return;
  }
  answer.replaceChildren(make('p', 'waiting', 'Comparing the list with what really left.'));
  const rulebook = new Rulebook(chain, contract);
  try {
    const result = await audit(chain, rulebook);
    const [room, paused, list] = await Promise.all([rulebook.room(), rulebook.paused(), rulebook.latest()]);
    if (mine !== asked) return;
    const good = !result.strange.length && !result.weak.length;
    const verdict = make('div', 'verdict');
    verdict.append(
      make('h2', '', good ? 'Nothing sneaked out since the second key.' : 'Something is wrong here.'),
      make('p', '', since(result)),
      link('See the wallet on Stellar', `https://stellar.expert/explorer/testnet/account/${result.config.wallet}`),
      ...(result.unseenBefore ? [make('p', 'note', `Public servers forget. We cannot see if somebody got a permission to spend from this wallet before ${result.unseenBefore.toLocaleDateString('en-GB', { dateStyle: 'long' })}.`)] : []),
      ...result.weak.map((text) => make('p', 'stamp bad', text)),
    );
    for (const one of result.strange) {
      const line = make('p', 'stamp bad', `${one.why}: `);
      line.append(link(one.amount ? units(one.amount) : one.type, chain.link(one.hash)));
      verdict.append(line);
    }
    answer.replaceChildren(verdict);
    showRoom($('#room'), {
      chain, other, code: result.code, room, paused, list, landed: new Set(result.paid.map(({ hash }) => hash)),
    });
  } catch (error) {
    if (mine !== asked) return;
    console.error(error);
    answer.replaceChildren(make('p', 'stamp bad', error.name === 'No' ? `${error.message}.` : 'Stellar did not answer. Try again in a moment.'));
  }
}

const input = $('#bridge');
/** Fills in one of the bridges that we know. */
const choice = (label, contract) => {
  const button = make('button', 'plain', label);
  button.onclick = () => { input.value = contract; ask(); };
  return button;
};
function ask() {
  const contract = input.value.trim();
  history.replaceState(null, '', `?bridge=${encodeURIComponent(contract)}`);
  check(contract);
}
const mine = last();
$('#which').append('Try ', ...(mine ? [choice('the bridge you protected', mine), ' or '] : []), choice('our example', example.rulebook), '.');
$('#ask').onsubmit = (event) => { event.preventDefault(); ask(); };
$('#ask button').disabled = false;

const params = new URLSearchParams(location.search);
input.value = params.get('bridge') ?? params.get('rulebook') ?? mine ?? example.rulebook;
check(input.value.trim());
