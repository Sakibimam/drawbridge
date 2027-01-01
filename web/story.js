// The first page: the console, the bridge that lost coins in December, and who can mint a token.
import { stroops } from '../cosigner/policy.mjs';
import { Chain, units } from '../tools/chain.mjs';
import replay from '../deployments/replay.json';
import { startCoins } from './coins.js';
import { startConsole } from './console.js';
import { link } from './doors.js';
import { readDrain, walletPage } from './drain.js';
import { day } from './recorded.js';

const $ = (query) => document.querySelector(query);
const chain = new Chain('testnet');

startConsole();
startCoins();

// What happened in December: read now, or from our copy if nobody answers.
$('#without').textContent = units(stroops(replay.without.taken));
$('#with').textContent = units(replay.with.taken);
$('#refusals').textContent = `${Object.values(replay.with.answers).reduce((a, b) => a + b)} of ${replay.payments} payments refused.`;
$('#replayed').append(
  `Tried on ${day(replay.ranAt)}, on a test network: `,
  link('the theft with one key', chain.link(replay.without.transaction)), ' and ',
  link('the protected wallet', `./proof.html?bridge=${replay.with.rulebook}`),
  '. We do not know how the payments in December were made. In our try the thief can make the bridge sign anything and has one tiny real payment.',
);
const showDrain = (total, number, source) => {
  $('#drain-total').textContent = total;
  $('#drain-count').textContent = number;
  $('#drain-source').replaceChildren(source, ' ', link('See the wallet.', walletPage));
};
showDrain(replay.total, replay.payments, '');
readDrain()
  .then(({ total, count: number }) => showDrain(units(total), number, 'These numbers were read from Stellar\'s public record just now.'))
  .catch(() => showDrain(replay.total, replay.payments, 'Stellar did not answer just now, so these numbers are our copy.'));
