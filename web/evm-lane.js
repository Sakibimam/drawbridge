// The same rules with a deposit from Base Sepolia. The deposit is a real one that we
// made. It is read live, and a test bridge of this visitor pays it out in XLM.
import { createXlmBridge, mustExist, payOut } from '../cosigner/demo.mjs';
import { EvmDeposits } from '../cosigner/evm.mjs';
import { stroops } from '../cosigner/policy.mjs';
import { BY } from '../cosigner/story.mjs';
import { Chain, units } from '../tools/chain.mjs';
import evm from '../deployments/evm.json';
import { link, make, onPress } from './doors.js';
import { proofPanel } from './proof-panel.js';

const $ = (query) => document.querySelector(query);
const AMOUNT = BigInt(evm.deposit.stroops);
const ETH = Number(AMOUNT * BigInt(evm.weiPerStroop)) / 1e18;
const madeOn = new Date(evm.paidAt).toLocaleDateString('en-GB', { dateStyle: 'long' });
const bare = (hash) => hash.slice(2);
const scan = (kind, id) => `${evm.explorer}/${kind}/${id}`;

const paidIn = {
  step: `${ETH} ETH comes in on Base`, decidedBy: 'Base network', reason: 'A real payment on a test network. Its data names the receiver on Stellar.', network: evm.network, tx: evm.deposit.hash, account: evm.vault,
};
const paidOut = (tx, whose) => ({
  step: `${whose} pays ${units(AMOUNT)} XLM on Stellar`, decidedBy: BY.cosigner, reason: 'Signed. The deposit on Base has the same receiver and the same amount.', network: 'testnet', tx,
});
const refused = (step, { reason, ...more }) => ({
  step, decidedBy: BY.cosigner, reason: `Refused. ${reason}.`, network: 'testnet', unit: 'XLM', ...more,
});

/** Shows what we saved, for when a network is silent. Returns nothing, asks nobody. */
let showRecorded = () => {};
export const playRecordedLane = () => showRecorded({ unlessBusy: true });

export function startLane() {
  const chain = new Chain('testnet');
  const deposits = new EvmDeposits(evm);
  const { proof, clear } = proofPanel($('#evm-proof'));
  const tell = (text) => { $('#evm-told').textContent = text; };
  const check = (...texts) => $('#evm-checks').replaceChildren(...texts.map((text) => make('li', '', text)));
  let bridge;
  let w;
  let event;
  let noted;
  let busy = false;
  /** Recorded cards never stand next to live ones. */
  let recorded = false;

  $('#evm-made').append(
    `We made this deposit on ${madeOn}: `, link(`${ETH} ETH on Base`, scan('tx', evm.deposit.hash)),
    ', paid to ', link('our test vault', scan('address', evm.vault)),
    ' for ', link('this receiver on Stellar', `https://stellar.expert/explorer/testnet/account/${evm.deposit.to}`),
    `. At our test rate that is ${units(AMOUNT)} XLM. You check it, and a test bridge of your own pays it.`,
  );

  /** One bridge for each visitor, made at the first press. */
  async function mine() {
    bridge ??= createXlmBridge(chain, deposits, () => {}, (one) => {
      if (one.status === 'noted') noted = one;
      else event = one;
    }).catch((error) => { bridge = undefined; throw error; });
    w = await bridge;
    return w;
  }

  async function left() {
    await chain.caughtUp((await chain.latest()).sequence);
    const { balances } = await chain.patiently(() => chain.horizon.loadAccount(w.wallet.publicKey()));
    return stroops(balances.find((one) => one.asset_type === 'native').balance);
  }

  /** Asks for a payout that has to be refused. */
  async function refusal(step, hash) {
    const before = await left();
    try {
      await payOut(chain, w, { to: evm.deposit.to, amount: AMOUNT, deposit: bare(hash) });
    } catch (error) {
      if (error.name !== 'No') throw error;
      const reason = event.reason.replace(/\.$/, '');
      const now = await left();
      if (now !== before) throw new Error('The wallet has another amount than before');
      const note = Promise.resolve(w.signer.noting).then(() => (noted?.deposit === bare(hash) ? noted.hash : undefined));
      proof(refused(step, { reason, account: w.wallet.publicKey(), balance: units(now), note }));
      return reason;
    }
    throw new Error('This payment should have been refused');
  }

  showRecorded = ({ unlessBusy = false } = {}) => {
    if (unlessBusy && busy) return;
    recorded = true;
    clear();
    check();
    proof(paidIn);
    proof(paidOut(evm.payout.hash, 'Our bridge'));
    proof(refused('The same deposit, a second time', { reason: evm.refusal.reason, account: evm.payout.wallet, note: evm.refusal.note }));
    tell(`This is our recording from ${madeOn}. Its transactions are real.`);
  };

  const button = (id, action) => onPress($(id), async () => {
    const both = [$('#evm-pay'), $('#evm-wrong')];
    const other = both.find((one) => one !== $(id));
    other.disabled = true;
    busy = true;
    if (recorded) clear();
    recorded = false;
    try {
      await action();
    } catch (error) {
      console.error(error);
      showRecorded();
      tell(`A test network did not answer. Press the button again in a moment. Below is our recording from ${madeOn}, and its transactions are real.`);
    } finally {
      other.disabled = false;
      busy = false;
    }
  });

  let paid;
  button('#evm-pay', async () => {
    if (paid) {
      tell('The same deposit again. Drawbridge looks in its rulebook.');
      await refusal('The same deposit, a second time', evm.deposit.hash);
      tell('Refused. This deposit was used already, and one deposit pays once.');
      return;
    }
    tell('Reading the deposit from Base.');
    check();
    const found = await deposits.find(bare(evm.deposit.hash));
    check(
      'It exists on Base, and it did not fail',
      'It went to the vault of the bridge',
      `It has at least ${evm.confirmations} confirmations`,
      `It names one receiver on Stellar: ${found.to.slice(0, 4)}…${found.to.slice(-4)}`,
      `It is worth ${units(found.amount)} XLM`,
    );
    proof(paidIn);
    if (!w) tell('The deposit is real. Now your own test bridge gets its wallet and its second key. This takes about 20 seconds.');
    await Promise.all([mine(), mustExist(chain, found.to)]);
    tell('Drawbridge checks the deposit again and signs.');
    let hash;
    try {
      ({ hash } = await payOut(chain, w, { to: found.to, amount: found.amount, deposit: bare(evm.deposit.hash) }));
    } catch (error) {
      // An earlier press got through, and only its answer was lost.
      if (!/already/.test(error.code)) throw error;
      const { state } = await w.rulebook.payout(bare(evm.deposit.hash));
      if (!await w.signer.arrived(state.tx)) throw error;
      hash = state.tx;
    }
    proof(paidOut(hash, 'Your bridge'));
    paid = true;
    $('#evm-pay').textContent = 'Try to get it paid twice';
    tell(`Paid. ${ETH} ETH came in on Base, so ${units(found.amount)} XLM went out on Stellar. Your bridge has its own rulebook, so it can pay this deposit once.`);
  });

  button('#evm-wrong', async () => {
    if (!w) {
      tell('First, your own test bridge gets its wallet and its second key. This takes about 20 seconds.');
    }
    check();
    await mine();
    tell('Somebody shows a real payment on Base and wants coins for it.');
    const reason = await refusal('A real payment on Base that went to another address', evm.other.hash);
    proof({
      step: 'The payment that was shown', decidedBy: 'Base network', reason: 'It is real, but it went to another address than the vault.', network: evm.network, tx: evm.other.hash, account: evm.other.to,
    });
    tell(`Refused. ${reason}.`);
  });
}
