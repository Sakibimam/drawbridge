// The steps of the demo, without any picture. Each one does something real on the
// test networks and says what happened, who decided it, and why. The page shows
// it, and `npm run record:story` writes it down.
import { UNIT, units } from '../tools/chain.mjs';
import { toHex } from './bytes.mjs';
import {
  FILLED, LIMIT, balance, createBridge, makeDeposit, makeRules, payOut, turnOn, writePayout,
} from './demo.mjs';
import { stroops } from './policy.mjs';
import { readWallet } from './wallet.mjs';

/** The amounts of the demo. Everything else is read or worked out. */
export const HAUL = FILLED / 2n;
export const HONEST = LIMIT / 4n;
export const LARGE = 5n * LIMIT;
export const MIST = UNIT / 1_000n;

/** How long the first blockchain may be silent before the page plays the recorded run. */
export const PATIENCE = 15_000;

/** The first blockchain gives no test money, so no payment can come in. */
export class Silent extends Error {
  constructor() {
    super('Friendbot of Futurenet did not answer');
    this.name = 'Silent';
  }
}

/** Who can say yes or no. */
export const BY = { network: 'Stellar network', rulebook: 'rulebook contract', cosigner: 'Drawbridge co-signer' };

/** The rulebook holds and cancels. Everything else is a check of the co-signer. */
const decider = ({ status, code }) => (status === 'held' || code === 'cancelled' ? BY.rulebook : BY.cosigner);

export class Story {
  constructor(chain, other) {
    Object.assign(this, { chain, other });
  }

  /** A bridge with one key and a full wallet. */
  async open() {
    this.other.friendly = false;
    this.since = Date.now();
    this.w = await createBridge(this.chain, this.other);
    await this.count();
    makeRules(this.chain, this.w).catch(() => {});
    return { left: units(this.w.left) };
  }

  /** Waits until friendbot of the first blockchain answered, or says that it did not. */
  async farAnswers() {
    while (!this.other.friendly) {
      if (Date.now() - this.since >= PATIENCE) throw new Silent();
      await new Promise((done) => { setTimeout(done, 200); });
    }
  }

  /** Reads from the network who has how much. */
  async count() {
    const { chain, w } = this;
    // Horizon runs behind the server that took the transaction.
    await chain.caughtUp((await chain.latest()).sequence);
    const [left, stolen] = await Promise.all([w.wallet, w.thief].map(async (who) => stroops(await balance(chain, w, who))));
    Object.assign(w, { left, stolen });
    return units(left);
  }

  /** What the co-signer said last. */
  heard() {
    const { event } = this;
    if (!event) throw new Error('The co-signer said nothing');
    return { decidedBy: decider(event), reason: event.reason };
  }

  async steal() {
    const { chain, w } = this;
    // Pressing again after a lost answer must not steal twice.
    w.theft ??= await writePayout(chain, w, { to: w.thief.publicKey(), amount: HAUL });
    const tx = toHex(w.theft.hash());
    try {
      await chain.submit(w.theft);
    } catch (error) {
      if (!await chain.arrived(tx)) { w.theft = undefined; throw error; }
    }
    return {
      said: `${units(HAUL)} coins are gone. Nobody checked if anyone had paid in.`,
      left: await this.count(),
      proofs: [{
        step: `The thief takes ${units(HAUL)} with one key`, decidedBy: BY.network, reason: 'Allowed. This wallet asks for one key, and the thief has it.', network: 'testnet', tx,
      }],
    };
  }

  async protect() {
    const { chain, other, w } = this;
    if (!w.signer) {
      await turnOn(chain, other, w, ({ hash }) => { if (hash) w.protection = hash; }, (event) => { this[event.status === 'noted' ? 'noted' : 'event'] = event; });
    }
    const { thresholds } = await readWallet(chain, w.wallet.publicKey());
    if (thresholds.med_threshold !== 2) throw new Error('The wallet does not need two keys');
    return {
      said: 'Now one key is not enough. The second key belongs to Drawbridge.',
      rulebook: w.rulebook.contract,
      proofs: [{
        step: 'The wallet gets its second key', decidedBy: BY.network, reason: 'From now on this wallet needs two of its three keys.', network: 'testnet', tx: w.protection, account: w.wallet.publicKey(),
      }],
    };
  }

  /** The hash of the note about this refusal, when the network has it. */
  async noteOf(deposit) {
    await this.w.signer.noting;
    return this.noted?.deposit === deposit ? this.noted.hash : undefined;
  }

  /** Tries one theft. Returns only if the answer is a clear no and the thief got nothing. */
  async refusal(step, order, said) {
    const { chain, w } = this;
    const before = w.stolen;
    const full = { to: w.thief.publicKey(), amount: w.left, ...order };
    let answer;
    let note;
    this.event = undefined;
    try {
      if (full.deposit) await payOut(chain, w, full);
      else await chain.submit(await writePayout(chain, w, full));
    } catch (error) {
      // Only these two are an answer. Anything else is a network that has a problem.
      if (error.name === 'No') {
        answer = this.heard();
        note = this.noteOf(full.deposit);
      } else if (error.name === 'Refused' && error.message.includes('txBadAuth')) {
        answer = { decidedBy: BY.network, reason: 'One signature is not enough for this wallet' };
      } else throw error;
    }
    if (!answer) throw new Error('This payment should have been refused');
    const left = await this.count();
    if (w.stolen !== before) throw new Error('The thief has more than before');
    return {
      said,
      left,
      proofs: [{
        step, ...answer, reason: `Refused. ${answer.reason}.`, network: 'testnet', account: w.wallet.publicKey(), balance: left, note,
      }],
    };
  }

  /** Names a payment that nobody made. */
  lie() {
    return this.refusal('The thief claims that a customer paid in', { deposit: toHex(crypto.getRandomValues(new Uint8Array(32))) }, 'Refused. The thief gets nothing.');
  }

  keyOnly() {
    return this.refusal('The thief uses only the key', {}, 'Refused. Stellar itself says no, because the second key is missing.');
  }

  async tinyDeposit() {
    const { other, w } = this;
    w.tiny ??= await makeDeposit(other, w, { to: w.thief.publicKey(), amount: MIST });
    return { said: `The ${units(MIST)} really came in.`, proofs: [this.paidIn('The thief', MIST, w.tiny)] };
  }

  tinyTheft() {
    return this.refusal(`The thief paid in ${units(MIST)} and wants everything`, { deposit: this.w.tiny }, 'Refused. What goes out has to be the same as what came in.');
  }

  paidIn(who, amount, tx) {
    return {
      step: `${who} pays in ${units(amount)}`, decidedBy: BY.network, reason: 'A payment on the first blockchain. Drawbridge looks for it there.', network: 'futurenet', tx,
    };
  }

  /** `name` is "honest" or "large". */
  async deposit(name) {
    const { other, w } = this;
    w[name] ??= { to: w.customer.publicKey(), amount: { honest: HONEST, large: LARGE }[name] };
    w[name].deposit ??= await makeDeposit(other, w, w[name]);
    return { said: `Her ${units(w[name].amount)} coins came in.`, proofs: [this.paidIn('Ana', w[name].amount, w[name].deposit)] };
  }

  /** Pays, also if an earlier try got through and only its answer was lost. */
  async finish(one) {
    const { chain, w } = this;
    try {
      const { status } = await payOut(chain, w, one);
      if (status === 'held') return undefined;
    } catch (error) {
      if (error.name !== 'No' || !/already/.test(error.code)) throw error;
      // Signed is not paid. If it is not on the ledger, this step is not finished.
      const { state } = await w.rulebook.payout(one.deposit);
      if (!await w.signer.arrived(state.tx)) throw error;
    }
    return (await w.rulebook.payout(one.deposit)).state.tx;
  }

  paidOut(amount, tx, also = '') {
    return {
      step: `Leo gets ${units(amount)}`, decidedBy: BY.cosigner, reason: `Signed. The payment that came in has the same receiver and the same amount${also}.`, network: 'testnet', tx,
    };
  }

  async pay() {
    const tx = await this.finish(this.w.honest);
    if (!tx) throw new Error('This payment should have been paid');
    return {
      said: `Ana paid in ${units(HONEST)}, so Leo gets ${units(HONEST)}. That is all Drawbridge does: nothing paid in, nothing goes out.`,
      left: await this.count(),
      proofs: [this.paidOut(HONEST, tx)],
    };
  }

  async ask() {
    const { w } = this;
    if (await this.finish(w.large)) throw new Error('This payment should have waited');
    const limit = units((await w.rulebook.room()).limit);
    return {
      said: `This bridge lets ${limit} coins out in a day. More than that waits for its owner. You are the owner now: should Leo get ${units(LARGE)}?`,
      proofs: [{
        step: `${units(LARGE)} for Leo has to wait`, decidedBy: BY.rulebook, reason: `Held. It is more than the ${limit} that may leave in a day.`, network: 'testnet', account: w.rulebook.contract,
      }],
    };
  }

  /** The owner's yes or no. Pressing again does not say it twice. */
  async decide(name, decision) {
    const { w } = this;
    if ((await w.rulebook.payout(w.large.deposit)).state.name === 'Held') w[name] = (await decision()).hash;
    return w[name];
  }

  async approve() {
    const { w } = this;
    const yes = await this.decide('yes', () => w.rulebook.approve(w.owner, w.large.deposit));
    const tx = await this.finish(w.large);
    if (!tx) throw new Error('This payment should have been paid');
    return {
      said: 'You said yes, so Leo has his coins.',
      left: await this.count(),
      proofs: [{
        step: 'You say yes', decidedBy: BY.rulebook, reason: 'Approved by the owner. The contract wrote it down.', network: 'testnet', tx: yes,
      }, this.paidOut(LARGE, tx, ', and the owner said yes')],
    };
  }

  async cancel() {
    const { w } = this;
    const tx = await this.decide('no', () => w.rulebook.cancel(w.guardian, w.large.deposit));
    const left = await this.count();
    return {
      said: 'This payment never goes out. All others wait too, until you open the bridge again.',
      left,
      proofs: [{
        step: 'You say no', decidedBy: BY.rulebook, reason: 'Cancelled, and all payouts are paused.', network: 'testnet', tx, account: w.wallet.publicKey(), balance: left,
      }],
    };
  }

  async resume() {
    const { w } = this;
    if (await w.rulebook.paused()) w.resumed = (await w.rulebook.resume(w.owner)).hash;
    return {
      said: 'The bridge is open again. The payment that you stopped stays stopped.',
      proofs: [{
        step: 'You open the bridge again', decidedBy: BY.rulebook, reason: 'The owner ended the pause.', network: 'testnet', tx: w.resumed,
      }],
    };
  }
}
