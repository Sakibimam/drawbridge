// The first screen. You rob a bridge, protect it, and try again. Every step is
// a real transaction, and the co-signer is the same code as on a server.
import {
  FILLED, balance, createBridge, makeDeposit, payOut, turnOn, writePayout,
} from '../cosigner/demo.mjs';
import { audit } from '../cosigner/audit.mjs';
import { toHex } from '../cosigner/bytes.mjs';
import { Chain, UNIT, units } from '../tools/chain.mjs';
import replay from '../deployments/replay.json';
import { link, make, onPress } from './doors.js';
import { showRoom } from './room.js';
import { scene } from './scene.js';

const $ = (query) => document.querySelector(query);
const chain = new Chain('testnet');
const other = new Chain('futurenet');
const HAUL = 500_000n * UNIT;
const HONEST = 250n * UNIT;
const LARGE = 5_000n * UNIT;
const MIST = UNIT / 1_000n;

const stage = $('#stage');
const button = $('#act');
const move = scene($('#scene'));
const say = (text) => { $('#say').textContent = text; };
let ready;
let w;
let refused = [];
/** What the thief has. It never grows after the protection is on. */
let loot = 0n;

function offer(label, action) {
  button.textContent = label;
  let next;
  onPress(button, async () => {
    try {
      next = await action();
    } catch (error) {
      console.error(error);
      say('A test network did not answer as expected, and this step is not finished. Press the button again in a moment. ');
      $('#say').append(link('Or look at a recorded run', `./proof.html?rulebook=${replay.with.rulebook}`));
    }
    if (next) queueMicrotask(() => offer(...next));
  });
}

/** Made when somebody looks around, so that the first press has less to wait for. */
const prepare = () => {
  ready ??= createBridge(chain, other).catch((error) => { ready = undefined; throw error; });
  return ready;
};
const wake = () => { prepare().catch(() => {}); };
for (const sign of ['pointermove', 'keydown', 'touchstart', 'scroll']) addEventListener(sign, wake, { once: true, passive: true });

async function count() {
  // Horizon runs behind the server that took the transaction.
  await chain.caughtUp((await chain.latest()).sequence);
  const text = await balance(chain, w, w.thief);
  $('#loot').textContent = `${units(BigInt(text.replace('.', '')))} COIN`;
}

/** Transactions that the ledger has. Those stay there, so each is asked for once. */
const landed = new Set();
async function look(list) {
  await Promise.all(list.map(({ state }) => state.tx).filter((tx) => tx && !landed.has(tx)).map(async (tx) => {
    if (await w.signer.arrived(tx)) landed.add(tx);
  }));
}

async function refresh(note) {
  const [room, paused, list] = await Promise.all([w.rulebook.room(), w.rulebook.paused(), w.rulebook.latest()]);
  await look(list);
  const foot = make('div', 'foot');
  const result = make('p', '', note ?? '');
  result.setAttribute('role', 'status');
  const check = make('button', 'quiet', 'Check the co-signer');
  onPress(check, async () => {
    const { paid, strange } = await audit(chain, w.rulebook);
    result.textContent = strange.length
      ? `${strange.length} payments are not in the rulebook.`
      : `${paid.length} of ${paid.length} payouts since the protection are in the public rulebook. Nothing went around it.`;
  });
  foot.append(check, result, link('The rulebook on Stellar', `https://stellar.expert/explorer/testnet/contract/${w.rulebook.contract}`));
  showRoom($('#room'), {
    chain,
    other,
    code: 'COIN',
    room,
    paused,
    list,
    landed,
    refused,
    names: { [w.thief.publicKey()]: 'the thief', [w.customer.publicKey()]: 'a customer' },
    actions: { approve, cancel, resume },
    foot,
  });
}

async function rob() {
  say('Preparing a bridge with 1,000,000 COIN. This takes about 20 seconds.');
  w = await prepare();
  move('waiting', units(HAUL));
  say('You sign one payment with the stolen key.');
  // Pressing again after a lost answer must not rob twice.
  w.theft ??= await writePayout(chain, w, { to: w.thief.publicKey(), amount: HAUL });
  try {
    await chain.submit(w.theft);
  } catch (error) {
    if (!await chain.arrived(toHex(w.theft.hash()))) { w.theft = undefined; throw error; }
  }
  loot = HAUL;
  move('crossed');
  stage.classList.add('robbed');
  await count();
  say(`One key, one payment, and ${units(loot)} COIN are yours. Nothing asked where the money came from. Now you run the bridge. Protect what is left.`);
  return ['Add the second key', protectIt];
}

async function protectIt() {
  say('Writing the limits to Stellar.');
  // The thief also tries what the ledger shows: a tiny deposit before a large payout.
  const tiny = w.tiny ?? makeDeposit(other, w, { to: w.thief.publicKey(), amount: MIST });
  tiny.catch?.(() => {});
  if (!w.signer) await turnOn(chain, other, w, ({ text }) => say(`${text}.`));
  w.tiny = await tiny;
  stage.classList.remove('robbed');
  stage.classList.add('fixed');
  move();
  await refresh();
  say('Every payment needs two of three keys now. The money did not move, and the bridge works as before. You still have the stolen key.');
  return ['Rob it again', robAgain];
}

/** Tries one theft. The answer has to be a clear no. */
async function attempt(order, reasonAlone) {
  const entry = { to: w.thief.publicKey(), amount: order.amount };
  try {
    if (reasonAlone) await chain.submit(await writePayout(chain, w, entry));
    else await payOut(chain, w, { ...entry, deposit: order.deposit });
  } catch (error) {
    if (error.name !== 'Refused' && error.name !== 'No') throw error;
    refused.unshift({ ...entry, reason: reasonAlone ?? error.message, link: order.link });
    return;
  }
  throw new Error('This payout should have been refused');
}

async function robAgain() {
  refused = [];
  move('waiting', units(FILLED - HAUL));
  say('Three tricks: the stolen key alone, a deposit that does not exist, and a tiny real deposit.');
  const left = FILLED - HAUL;
  await attempt({ amount: left }, 'With the stolen key alone. The network wants a second signature.');
  await attempt({ amount: left, deposit: 'ab'.repeat(32) });
  await attempt({ amount: left, deposit: w.tiny, link: ['The tiny deposit', other.link(w.tiny)] });
  move('held');
  await Promise.all([count(), refresh()]);
  say('Refused three times. You got nothing more, and you did not even use up the limit. Now see that honest people still get their money.');
  return ['Send 250 as a customer', honest];
}

async function deposit(name, amount) {
  w[name] ??= { to: w.customer.publicKey(), amount };
  w[name].deposit ??= await makeDeposit(other, w, w[name]);
  return w[name];
}

async function honest() {
  move();
  move('waiting', '250');
  say('A customer pays 250 to the bridge on the other network.');
  const order = await deposit('order', HONEST);
  say('Drawbridge found the deposit. It writes its decision to Stellar and signs.');
  await finish(order);
  move('crossed');
  await refresh();
  say('Paid. The payout on Stellar names the deposit on the other network, so anybody can compare the two. Now a real deposit that is far over the limit of 1,000 a day.');
  return ['Send 5,000 as a customer', large];
}

/** Pays, also if an earlier try got through and only its answer was lost. */
async function finish(order) {
  try {
    return await payOut(chain, w, order);
  } catch (error) {
    if (error.name !== 'No' || !/already/.test(error.code)) throw error;
    // Signed is not paid. If it is not on the ledger, this step is not finished.
    const { state } = await w.rulebook.payout(order.deposit);
    if (!await w.signer.arrived(state.tx)) throw error;
    return { status: 'signed' };
  }
}

async function large() {
  move();
  move('waiting', '5,000');
  say('A customer pays 5,000 to the bridge on the other network.');
  await finish(await deposit('large', LARGE));
  move('held');
  await refresh();
  say('The deposit is real, but the amount is unusual. So it waits, and you decide below: approve or cancel.');
  $('#room').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  return ['Start again with a new bridge', restart];
}

/** A button in the control room failed. It stays, so that it can be pressed again. */
const carefully = (action) => async (one) => {
  try {
    await action(one);
  } catch (error) {
    console.error(error);
    await refresh('That did not work. Try again.').catch(() => {});
  }
};

const approve = carefully(async (one) => {
  const now = await w.rulebook.payout(one.deposit);
  if (now.state.name === 'Held') await w.rulebook.approve(w.owner, one.deposit);
  await finish(one);
  move('crossed');
  await refresh('Approved and paid. The approval is public.');
  say('Approved and paid. Everybody can see that you decided it.');
});

const cancel = carefully(async (one) => {
  await w.rulebook.cancel(w.guardian, one.deposit);
  move('back');
  await refresh('Cancelled, and all other payouts are paused until the owner resumes them.');
  say('Cancelled. The same step paused every other payout, because a bad one rarely comes alone.');
});

const resume = carefully(async () => {
  await w.rulebook.resume(w.owner);
  await refresh('Payouts run again.');
});

async function restart() {
  ready = undefined;
  refused = [];
  loot = 0n;
  $('#loot').textContent = '0 COIN';
  $('#room').hidden = true;
  stage.classList.remove('robbed', 'fixed');
  move();
  wake();
  say('A new bridge with one key. You stole it.');
  return ['Rob the bridge', rob];
}

offer('Rob the bridge', rob);
const done = $('#replayed');
done.append(
  link('All 95 thefts in one transaction', chain.link(replay.without.transaction)), ', ',
  link('the protected wallet', `./proof.html?rulebook=${replay.with.rulebook}`), ', ',
  link('the tiny deposit', other.link(replay.with.tinyDeposit)), '. Run it yourself with ', make('code', '', 'npm run replay'), '.',
);
