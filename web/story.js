// The first page. You steal from a bridge, protect it, and try again. Every step
// is a real transaction, and the second key is the same code as on a server.
import {
  FILLED, LIMIT, balance, createBridge, makeDeposit, payOut, turnOn, writePayout,
} from '../cosigner/demo.mjs';
import { toHex } from '../cosigner/bytes.mjs';
import { stroops } from '../cosigner/policy.mjs';
import { readWallet } from '../cosigner/wallet.mjs';
import { Chain, UNIT, units } from '../tools/chain.mjs';
import replay from '../deployments/replay.json';
import { faces } from './art.js';
import { link, make, onPress } from './doors.js';
import { readDrain, walletPage } from './drain.js';
import { remember } from './mine.js';
import { slips } from './slips.js';
import { theStage } from './stage.js';

const $ = (query) => document.querySelector(query);
const chain = new Chain('testnet');
const other = new Chain('futurenet');
/** The amounts of the demo. Everything else on the page is read or worked out. */
const HAUL = FILLED / 2n;
const HONEST = LIMIT / 4n;
const LARGE = 5n * LIMIT;
const MIST = UNIT / 1_000n;
/** Who you play in each step, and what you do. */
const STEPS = [
  ['thief', 'The thief', 'Rob the bridge'], ['owner', 'The owner', 'Add a second key'], ['thief', 'The thief', 'Rob it again'],
  ['customer', 'A customer', 'Pay coins in'], ['owner', 'The owner', 'Decide on a large one'],
];

const start = $('#told').innerHTML;
const invitation = $('#turn').textContent;
const stage = $('#stage');
const move = theStage($('#scene'));
let ready;
let w;

const wait = (text) => {
  $('#wait').textContent = text;
  $('#wait').classList.toggle('busy', Boolean(text));
};

/** Says who you are in the next step. After the last one, nobody. */
function turn(step, text = '') {
  $('#steps').replaceChildren(...STEPS.map(([face, who, what], i) => {
    const one = make('li', i + 1 < step ? 'done' : '');
    one.innerHTML = faces[face];
    const words = make('span');
    words.append(make('strong', '', who), ' ', what);
    one.append(words);
    if (i + 1 === step) one.setAttribute('aria-current', 'step');
    return one;
  }));
  $('#turn').textContent = text;
}

/** What just happened: one title, one short text, one proof. */
function tell(title, text, proof) {
  const parts = [make('h3', 'said', title), make('p', '', text)];
  if (proof) {
    const line = make('p', 'proof');
    line.append(link(...proof));
    parts.push(line);
  }
  $('#told').replaceChildren(...parts);
  if ($('#story').getBoundingClientRect().top < 0) $('#steps').scrollIntoView({ behavior: 'smooth' });
}

/** Adds one line to the list of transactions. */
function record(text, href) {
  const li = make('li');
  li.append(link(text, href));
  $('#record ol').append(li);
  $('#record').hidden = false;
}

/** `choices` are [label, action, quiet]. An action that fails can be pressed again. */
function offer(...choices) {
  const reuse = $('#act');
  const list = choices.map(([label, action, quiet], i) => {
    // The same button stays, or people with a keyboard would lose their place.
    const button = i ? make('button') : reuse;
    button.className = quiet ? 'quiet' : '';
    button.textContent = label;
    onPress(button, async () => {
      const others = [...$('#buttons').children].filter((one) => one !== button);
      others.forEach((one) => { one.disabled = true; });
      try {
        const next = await action();
        wait('');
        if (next) queueMicrotask(() => offer(...next));
      } catch (error) {
        console.error(error);
        wait('');
        $('#wait').append(
          'The test network did not answer, so this step is not finished. Press the button again in a moment, or ',
          link('look at a recorded run', `./proof.html?bridge=${replay.with.rulebook}`), '.',
        );
      } finally {
        others.forEach((one) => { one.disabled = false; });
      }
    });
    return button;
  });
  $('#buttons').replaceChildren(...list);
}

/** Made when somebody looks around, so that the first press has less to wait for. */
const prepare = () => {
  ready ??= createBridge(chain, other).catch((error) => { ready = undefined; throw error; });
  return ready;
};
const wake = () => { prepare().then(count).catch(() => {}); };
for (const sign of ['pointermove', 'keydown', 'touchstart', 'scroll']) addEventListener(sign, wake, { once: true, passive: true });

/** Reads who has how much. */
async function count(bridge = w) {
  // Horizon runs behind the server that took the transaction.
  await chain.caughtUp((await chain.latest()).sequence);
  const [left, stolen, paid] = await Promise.all([bridge.wallet, bridge.thief, bridge.customer]
    .map(async (who) => stroops(await balance(chain, bridge, who))));
  if (w && bridge !== w) return;
  $('#bridge-has').textContent = units(left);
  $('#thief-has').textContent = units(stolen);
  $('#customer-has').textContent = units(paid);
  // What was taken before the second key stays taken, so it is counted apart.
  const since = bridge.takenBefore !== undefined;
  $('#thief-label').textContent = since ? 'Stolen before Drawbridge' : 'Thief has';
  $('#thief-has').parentElement.classList.toggle('bad', stolen > 0n && !since);
  $('#stolen-since').parentElement.hidden = !since;
  if (since) $('#stolen-since').textContent = units(stolen - bridge.takenBefore);
  if (since) $('#thief-has').textContent = units(bridge.takenBefore);
  $('#customer-has').parentElement.hidden = !paid;
  $('#money').hidden = false;
  bridge.left = left;
  bridge.stolen = stolen;
}

/** The keys that Stellar has for the wallet now, and how many it wants. */
async function showKeys() {
  const { signers, thresholds } = await readWallet(chain, w.wallet.publicKey());
  const owners = [
    [w.wallet, 'The bridge\'s key', 'The thief has a copy'], [w.cosigner, 'Drawbridge\'s key', 'Turns if a customer paid in'], [w.backup, 'Spare key', 'Locked away by the bridge'],
  ];
  $('#keys').replaceChildren(...owners.filter(([key]) => signers.some((one) => one.key === key.publicKey() && one.weight)).map(([, name, text], i) => {
    const li = make('li', i ? '' : 'bad');
    li.innerHTML = '<svg viewBox="0 0 48 20" aria-hidden="true"><path d="M18 10h26M36 10v7M43 10v5"/><circle cx="10" cy="10" r="7"/></svg>';
    li.append(make('strong', '', name), make('span', '', text));
    return li;
  }), make('li', 'needed', `A payment now needs ${thresholds.med_threshold} of these ${signers.filter((one) => one.weight).length} keys`));
  $('#keys').hidden = false;
}

const thief = (amount) => ({ amount: units(amount), who: 'to the thief' });
const customer = (amount, word) => ({ amount: units(amount), who: `${word} a customer` });

async function steal() {
  wait('Making your bridge. This takes about 20 seconds.');
  w = await prepare();
  slips($('#slips'), { wantsOut: thief(HAUL), verdict: 'Nobody checks' });
  wait('You sign one payment with the stolen key.');
  // Pressing again after a lost answer must not steal twice.
  w.theft ??= await writePayout(chain, w, { to: w.thief.publicKey(), amount: HAUL });
  try {
    await chain.submit(w.theft);
  } catch (error) {
    if (!await chain.arrived(toHex(w.theft.hash()))) { w.theft = undefined; throw error; }
  }
  move('crossed');
  await count();
  const proof = chain.link(toHex(w.theft.hash()));
  record('The thief takes the money with one key', proof);
  slips($('#slips'), { wantsOut: thief(HAUL), verdict: 'Nobody checked. Paid to the thief.', tone: 'bad' });
  tell(`You just stole ${units(HAUL)} coins`, 'One key was enough. Nobody asked if a customer had paid that in.', ['See your theft on Stellar', proof]);
  turn(2, 'Now you are the owner of the bridge. Make sure that this can\'t happen again.');
  return [['Add the second key', protectIt]];
}

async function protectIt() {
  wait('Adding the second key. This takes about 25 seconds.');
  $('#slips').hidden = true;
  // The thief also tries what thieves do: a tiny real payment before a large theft.
  const tiny = w.tiny ?? makeDeposit(other, w, { to: w.thief.publicKey(), amount: MIST });
  tiny.catch?.(() => {});
  if (!w.signer) await turnOn(chain, other, w, ({ hash }) => { if (hash) w.protection = hash; });
  w.tiny = await tiny;
  remember(w.rulebook.contract);
  stage.classList.add('fixed');
  move();
  await count();
  if (w.takenBefore === undefined) {
    w.takenBefore = w.stolen;
    await count();
  }
  await showKeys();
  const proof = chain.link(w.protection);
  record('The wallet gets its second key', proof);
  tell('Now one key is not enough', 'Drawbridge holds a second one. It turns only if a customer really paid in. The coins stayed in the bridge\'s own wallet.', ['See the new keys on Stellar', proof]);
  turn(3, 'You are the thief again. You still have the stolen key, so try to take the rest.');
  return [['Steal the rest', stealAgain]];
}

const WHY = {
  'no-such-deposit': 'Drawbridge can\'t find that payment. Refused.',
  'wrong-amount': 'The amounts are different. Refused.',
};

/** Tries one theft and returns the answer, which has to be a clear no. */
async function attempt({ amount, deposit, paidIn }) {
  const order = { to: w.thief.publicKey(), amount, deposit };
  slips($('#slips'), { paidIn, wantsOut: thief(amount) });
  $('#slips').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  try {
    if (deposit) await payOut(chain, w, order);
    else await chain.submit(await writePayout(chain, w, order));
  } catch (error) {
    // Only these two are an answer. Anything else is a network that has a problem.
    if (error.name !== 'No' && !(error.name === 'Refused' && error.message.includes('txBadAuth'))) throw error;
    const verdict = error.name === 'Refused' ? 'The second key is missing. Refused.' : WHY[error.code] ?? `${error.message}. Refused.`;
    slips($('#slips'), { paidIn, wantsOut: thief(amount), verdict, tone: 'no' });
    await new Promise((next) => { setTimeout(next, 1_800); });
    return;
  }
  throw new Error('This payment should have been refused');
}

async function stealAgain() {
  const amount = w.left;
  const before = w.stolen;
  $('#keys').hidden = true;
  move();
  move('waiting', units(amount), 'thief');
  wait('First try: you use only the stolen key.');
  await attempt({ amount });
  move('held');
  wait('Second try: you claim that a customer paid, and make up the payment.');
  await attempt({ amount, deposit: toHex(crypto.getRandomValues(new Uint8Array(32))) });
  wait(`Third try: you really pay in ${units(MIST)}, and ask for everything.`);
  await attempt({ amount, deposit: w.tiny, paidIn: { amount: units(MIST), who: 'by the thief' } });
  await count();
  if (w.stolen !== before) throw new Error('The thief has more than before');
  record('The tiny payment that did not help, on the other test network', other.link(w.tiny));
  tell('You got nothing this time', `You tried the stolen key alone, a made-up payment, and a real one of ${units(MIST)}. All three were refused.`);
  turn(4, `Now you are an honest customer with ${units(HONEST)} coins to send.`);
  return [[`Pay in ${units(HONEST)} coins`, honest]];
}

async function order(name, amount) {
  w[name] ??= { to: w.customer.publicKey(), amount };
  w[name].deposit ??= await makeDeposit(other, w, w[name]);
  return w[name];
}

/** Pays, also if an earlier try got through and only its answer was lost. */
async function finish(one) {
  try {
    return await payOut(chain, w, one);
  } catch (error) {
    if (error.name !== 'No' || !/already/.test(error.code)) throw error;
    // Signed is not paid. If it is not on the ledger, this step is not finished.
    const { state } = await w.rulebook.payout(one.deposit);
    if (!await w.signer.arrived(state.tx)) throw error;
    return { status: 'signed' };
  }
}

const paidTx = async (one) => chain.link((await w.rulebook.payout(one.deposit)).state.tx);

/** The daily limit, as the public rules on Stellar have it now. */
async function today() {
  const { used, limit } = await w.rulebook.room();
  const bar = make('div', 'bar');
  const fill = make('span');
  fill.style.width = `${Math.min(100, Number((used * 1000n) / limit) / 10)}%`;
  bar.append(fill);
  $('#today').replaceChildren(make('p', '', `Daily limit: ${units(used)} of ${units(limit)} used`), bar);
  $('#today').hidden = false;
  return limit;
}

async function honest() {
  move();
  $('#today').hidden = true;
  move('waiting', units(HONEST), 'customer');
  slips($('#slips'), { paidIn: customer(HONEST, 'by'), wantsOut: customer(HONEST, 'to') });
  $('#slips').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  wait(`You pay in ${units(HONEST)} on the other blockchain.`);
  const one = await order('order', HONEST);
  wait('Drawbridge looks for your payment there.');
  await finish(one);
  move('crossed');
  slips($('#slips'), {
    paidIn: customer(HONEST, 'by'), wantsOut: customer(HONEST, 'to'), verdict: 'They match. Paid.', tone: 'good',
  });
  await count();
  const proof = await paidTx(one);
  record(`The customer pays in ${units(HONEST)} on the other test network`, other.link(one.deposit));
  record(`The customer gets ${units(HONEST)}`, proof);
  tell('You got your coins', `You paid in ${units(HONEST)}. Drawbridge found that payment, the amounts matched, and the second key turned. Honest customers notice nothing.`, ['See the payment on Stellar', proof]);
  turn(5, 'You are the owner again. What if somebody sends far more than usual?');
  return [[`Let a customer pay in ${units(LARGE)}`, large], again];
}

async function large() {
  move();
  move('waiting', units(LARGE), 'customer');
  slips($('#slips'), { paidIn: customer(LARGE, 'by'), wantsOut: customer(LARGE, 'to') });
  wait(`A customer pays in ${units(LARGE)} on the other blockchain.`);
  const one = await order('large', LARGE);
  wait('Drawbridge looks for that payment.');
  await finish(one);
  move('held');
  const limit = await today();
  slips($('#slips'), {
    paidIn: customer(LARGE, 'by'), wantsOut: customer(LARGE, 'to'), verdict: 'They match, but it is over the daily limit. Waiting.', tone: 'late',
  });
  record(`The customer pays in ${units(LARGE)} on the other test network`, other.link(one.deposit));
  tell('This one waits for you', `The customer really paid in ${units(LARGE)}, but you allow only ${units(limit)} a day. So Drawbridge asks you first.`);
  turn(5, 'You are the owner. What do you say?');
  return [['Let it go', approve], ['Stop it', cancel, true]];
}

const mine = () => link('Check this bridge like a stranger would', `./proof.html?bridge=${w.rulebook.contract}`);
const last = (...choices) => {
  const line = make('p', 'proof');
  line.append(mine());
  $('#told').append(line);
  return [...choices, again];
};

async function approve() {
  wait('Your yes is written to Stellar, then the money goes out.');
  const now = await w.rulebook.payout(w.large.deposit);
  if (now.state.name === 'Held') record('You say yes', chain.link((await w.rulebook.approve(w.owner, w.large.deposit)).hash));
  await finish(w.large);
  move('crossed');
  slips($('#slips'), {
    paidIn: customer(LARGE, 'by'), wantsOut: customer(LARGE, 'to'), verdict: 'You said yes. Paid.', tone: 'good',
  });
  await count();
  const proof = await paidTx(w.large);
  record(`The customer gets ${units(LARGE)}`, proof);
  turn(6);
  tell('You let it go', 'The customer has the coins, and everybody can see that you said yes. That was the whole story.', ['See the payment on Stellar', proof]);
  return last();
}

async function cancel() {
  wait('Your no is written to Stellar.');
  const now = await w.rulebook.payout(w.large.deposit);
  if (now.state.name === 'Held') record('You say no', chain.link((await w.rulebook.cancel(w.guardian, w.large.deposit)).hash));
  move('back');
  slips($('#slips'), {
    paidIn: customer(LARGE, 'by'), wantsOut: customer(LARGE, 'to'), verdict: 'You said no. Stopped.', tone: 'no',
  });
  turn(6);
  tell('You stopped everything', 'This payment will never go out, and all others wait too, because a bad one rarely comes alone.');
  return last(['Open the bridge again', resume]);
}

async function resume() {
  wait('Opening the bridge again.');
  if (await w.rulebook.paused()) await w.rulebook.resume(w.owner);
  $('#slips').hidden = true;
  move();
  tell('The bridge is open again', 'Customers get their coins as before. The payment that you stopped stays stopped.');
  return last();
}

async function restart() {
  ready = undefined;
  w = undefined;
  for (const id of ['#slips', '#today', '#record', '#keys', '#money']) $(id).hidden = true;
  $('#record ol').replaceChildren();
  $('#told').innerHTML = start;
  $('#customer-has').parentElement.hidden = true;
  $('#stolen-since').parentElement.hidden = true;
  $('#thief-has').parentElement.classList.remove('bad');
  $('#thief-label').textContent = 'Thief has';
  stage.classList.remove('fixed');
  tempt();
  wake();
  return [first];
}
const again = ['Start again', restart, true];

/** The start: money that is ready to leave. */
const first = [`Steal ${units(HAUL)} coins`, steal];
const tempt = () => {
  move();
  move('waiting', units(HAUL), 'thief');
  turn(1, invitation);
};
tempt();
offer(first);

// What happened in December: read now, or from our copy if nobody answers.
const day = new Date(replay.ranAt).toLocaleDateString('en-GB', { dateStyle: 'long' });
$('#without').textContent = units(stroops(replay.without.taken));
$('#with').textContent = units(replay.with.taken);
$('#refusals').textContent = `${Object.values(replay.with.answers).reduce((a, b) => a + b)} of ${replay.payments} payments refused.`;
$('#replayed').append(
  `Tried on ${day}, on a test network: `,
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
