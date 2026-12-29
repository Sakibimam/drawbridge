// One honest transfer over the real Axelar testnet, and the status page for
// transfers that a Drawbridge held.
import { Asset, Operation, StrKey, nativeToScVal, scValToNative } from '@stellar/stellar-sdk';
import { transfer } from '../tools/axelar.mjs';
import { Chain, UNIT, arg } from '../tools/chain.mjs';
import { ask, instances } from '../tools/contracts.mjs';
import { KNOWN } from '../tools/known.mjs';
import { explain, heldFor } from '../tools/holds.mjs';
import demo from '../deployments/testnet.json';
import { link, make, onPress } from './doors.js';

const chain = new Chain('testnet');
const $ = (query) => document.querySelector(query);

/** Runs `action` when the button is pressed. Problems are told next to it. */
function pressing(button, say, action) {
  onPress(button, async () => {
    try {
      await action();
    } catch (error) {
      console.error(error);
      say(error.constructor === Error ? `${error.message}.` : 'Testnet did not answer as expected. Try it again.');
    }
  });
}

export function startAxelar() {
  const say = (text) => { $('#axelar-say').textContent = text; };
  const receipts = $('#axelar-receipts');
  const receipt = (text, hash) => {
    const row = make('li');
    row.append(link(text, chain.link(hash)));
    receipts.append(row);
  };
  pressing($('#axelar-act'), say, async () => {
    receipts.replaceChildren();
    say('Making you a test account.');
    const me = await chain.newAccount();
    const [code, issuer] = demo.safe.asset.split(':');
    await chain.send(me, Operation.changeTrust({ asset: new Asset(code, issuer) }));
    say('Giving you 1 SAFE to send.');
    const { value, hash } = await chain.call(me, demo.bridge, 'forge', arg.address(demo.safe.contract), arg.address(me.publicKey()), arg.i128(UNIT));
    if (await chain.read(demo.safe.contract, 'balance', arg.address(me.publicKey())) < UNIT) {
      throw new Error(`Other visitors used up the test coins for now, so yours are held as number ${value}. The recorded transfers show how it goes`);
    }
    receipt('You received 1 SAFE', hash);
    const { sequence } = await chain.latest();
    const sent = await transfer(chain, me, demo.axelar.tokenId, me.publicKey(), UNIT);
    receipt('You sent it to Axelar, where it was burned', sent.hash);
    const started = Date.now();
    say('Axelar\'s validators are checking your transfer. This usually takes about a minute.');
    // Outside of the spoken status, or a screen reader would count along.
    const clock = setInterval(() => { $('#axelar-clock').textContent = `${Math.round((Date.now() - started) / 1000)} s`; }, 1000);
    const end = await arrival(me, sequence).finally(() => {
      clearInterval(clock);
      $('#axelar-clock').textContent = '';
    });
    if (!end) say('Axelar is slow right now. Your transfer goes on without this page.');
    else {
      receipt(end.name === 'minted' ? 'Axelar minted it through Drawbridge' : 'Drawbridge held it', end.hash);
      say(end.name === 'minted' ? 'It arrived. Axelar minted it through Drawbridge, with Axelar\'s own code unchanged.'
        : 'Other visitors used up Axelar\'s limit for now, so Drawbridge holds it until there is room.');
    }
  });
}

/** Waits for Drawbridge's own event about a mint from Axelar to this visitor. */
async function arrival(me, startLedger) {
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

export function startStatus() {
  const place = $('#held');
  const say = (text) => place.replaceChildren(make('p', '', text));
  const [drawbridge, address] = [$('#held-drawbridge'), $('#held-address')];
  drawbridge.value = demo.drawbridge;
  address.value = demo.axelar.holder;
  const look = async () => {
    const [id, to] = [drawbridge.value.trim(), address.value.trim()];
    if (!StrKey.isValidContract(id)) throw new Error('The Drawbridge address starts with C and has 56 letters');
    if (!StrKey.isValidEd25519PublicKey(to) && !StrKey.isValidContract(to)) throw new Error('Your address starts with G or C and has 56 letters');
    say('Looking for held transfers.');
    const [found, code, running] = await Promise.all([heldFor(chain, id, to), ask(chain, id, 'symbol'), instances(chain, [id])]);
    const notes = [];
    if (KNOWN[running.get(id)?.hash] !== 'Drawbridge') notes.push('We do not know the code of this contract, so its answers can be wrong.');
    if (found.unread) notes.push(`${found.unread} older transfers could not be read here.`);
    if (!found.length) { say(['Nothing is held for this address.', ...notes].join(' ')); return; }
    const list = make('ul', 'plain-list');
    list.append(...found.map((hold) => {
      const { state, text } = explain(hold, { code });
      const row = make('li', '', `Number ${hold.id}: ${text}`);
      if (state === 'ready') {
        const button = make('button', 'plain', 'Release it');
        button.type = 'button';
        const note = make('span');
        onPress(button, async () => {
          note.textContent = ' Releasing it.';
          try {
            await chain.call(await chain.newAccount(), id, 'release', arg.u32(hold.id));
            await look();
          } catch (error) {
            console.error(error);
            note.textContent = error.name === 'Refused' ? ' Drawbridge refused it now. Somebody else may have used the room first. Show your transfers again for the new time.'
              : ' Testnet did not answer. Try it again.';
          }
        });
        row.append(' ', button, note);
      }
      return row;
    }));
    place.replaceChildren(list, ...notes.map((text) => make('p', 'note', text)));
  };
  const submit = $('#status button');
  pressing(submit, say, look);
  $('#status').addEventListener('submit', (event) => event.preventDefault());
}
