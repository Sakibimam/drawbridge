import { Asset, Operation, nativeToScVal, scValToNative } from '@stellar/stellar-sdk';
import { Chain, arg, units } from '../tools/chain.mjs';
import { transfer } from '../tools/axelar.mjs';
import demo from '../deployments/testnet.json';
import { scene } from './scene.js';

const chain = new Chain('testnet');
const $ = (query) => document.querySelector(query);
const lanes = { open: $('#open'), safe: $('#safe') };
const button = $('#act');
let me;
let holdId;

// ---- What the visitor sees --------------------------------------------------

const say = (text) => { $('#say').textContent = text; };

/** Moves a lane's truck. States: waiting, crossed, held, back, or none. */
function show(name, state, { cargo, forged } = {}) {
  const lane = lanes[name];
  const truck = lane.querySelector('.truck');
  if (cargo) lane.querySelector('text').textContent = cargo;
  if (forged !== undefined) lane.classList.toggle('forged', forged);
  truck.classList.toggle('drive', Boolean(state));
  lane.classList.remove('waiting', 'crossed', 'held', 'back');
  truck.getBoundingClientRect(); // applies the start position before it moves
  if (state) lane.classList.add(state);
}

async function showBalances() {
  const [open, safe] = await Promise.all(['open', 'safe'].map(
    (name) => chain.read(demo[name].contract, 'balance', arg.address(me.publicKey())),
  ));
  lanes.open.querySelector('strong').textContent = `${units(open)} OPEN`;
  lanes.safe.querySelector('strong').textContent = `${units(safe)} SAFE`;
  return { open, safe };
}

/** The words next to the SAFE balance. */
const note = (text) => { lanes.safe.querySelector('.result span').textContent = text; };

function link(text, href) {
  const a = document.createElement('a');
  Object.assign(a, { href, textContent: text, target: '_blank', rel: 'noopener' });
  const li = document.createElement('li');
  li.append(a);
  return li;
}
const receipt = (text, hash) => $('#receipts').append(link(text, chain.link(hash)));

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
      say('Testnet did not answer as expected. Your last step was not finished. Try it again.');
      offer(label, action);
    }
  };
}

// ---- The steps --------------------------------------------------------------

async function prepare() {
  say('Making you a test account. No wallet needed.');
  me = await chain.newAccount();
  await chain.send(me, ['open', 'safe'].map((name) => {
    const [code, issuer] = demo[name].asset.split(':');
    return Operation.changeTrust({ asset: new Asset(code, issuer) });
  }));
  say('Your test account is ready. You are the thief: make the bridge send you 1,000,000 of each token.');
  offer('Hack the bridge', hack);
}

async function hack() {
  say('Sending one forged message to both tokens.');
  for (const name of ['open', 'safe']) {
    show(name);
    show(name, 'waiting', { cargo: '1,000,000', forged: true });
  }
  const { hash, value } = await chain.call(me, demo.bridge, 'hack', arg.address(me.publicKey()));
  holdId = value;
  const [hold] = await Promise.all([
    chain.read(demo.drawbridge, 'held', arg.u32(holdId)), showBalances(),
  ]);
  if (hold.to !== me.publicKey()) throw new Error('That hold belongs to somebody else');
  show('open', 'crossed');
  lanes.open.classList.add('robbed');
  show('safe', 'held');
  note(`${units(hold.amount)} held`);
  receipt(`You forged ${units(hold.amount)} units for both tokens`, hash);
  say(`OPEN printed the money. SAFE did not: ${units(hold.amount)} is held. Now you are the issuer.`);
  offer('Cancel the forged mint', cancel);
}

async function cancel() {
  say('Cancelling the held mint.');
  const { hash } = await chain.call(me, demo.desk, 'cancel', arg.address(me.publicKey()), arg.u32(holdId));
  const hold = await chain.read(demo.drawbridge, 'held', arg.u32(holdId));
  if (!hold.cancelled) throw new Error('Not cancelled');
  show('safe', 'back');
  note('in your account');
  receipt('You cancelled the forged SAFE', hash);
  say('Cancelled. The SAFE was never created. Now an honest transfer: 1 SAFE through the real Axelar network.');
  offer('Send 1 SAFE through Axelar', overAxelar);
}

async function overAxelar() {
  say('Giving you 1 SAFE to send.');
  show('safe');
  let { safe } = await showBalances();
  if (safe === 0n) {
    const given = await chain.call(me, demo.bridge, 'send', arg.address(me.publicKey()));
    receipt('You received 1 SAFE within the limit', given.hash);
    ({ safe } = await showBalances());
  }
  show('safe', 'waiting', { cargo: '1 SAFE', forged: false });
  const { sequence } = await chain.rpc.getLatestLedger();
  const sent = await transfer(chain, me, demo.axelar.tokenId, me.publicKey(), 10_000_000n);
  receipt('You sent 1 SAFE to Axelar', sent.hash);
  await showBalances();

  const started = Date.now();
  const clock = setInterval(() => {
    const seconds = Math.round((Date.now() - started) / 1000);
    say(`Axelar's validators are checking your transfer. This usually takes about a minute. ${seconds} s`);
  }, 1000);
  let end;
  try {
    end = await arrival(sequence);
  } finally {
    clearInterval(clock);
  }
  if (!end) {
    say('Axelar is slow right now. Your transfer goes on without this page. The recorded transfers below show how it ends.');
  } else if (end.name === 'minted') {
    show('safe', 'crossed');
    receipt('Axelar minted your 1 SAFE through Drawbridge', end.hash);
    await showBalances();
    say('Your 1 SAFE arrived. Axelar minted it through Drawbridge, with Axelar\'s own code unchanged.');
  } else {
    show('safe', 'held');
    note('1 held');
    receipt('Drawbridge held your transfer', end.hash);
    say('Other visitors used up Axelar\'s limit for today, so Drawbridge holds your 1 SAFE until there is room.');
  }
  offer('Start again', () => {
    $('#receipts').replaceChildren();
    lanes.open.classList.remove('robbed');
    show('open');
    show('safe');
    note('in your account');
    lanes.open.querySelector('strong').textContent = '0 OPEN';
    lanes.safe.querySelector('strong').textContent = '0 SAFE';
    button.textContent = 'Hack the bridge';
    return prepare();
  });
}

/** Waits for Drawbridge's own event about a mint from Axelar to this visitor. */
async function arrival(startLedger) {
  const topics = ['minted', 'held'].map((name) => [
    nativeToScVal(name, { type: 'symbol' }), arg.address(demo.axelar.manager), arg.address(me.publicKey()),
  ].map((topic) => topic.toXDR('base64')));
  for (let i = 0; i < 80; i++) {
    const { events } = await chain.rpc.getEvents({
      startLedger, limit: 10, filters: [{ type: 'contract', contractIds: [demo.drawbridge], topics }],
    }).catch(() => ({ events: [] }));
    if (events[0]) return { name: scValToNative(events[0].topic[0]), hash: events[0].txHash };
    await new Promise((done) => setTimeout(done, 3000));
  }
  return undefined;
}

// ---- Start ------------------------------------------------------------------

document.querySelectorAll('.scene').forEach((place) => { place.innerHTML = scene; });
const tx = (name) => chain.link(demo.transactions[name]);
$('#recorded').append(
  link('5 SAFE sent through Axelar', tx('5 SAFE sent over Axelar')),
  link('5 SAFE minted on arrival', tx('5 SAFE minted')),
  link('150 SAFE sent through Axelar', tx('150 SAFE sent over Axelar')),
  link('150 SAFE held on arrival', tx('150 SAFE held')),
);
$('#lock').append(
  link('Before: the issuer\'s key mints 1 SAFE by itself', tx('issuer key can mint before the lock')),
  link('The lock: that key can sign nothing any more', tx('issuer locked')),
);
const contract = (name, id) => link(`${name}: ${id}`, `https://stellar.expert/explorer/testnet/contract/${id}`);
$('#contracts').append(
  contract('Drawbridge', demo.drawbridge), contract('SAFE', demo.safe.contract),
  contract('OPEN', demo.open.contract), contract('Hacked demo bridge', demo.bridge),
  contract('Demo issuer desk', demo.desk), contract('Axelar token manager', demo.axelar.manager),
);
button.disabled = true;
prepare().catch((error) => {
  console.error(error);
  say('Testnet did not give you a test account. Check your connection, then try again.');
  offer('Try again', prepare);
});
