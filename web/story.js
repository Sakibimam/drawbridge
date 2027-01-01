// The first page. One press, one thing that happens. Every step is a real
// transaction, and the picture only says "paid" or "refused" after the network did.
import {
  FILLED, LIMIT, balance, createBridge, makeDeposit, makeRules, payOut, turnOn, writePayout,
} from '../cosigner/demo.mjs';
import { toHex } from '../cosigner/bytes.mjs';
import { stroops } from '../cosigner/policy.mjs';
import { readWallet } from '../cosigner/wallet.mjs';
import { Chain, UNIT, units } from '../tools/chain.mjs';
import replay from '../deployments/replay.json';
import { startCoins } from './coins.js';
import { link, make, onPress } from './doors.js';
import { readDrain, walletPage } from './drain.js';
import { remember } from './mine.js';
import { PLACE, pause, theStage } from './stage.js';

const $ = (query) => document.querySelector(query);
const chain = new Chain('testnet');
const other = new Chain('futurenet');
/** The amounts of the demo. Everything else on the page is read or worked out. */
const HAUL = FILLED / 2n;
const HONEST = LIMIT / 4n;
const LARGE = 5n * LIMIT;
const MIST = UNIT / 1_000n;

const stage = theStage($('#scene'));
const opening = $('#told').textContent;
let ready;
let w;

/** The one sentence under the picture. */
const tell = (text) => { $('#told').textContent = text; };
/** Shows the sentence long enough to read it, and waits for the network if that takes longer. */
const during = async (work, ms = 2_600) => (await Promise.all([work, pause(ms)]))[0];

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
      $('#story').classList.add('busy');
      const undo = stage.save();
      try {
        const next = await action();
        if (next) queueMicrotask(() => offer(...next));
      } catch (error) {
        console.error(error);
        undo();
        stage.show('filling', false);
        $('#told').replaceChildren(
          'The test network did not answer, so this step is not finished. Press the button again in a moment, or ',
          link('look at a recorded run', `./proof.html?bridge=${replay.with.rulebook}`), '.',
        );
      } finally {
        $('#story').classList.remove('busy');
        others.forEach((one) => { one.disabled = false; });
      }
    });
    return button;
  });
  $('#buttons').replaceChildren(...list);
}

/** Made when somebody looks around, so that the first press has less to wait for. */
function prepare() {
  if (!ready) {
    stage.show('filling');
    const mine = createBridge(chain, other).then(async (bridge) => {
      await count(bridge);
      makeRules(chain, bridge).catch(() => {});
      return bridge;
    }).catch((error) => { if (ready === mine) ready = undefined; throw error; }).finally(() => { if (ready === mine || !ready) stage.show('filling', false); });
    ready = mine;
  }
  return ready;
}
const wake = () => { prepare().catch(() => {}); };
for (const sign of ['pointermove', 'keydown', 'touchstart', 'scroll']) addEventListener(sign, wake, { once: true, passive: true });

/** Reads who has how much, and writes it on the bridge. */
async function count(bridge = w) {
  // Horizon runs behind the server that took the transaction.
  await chain.caughtUp((await chain.latest()).sequence);
  const [left, stolen] = await Promise.all([bridge.wallet, bridge.thief].map(async (who) => stroops(await balance(chain, bridge, who))));
  Object.assign(bridge, { left, stolen });
  if (!w || bridge === w) stage.text('balance', units(left));
}

/** Everybody who stands on the right leaves, so that the next one has room. */
async function clear() {
  stage.hush();
  for (const name of ['refused', 'paid-out', 'opened']) stage.show(name, false);
  stage.show('has-bag', false);
  await Promise.all([stage.go('thief', PLACE.right, { speed: 420 }), stage.go('leo', PLACE.right, { speed: 420 }), stage.go('ana', PLACE.left, { speed: 420 })]);
  stage.show('scared', false);
  stage.face('guard', -1);
  stage.text('paid', 'nothing');
}

// 1. One key
async function steal() {
  const bridge = prepare();
  if (!w) {
    const soon = await Promise.race([bridge.then(() => true), pause(50)]);
    if (!soon) tell('First, your own test bridge gets 1,000,000 pretend coins. This takes about 20 seconds.');
  }
  w = await bridge;
  tell('The thief has the key to the wallet.');
  await stage.go('thief', PLACE.door);
  stage.say('thief', 'This key opens it!');
  stage.show('picking');
  // Pressing again after a lost answer must not steal twice.
  w.theft ??= await writePayout(chain, w, { to: w.thief.publicKey(), amount: HAUL });
  await during((async () => {
    try {
      await chain.submit(w.theft);
    } catch (error) {
      if (!await chain.arrived(toHex(w.theft.hash()))) { w.theft = undefined; throw error; }
    }
  })());
  stage.show('picking', false);
  stage.hush();
  stage.show('opened');
  stage.bag(units(HAUL), 330);
  record(`The thief takes ${units(HAUL)} with one key`, chain.link(toHex(w.theft.hash())));
  await Promise.all([count(), stage.go('purse', 520, { speed: 130 }), stage.go('thief', PLACE.thief, { speed: 130 })]);
  stage.face('thief', -1);
  stage.say('thief', 'That was easy!');
  tell(`${units(HAUL)} coins are gone. Nobody checked if anyone had paid in.`);
  return [['Add Drawbridge', protectIt]];
}

// 2. The second key
async function protectIt() {
  tell('Drawbridge comes to guard the bridge.');
  const on = (async () => {
    if (!w.signer) await turnOn(chain, other, w, ({ hash }) => { if (hash) w.protection = hash; });
    return readWallet(chain, w.wallet.publicKey());
  })();
  on.catch(() => {});
  stage.show('opened', false);
  stage.hush();
  await Promise.all([stage.go('thief', PLACE.right, { speed: 380 }), stage.go('purse', PLACE.right, { speed: 380 })]);
  stage.show('has-bag', false);
  await stage.go('guard', PLACE.guard);
  stage.say('guard', 'I add a second lock.');
  stage.show('locking');
  const { thresholds } = await during(on);
  if (thresholds.med_threshold !== 2) throw new Error('The wallet does not need two keys');
  remember(w.rulebook.contract);
  record('The wallet gets its second key', chain.link(w.protection));
  stage.show('locking', false);
  stage.show('guarded');
  stage.say('guard', 'I only open it', 'if somebody paid in.');
  tell('Now one key is not enough. The second key belongs to Drawbridge.');
  return [['Let the thief try again', stealAgain]];
}

/** Tries one theft and returns when the answer is a clear no. */
async function refusal(order) {
  const before = w.stolen;
  const full = { to: w.thief.publicKey(), amount: w.left, ...order };
  try {
    if (full.deposit) await payOut(chain, w, full);
    else await chain.submit(await writePayout(chain, w, full));
  } catch (error) {
    // Only these two are an answer. Anything else is a network that has a problem.
    if (error.name !== 'No' && !(error.name === 'Refused' && error.message.includes('txBadAuth'))) throw error;
    await count();
    if (w.stolen !== before) throw new Error('The thief has more than before');
    return;
  }
  throw new Error('This payment should have been refused');
}

/** The guard looks at what was paid in, for as long as the real check takes. */
async function look(work) {
  stage.face('guard', -1);
  stage.show('looking');
  stage.say('guard', 'Did anybody pay this in?');
  const answer = await during(work, 2_800);
  stage.show('looking', false);
  return answer;
}

async function no(...words) {
  stage.show('refused');
  stage.show('scared');
  stage.face('guard', 1);
  stage.say('guard', ...words);
}

// 3. The thief again
async function stealAgain() {
  await clear();
  tell('The thief is back, and lies.');
  await stage.go('thief', PLACE.thief);
  stage.say('thief', 'A customer paid in!', `Give me ${units(w.left)}.`);
  const answer = refusal({ deposit: toHex(crypto.getRandomValues(new Uint8Array(32))) });
  answer.catch(() => {});
  await pause(3_000);
  tell('Drawbridge looks for that payment.');
  await look(answer);
  await no('Nobody paid in.', 'So nothing goes out!');
  tell('Refused. The thief gets nothing.');
  return [[`Now let Ana pay in ${units(HONEST)}`, honest]];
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

/** Ana brings coins to the left side. The sign changes when the network has them. */
async function payIn(name, amount) {
  await clear();
  tell(`Ana wants to send ${units(amount)} coins to Leo.`);
  const paid = order(name, amount);
  paid.catch(() => {});
  await Promise.all([stage.go('ana', PLACE.ana), stage.go('leo', PLACE.leo)]);
  stage.bag(units(amount), 128);
  await pause(1_600);
  tell("She pays them in on this side of the river, on the first blockchain.");
  await stage.go('purse', 270, { speed: 75 });
  stage.show('has-bag', false);
  const one = await during(paid, 1_200);
  stage.text('paid', units(amount));
  record(`Ana pays in ${units(amount)} on the first test network`, other.link(one.deposit));
  await pause(900);
  return one;
}

/** The bag comes out of the bridge and gets to Leo. */
async function handOver(amount) {
  stage.show('paid-out');
  stage.bag(units(amount), 270);
  await pause(900);
  await Promise.all([count(), stage.go('purse', 524, { speed: 110 })]);
}

// 4. An honest customer
async function honest() {
  const one = await payIn('order', HONEST);
  tell('Drawbridge looks for her payment.');
  await look(finish(one));
  stage.say('guard', `Yes! ${units(HONEST)} in,`, `so ${units(HONEST)} out.`);
  tell('It is there, and the amount is right. The gate opens.');
  await handOver(HONEST);
  record(`Leo gets ${units(HONEST)} on the second test network`, await paidTx(one));
  stage.say('leo', 'Thanks, Ana!');
  tell(`Ana paid in ${units(HONEST)}, so Leo gets ${units(HONEST)}. That is all Drawbridge does: nothing paid in, nothing goes out.`);
  $('#again').hidden = false;
  return more();
}

// For those who want to see more
const tried = new Set();
const more = () => {
  const left = [
    [`Thief pays in ${units(MIST)}`, tiny], ['Thief uses only the key', keyOnly], [`Ana sends ${units(LARGE)}`, large],
  ].filter(([, action]) => !tried.has(action)).map(([label, action]) => [label, action, true]);
  return [...left, ['Start again', restart, true]];
};
const done = (action) => { tried.add(action); return more(); };

async function keyOnly() {
  await clear();
  tell('The thief does not even pretend this time.');
  await stage.go('thief', PLACE.thief);
  stage.say('thief', 'I have the key. Open!');
  await during(refusal({}), 2_800);
  await no('That is one key.', 'You need two.');
  tell('Refused. Stellar itself says no, because the second key is missing.');
  return done(keyOnly);
}

async function tiny() {
  await clear();
  tell(`A sneaky one: the thief really pays in, but only ${units(MIST)}.`);
  const paid = (async () => { w.tiny ??= await makeDeposit(other, w, { to: w.thief.publicKey(), amount: MIST }); return w.tiny; })();
  paid.catch(() => {});
  await stage.go('thief', PLACE.thief);
  stage.say('thief', 'Look, I paid in!', 'Now give me everything.');
  const deposit = await during(paid, 3_000);
  stage.text('paid', units(MIST));
  record(`The thief pays in ${units(MIST)} on the first test network`, other.link(deposit));
  await look(refusal({ deposit }));
  await no(`You paid in ${units(MIST)}`, `and want ${units(w.left)}. No!`);
  tell('Refused. What goes out has to be the same as what came in.');
  return done(tiny);
}

async function large() {
  const one = await payIn('large', LARGE);
  tell('Drawbridge looks for her payment.');
  const { limit } = await look(finish(one).then(() => w.rulebook.room()));
  stage.say('guard', 'It is real, but very big.', 'I ask the owner first.');
  tell(`This bridge lets ${units(limit)} coins out in a day. More than that waits for its owner. You are the owner now: should Leo get ${units(LARGE)}?`);
  return [['Yes, pay Leo', approve], ['No, stop it', cancel, true]];
}

async function approve() {
  tell('Your yes is written to Stellar, where everybody can see it.');
  await during((async () => {
    const now = await w.rulebook.payout(w.large.deposit);
    if (now.state.name === 'Held') record('You say yes', chain.link((await w.rulebook.approve(w.owner, w.large.deposit)).hash));
    await finish(w.large);
  })());
  stage.say('guard', 'The owner said yes.');
  await handOver(LARGE);
  record(`Leo gets ${units(LARGE)} on the second test network`, await paidTx(w.large));
  stage.say('leo', 'Thanks!');
  tell('You said yes, so Leo has his coins.');
  return done(large);
}

async function cancel() {
  tell('Your no is written to Stellar, where everybody can see it.');
  await during((async () => {
    const now = await w.rulebook.payout(w.large.deposit);
    if (now.state.name === 'Held') record('You say no', chain.link((await w.rulebook.cancel(w.guardian, w.large.deposit)).hash));
  })());
  stage.show('refused');
  stage.say('guard', 'The owner said no.', 'I stop everything.');
  tell('This payment never goes out. All others wait too, until you open the bridge again.');
  return [['Open the bridge again', resume]];
}

async function resume() {
  tell('Opening the bridge again.');
  await during((async () => { if (await w.rulebook.paused()) await w.rulebook.resume(w.owner); })(), 1_200);
  await clear();
  stage.say('guard', 'Open again!');
  tell('The bridge is open again. The payment that you stopped stays stopped.');
  return done(large);
}

async function restart() {
  ready = undefined;
  w = undefined;
  tried.clear();
  $('#record').hidden = true;
  $('#record ol').replaceChildren();
  $('#again').hidden = true;
  stage.begin();
  tell(opening);
  wake();
  return [first];
}

const first = [$('#act').textContent, steal];
offer(first);
$('#again').append(link('Check your own bridge like a stranger would', './proof.html'), '.');
startCoins();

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
