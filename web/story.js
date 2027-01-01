// The first page. One press, one thing that happens. Every step is a real
// transaction, and the picture only says "paid" or "refused" after the network did.
import { HAUL, HONEST, LARGE, MIST, Story } from '../cosigner/story.mjs';
import { stroops } from '../cosigner/policy.mjs';
import { Chain, units } from '../tools/chain.mjs';
import replay from '../deployments/replay.json';
import { startCoins } from './coins.js';
import { playRecordedLane, startLane } from './evm-lane.js';
import { link, make, onPress } from './doors.js';
import { readDrain, walletPage } from './drain.js';
import { remember } from './mine.js';
import { Recorded, recordedOn } from './recorded.js';
import { proofPanel } from './proof-panel.js';
import { PLACE, pause, theStage } from './stage.js';

const $ = (query) => document.querySelector(query);
const chain = new Chain('testnet');
const other = new Chain('futurenet');
const stage = theStage($('#scene'));
const { proof, clear: forget } = proofPanel($('#proof'));
const opening = $('#told').textContent;
let ready;
/** The bridge of this visitor. */
let run;

/** The one sentence under the picture. */
const tell = (text) => { $('#told').textContent = text; };
/** Shows the sentence long enough to read it, and waits for the network if that takes longer. */
const during = async (work, ms = 2_600) => (await Promise.all([work, pause(ms)]))[0];

/** The picture is done, so the words, the number on the bridge and the proof can follow. */
function conclude({ said, left, proofs }) {
  if (left) stage.text('balance', left);
  if (said) tell(said);
  proofs.forEach(proof);
}

/** An action that fails can be pressed again. */
function choice([label, action, quiet], button = make('button')) {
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
      if (error.name === 'Silent') {
        const next = await playRecorded();
        queueMicrotask(() => offer(...next));
        return;
      }
      tell('The test network did not answer, so this step is not finished. Press the button again in a moment, or watch a recorded run.');
      if (!$('#play')) {
        const play = choice(['Play the recorded run', playRecorded, true]);
        play.id = 'play';
        $('#buttons').append(play);
      }
    } finally {
      $('#story').classList.remove('busy');
      others.forEach((one) => { one.disabled = false; });
    }
  });
  return button;
}

/** `choices` are [label, action, quiet]. */
function offer(...choices) {
  // The first button stays, or people with a keyboard would lose their place.
  const list = choices.map((one, i) => choice(one, i ? undefined : $('#act')));
  $('#buttons').replaceChildren(...list);
}

/** Made when somebody looks around, so that the first press has less to wait for. */
function prepare() {
  if (!ready) {
    stage.show('filling');
    const story = new Story(chain, other);
    const mine = Promise.all([story.open(), story.farAnswers()]).then(([{ left }]) => {
      if (ready === mine) stage.text('balance', left);
      return story;
    }).catch((error) => {
      // Silence stays the answer, so that the next press plays the recorded run at once.
      if (ready === mine && error.name !== 'Silent') ready = undefined;
      throw error;
    })
      .finally(() => { if (ready === mine || !ready) stage.show('filling', false); });
    ready = mine;
  }
  return ready;
}
const wake = () => { prepare().catch(() => {}); };
for (const sign of ['pointermove', 'keydown', 'touchstart', 'scroll']) addEventListener(sign, wake, { once: true, passive: true });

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
  if (!run) {
    const soon = await Promise.race([bridge.then(() => true), pause(50)]);
    if (!soon) tell('First, your own test bridge gets 1,000,000 pretend coins. This takes about 20 seconds.');
  }
  run = await bridge;
  tell('The thief has the key to the wallet.');
  await stage.go('thief', PLACE.door);
  stage.say('thief', 'This key opens it!');
  stage.show('picking');
  const result = await during(run.steal());
  stage.show('picking', false);
  stage.hush();
  stage.show('opened');
  stage.bag(units(HAUL), 330);
  await Promise.all([stage.go('purse', 520, { speed: 130 }), stage.go('thief', PLACE.thief, { speed: 130 })]);
  stage.face('thief', -1);
  stage.say('thief', 'That was easy!');
  conclude(result);
  return [['Add Drawbridge', protectIt]];
}

// 2. The second key
async function protectIt() {
  tell('Drawbridge comes to guard the bridge.');
  const on = run.protect();
  on.catch(() => {});
  stage.show('opened', false);
  stage.hush();
  await Promise.all([stage.go('thief', PLACE.right, { speed: 380 }), stage.go('purse', PLACE.right, { speed: 380 })]);
  stage.show('has-bag', false);
  await stage.go('guard', PLACE.guard);
  stage.say('guard', 'I add a second lock.');
  stage.show('locking');
  const result = await during(on);
  if (!run.recorded) remember(result.rulebook);
  stage.show('locking', false);
  stage.show('guarded');
  stage.say('guard', 'I only open it', 'if somebody paid in.');
  conclude(result);
  return [['Let the thief try again', stealAgain]];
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

function no(result, ...words) {
  stage.show('refused');
  stage.show('scared');
  stage.face('guard', 1);
  stage.say('guard', ...words);
  conclude(result);
}

// 3. The thief again
async function stealAgain() {
  await clear();
  tell('The thief is back, and lies.');
  await stage.go('thief', PLACE.thief);
  stage.say('thief', 'A customer paid in!', `Give me ${units(HAUL)}.`);
  const answer = run.lie();
  answer.catch(() => {});
  await pause(3_000);
  tell('Drawbridge looks for that payment.');
  no(await look(answer), 'Nobody paid in.', 'So nothing goes out!');
  return [[`Now let Ana pay in ${units(HONEST)}`, honest]];
}

/** Ana brings coins to the left side. The sign changes when the network has them. */
async function payIn(name, amount) {
  await clear();
  tell(`Ana wants to send ${units(amount)} coins to Leo.`);
  const paid = run.deposit(name);
  paid.catch(() => {});
  await Promise.all([stage.go('ana', PLACE.ana), stage.go('leo', PLACE.leo)]);
  stage.bag(units(amount), 128);
  await pause(1_600);
  tell('She pays them in on this side of the river, on the first blockchain.');
  await stage.go('purse', 270, { speed: 75 });
  stage.show('has-bag', false);
  const result = await during(paid, 1_200);
  stage.text('paid', units(amount));
  conclude(result);
  await pause(1_500);
}

/** The bag comes out of the bridge and gets to Leo. */
async function handOver(amount, left) {
  stage.show('paid-out');
  stage.bag(units(amount), 270);
  await pause(900);
  stage.text('balance', left);
  await stage.go('purse', 524, { speed: 110 });
}

// 4. An honest customer
async function honest() {
  await payIn('honest', HONEST);
  tell('Drawbridge looks for her payment.');
  const result = await look(run.pay());
  stage.say('guard', `Yes! ${units(HONEST)} in,`, `so ${units(HONEST)} out.`);
  tell('It is there, and the amount is right. The gate opens.');
  await handOver(HONEST, result.left);
  stage.say('leo', 'Thanks, Ana!');
  conclude(result);
  $('#again').hidden = Boolean(run.recorded);
  return more();
}

// For those who want to see more
const tried = new Set();
const more = () => {
  const left = [
    [`Thief pays in ${units(MIST)}`, tiny], ['Thief uses only the key', keyOnly], [`Ana sends ${units(LARGE)}`, large],
  ].filter(([, action]) => !tried.has(action)).map(([label, action]) => [label, action, true]);
  // The recorded run has one order, and its numbers only fit that.
  return [...(run.recorded ? left.slice(0, 1) : left), ['Start again', restart, true]];
};
const done = (action) => { tried.add(action); return more(); };

async function keyOnly() {
  await clear();
  tell('The thief does not even pretend this time.');
  await stage.go('thief', PLACE.thief);
  stage.say('thief', 'I have the key. Open!');
  no(await during(run.keyOnly(), 2_800), 'That is one key.', 'You need two.');
  return done(keyOnly);
}

async function tiny() {
  await clear();
  tell(`A sneaky one: the thief really pays in, but only ${units(MIST)}.`);
  const paid = run.tinyDeposit();
  paid.catch(() => {});
  await stage.go('thief', PLACE.thief);
  stage.say('thief', 'Look, I paid in!', 'Now give me everything.');
  const deposit = await during(paid, 3_000);
  stage.text('paid', units(MIST));
  conclude(deposit);
  const result = await look(run.tinyTheft());
  no(result, `You paid in ${units(MIST)}`, `and want ${result.left}. No!`);
  return done(tiny);
}

async function large() {
  await payIn('large', LARGE);
  tell('Drawbridge looks for her payment.');
  const result = await look(run.ask());
  stage.say('guard', 'It is real, but very big.', 'I ask the owner first.');
  conclude(result);
  const choices = [['Yes, pay Leo', approve], ['No, stop it', cancel, true]];
  return run.recorded ? [choices[run.saidYes ? 1 : 0]] : choices;
}

async function approve() {
  tell('Your yes is written to Stellar, where everybody can see it.');
  const result = await during(run.approve());
  stage.say('guard', 'The owner said yes.');
  await handOver(LARGE, result.left);
  stage.say('leo', 'Thanks!');
  conclude(result);
  // The recorded run shows the no as well.
  return run.recorded ? more() : done(large);
}

async function cancel() {
  tell('Your no is written to Stellar, where everybody can see it.');
  const result = await during(run.cancel());
  stage.show('refused');
  stage.say('guard', 'The owner said no.', 'I stop everything.');
  conclude(result);
  return [['Open the bridge again', resume]];
}

async function resume() {
  tell('Opening the bridge again.');
  const result = await during(run.resume(), 1_200);
  await clear();
  stage.say('guard', 'Open again!');
  conclude(result);
  return done(large);
}

function reset() {
  ready = undefined;
  run = undefined;
  tried.clear();
  forget();
  $('#again').hidden = true;
  $('#recording').hidden = true;
  stage.begin();
  tell(opening);
}

async function restart() {
  reset();
  wake();
  return [first];
}

/** The same steps from deployments/story.json, from the start, so that nothing of it mixes with a live run. */
async function playRecorded() {
  reset();
  ready = Promise.resolve(new Recorded());
  stage.text('balance', (await (await ready).open()).left);
  $('#recording').textContent = `This is a recording. Its transactions are real. We made them on ${recordedOn}.`;
  $('#recording').hidden = false;
  playRecordedLane();
  setTimeout(() => $('#act').click());
  return [first];
}

const first = [$('#act').textContent, steal];
offer(first);
$('#again').append(link('Check your own bridge like a stranger would', './proof.html'), '.');
startLane();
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
