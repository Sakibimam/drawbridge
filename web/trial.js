// The second screen: print a test token like a thief, close the doors, and send
// the same thefts again.
import { Chain, units } from '../tools/chain.mjs';
import { check, headline } from '../tools/check.mjs';
import { explain, heldFor } from '../tools/holds.mjs';
import { cancel, createTrial, held, repair, steal } from '../tools/trial.mjs';
import demo from '../deployments/testnet.json';
import { doors, link, make } from './doors.js';
import { scene } from './scene.js';

const chain = new Chain('testnet');
const $ = (query) => document.querySelector(query);
const stage = $('#stage');
const button = $('#act');
const list = $('#trial-doors');
const move = scene($('#scene'));
let world;
let hold;
/** What the thief had when the doors were closed. */
let before = 0n;

const say = (text) => { $('#say').textContent = text; };
const receipt = (text, hash) => {
  const row = make('li');
  row.append(link(text, chain.link(hash)));
  $('#receipts').append(row);
};

/** Shows one button. If its action fails, the same button tries again. */
function offer(label, action) {
  button.textContent = label;
  button.disabled = false;
  button.onclick = async () => {
    button.disabled = true;
    try {
      await action();
    } catch (error) {
      console.error(error);
      say('Testnet did not answer as expected, and this step is not finished. Try it again.');
      offer(label, action);
    }
  };
}

async function count() {
  $('#loot').textContent = `${units(await held(chain, world) - before)} MYCOIN`;
}

/** Each theft and the door that it goes through. */
const MILLION = 10_000_000_000_000n;
const DOOR = { bridge: 'minter', key: 'issuer-keys', offer: 'open-offer', allowance: 'allowance' };
const THEFT = {
  bridge: 'a forged message to the bridge',
  key: 'a stolen second key',
  offer: 'the open sale',
  allowance: 'the spending permission',
};

function stamp(name, { printed, hold: id, hash }) {
  const text = printed ? `Printed ${units(printed)}` : id ? `${units(MILLION)} held` : 'Refused';
  const mark = make('p', `stamp ${printed ? 'bad' : 'good'}`, text);
  const row = list.querySelector(`[data-id="${DOOR[name]}"] div`);
  row?.querySelector('.stamp')?.remove();
  row?.append(mark);
  if (hash && (printed || id)) receipt(`${text} through ${THEFT[name]}`, hash);
}

async function show(result) {
  // The four doors stay in the same order, so that only their state changes.
  const order = Object.values(DOOR);
  const shown = result.paths.filter((p) => order.includes(p.id)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  doors(list, [...shown, ...result.paths.filter((p) => p.state !== 'closed' && !order.includes(p.id))], { chain, all: true });
  $('#trial-verdict').textContent = headline(result);
}

async function begin() {
  world = undefined;
  hold = undefined;
  before = 0n;
  $('#loot-name').textContent = 'The thief has';
  $('#receipts').replaceChildren();
  $('#trial-verdict').textContent = '';
  list.replaceChildren();
  $('#loot').textContent = '0 MYCOIN';
  stage.classList.remove('robbed', 'fixed');
  move();
  say('Making the token. This takes about 20 seconds.');
  world = await createTrial(chain, demo.bridge, (text) => say(`${text}.`));
  say('Checking it, with the same checker as above.');
  await show(await check(chain, world.asset.toString()));
  say('Its main key is locked, as issuers are told to do. It is still easy to print. You are the thief now.');
  offer('Print it in every way', rob);
}

async function rob() {
  const again = Boolean(world.drawbridge);
  say(again ? 'Sending the same four transactions again.' : 'Sending four transactions, one for each door.');
  move();
  move('waiting', '1,000,000');
  const { total, results } = await steal(chain, world, (name, result) => stamp(name, result));
  await count();
  if (!again) {
    move('crossed');
    stage.classList.add('robbed');
    say(`You printed ${units(total)} MYCOIN from nothing. Now you are the issuer. Close the doors.`);
    offer('Close the doors', close);
    return;
  }
  move('held');
  hold = results.bridge.hold;
  const [first] = await heldFor(chain, world.drawbridge, world.thief.publicKey());
  say(`Nothing was printed. Three doors refused. The bridge's message was accepted, but ${explain(first, { code: 'MYCOIN' }).text}`);
  offer('Cancel it as a guardian', stop);
}

async function close() {
  say('Creating a Drawbridge for your token.');
  const result = await repair(chain, world, ({ step, hash }) => {
    say(`${step}.`);
    if (hash) receipt(step, hash);
  });
  await show(result);
  stage.classList.remove('robbed');
  stage.classList.add('fixed');
  before = await held(chain, world);
  $('#loot-name').textContent = 'Printed since you closed the doors';
  await count();
  move();
  say('Closed and checked again. The bridge still works, up to 1,000 a day. Now try the same thefts.');
  offer('Try the same thefts again', rob);
}

async function stop() {
  say('One guardian says no.');
  const { hash } = await cancel(chain, world, hold);
  receipt('Cancelled by a guardian, and the bridge is paused', hash);
  move('back');
  await show(await check(chain, world.asset.toString()));
  say('Cancelled. Those coins never existed, and the same call paused the bridge. Honest transfers that still arrive are held, not lost.');
  offer('Start again with a new token', begin);
}

export function startTrial() {
  offer('Make my test token', begin);
}
