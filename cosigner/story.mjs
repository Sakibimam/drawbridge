// What the page does on the test networks, without the page. Somebody asks for a
// payout, and this tells each check while it happens, and what came out of it.
// It never knows the result before. `npm run record:story` writes one run down.
import { TransactionBuilder } from '@stellar/stellar-sdk';
import { UNIT, units } from '../tools/chain.mjs';
import { toHex } from './bytes.mjs';
import {
  FILLED, LIMIT, createBridge, createXlmBridge, farSide, makeDeposit, makeRules, mustExist, turnOn, writePayout,
} from './demo.mjs';
import { page, short } from './links.mjs';
import { stroops } from './policy.mjs';

/** The amounts of the demo. Everything else is read or worked out. */
export const HAUL = FILLED / 2n;
export const HONEST = LIMIT / 4n;
export const LARGE = 5n * LIMIT;
export const MIST = UNIT / 1_000n;
/** What friendbot gives to Ana, without what an account has to keep. */
export const PURSE = 9_900n * UNIT;

/** How long the first blockchain may be silent before the page plays the recorded run. */
export const PATIENCE = 15_000;
/** A note about a refusal is worth a wait, but not any wait. */
const NOTE = 15_000;

/** The first blockchain gives no test money, so no payment can come in. */
export class Silent extends Error {
  constructor() {
    super('Friendbot of Futurenet did not answer');
    this.name = 'Silent';
  }
}

/** Who can say yes or no. */
export const BY = {
  network: 'Stellar network', rulebook: 'rulebook contract', cosigner: 'Drawbridge co-signer', base: 'Base network',
};

/** "1,250.5" becomes stroops. Undefined if it is no amount that can be paid. */
export function readAmount(text) {
  const plain = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(text.trim()) ? text.replaceAll(',', '') : text;
  if (!/^\d{1,10}(\.\d{1,7})?$/.test(plain.trim())) return undefined;
  return stroops(plain.trim()) || undefined;
}

/** Large numbers with two decimals, so that fees do not look like an error. */
export function readable(amount) {
  const cents = (amount % UNIT) / (UNIT / 100n);
  return amount >= 1000n * UNIT && cents ? `${units(amount)}.${String(cents).padStart(2, '0')}` : units(amount);
}

const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });
/** The co-signer talks to programs of a bridge. A visitor only wants to know that the deposit is used. */
const sentence = (text, code) => (/^already/.test(code) ? 'This deposit was used already' : text.replace(/\.$/, ''));
const random = () => toHex(crypto.getRandomValues(new Uint8Array(32)));
const host = (url) => (url ? new URL(url).host : 'The server');

/** The names of the checks in cosigner.mjs, and the rows that show them. */
const ROW = {
  'payout-read': 'sent', 'deposit-found': 'deposit', receiver: 'receiver', amount: 'amount', rulebook: 'rulebook', 'signed-or-refused': 'decision',
};

/** One step of `trace` as a row: { row, state, detail, links }. */
export function rowOf({ check, state, detail }, story) {
  const row = ROW[check];
  const { order = {}, code, network, found } = story;
  const say = (text = '', links = [], shown = state) => ({ row, state: shown, detail: text, links });
  const tx = (text, hash, where = 'testnet') => (hash ? [[text, page(where, 'tx', hash)]] : []);
  if (state === 'running') return say();
  if (state === 'skipped') return say(detail.status === 'held' ? 'Not yet' : '');
  // Without a code it is no answer about the payout. A server had a problem.
  if (state === 'failed' && !detail.code && !detail.state) return say(detail.reason, [], 'error');
  if (check === 'deposit-found') {
    if (state === 'failed') return say(`${host(detail.server)}: ${sentence(detail.reason)}`);
    const deep = detail.confirmations ? `, ${detail.confirmations.toLocaleString('en-US')} confirmations` : '';
    return say(`${host(detail.server)}: ${story.cameIn(detail.amount)} for ${short(detail.to)}${deep}`, tx('deposit', detail.deposit, network));
  }
  if (check === 'receiver') return say(state === 'passed' ? short(detail.to) : `Paid in for ${short(found.to)}, asked for ${short(order.to)}`);
  if (check === 'amount') return say(state === 'passed' ? `${units(detail.amount)} in, ${units(order.amount)} out` : `${units(found.amount)} in, ${units(order.amount)} asked for`);
  if (check === 'rulebook') {
    if (detail.state === 'Held') return say(story.paused ? 'Held: all payouts are paused' : `Held: ${sentence(detail.reason)}`, tx('transaction', detail.hash), 'held');
    return say(state === 'passed' ? detail.state : sentence(detail.reason, detail.code), tx('transaction', detail.hash));
  }
  if (check === 'signed-or-refused') {
    return state === 'passed' ? say('Signed with the second key') : say(detail.code, tx('note on Stellar', detail.note));
  }
  return say(state === 'passed' ? `${units(detail.amount)} ${code} to ${short(detail.to)}` : sentence(detail.reason));
}

const PEOPLE = { thief: 'The thief', ana: 'Ana', owner: 'The owner' };

export class Story {
  code = 'COIN';

  network = 'futurenet';

  /** `watch` hears { row }, { balances }, { moved } and { raw } while they happen. */
  constructor(chain, other, watch = () => {}) {
    Object.assign(this, { chain, other, watch, spent: 0n, tiny: {} });
  }

  row(row, state, detail = '', links = []) {
    this.watch({ row: { row, state, detail, links } });
  }

  cameIn(amount) { return units(amount); }

  /** What the co-signer checks, while it checks it. */
  trace = (step) => {
    const { check, state, detail } = step;
    // A note can be late. It belongs to its own payout and to no other.
    if (detail.note && (detail.deposit !== this.order?.deposit || this.order.paid)) return;
    if (check === 'deposit-found' && state === 'passed') this.found = detail;
    this.watch({ row: rowOf(step, this) });
  };

  /** What the co-signer said, for the list of proofs. */
  hear = (event) => { this[event.status === 'noted' ? 'noted' : 'event'] = event; };

  /** A bridge with one key and a full wallet, and a customer on the other blockchain. */
  async open() {
    const { chain, other } = this;
    other.friendly = false;
    const since = Date.now();
    this.row('accounts', 'running');
    this.row('far', 'running');
    const names = { accounts: ['bridge wallet', 'thief', 'Leo'], far: ['vault', 'Ana'], trustlines: ['bridge wallet', 'Leo', 'thief'], issued: ['transaction'] };
    const next = { accounts: 'trustlines', trustlines: 'issued' };
    const done = (name, { accounts = [], hashes = [] }) => {
      const network = name === 'far' ? 'futurenet' : 'testnet';
      const links = [...accounts.map((one) => ['account', one.publicKey()]), ...hashes.map((one) => ['tx', one])];
      this.row(name, 'passed', name === 'issued' ? `${units(FILLED)} COIN` : '', links.map(([kind, id], i) => [names[name][i], page(network, kind, id)]));
      if (next[name]) this.row(next[name], 'running');
    };
    const near = createBridge(chain, other, () => {}, done).then(async (w) => {
      this.w = w;
      // Early, so that nobody waits for it later.
      makeRules(chain, w).catch(() => {});
      await this.look();
    });
    const far = (async () => {
      while (!other.friendly) {
        if (Date.now() - since >= PATIENCE) throw new Silent();
        await pause(200);
      }
    })();
    await Promise.all([near, far]);
    await farSide(other, this.w);
    return { said: 'Your test bridge is ready: a wallet with 1,000,000 pretend coins, and one key.', proofs: [] };
  }

  /** Reads how much one account has, in stroops. */
  held(account) { return stroops(account.balances.find((one) => one.asset_code === 'COIN')?.balance ?? '0'); }

  receiver() { return this.w.customer.publicKey(); }

  /** Reads from the network who has how much, and how many keys the wallet needs. */
  async look() {
    const { chain, w } = this;
    const { sequence } = await chain.latest();
    // Horizon runs behind the server that took the transaction.
    await chain.caughtUp(sequence);
    const names = { wallet: w.wallet.publicKey(), thief: w.thief.publicKey(), leo: this.receiver() };
    const [wallet, thief, leo] = await Promise.all(Object.values(names).map((id) => chain.patiently(() => chain.horizon.loadAccount(id))));
    this.seen = {
      wallet: this.held(wallet), thief: this.held(thief) - (w.thiefHad ?? 0n), leo: this.held(leo), keys: wallet.thresholds.med_threshold || 1,
    };
    const { keys } = this.seen;
    const show = (name) => ({ amount: `${readable(this.seen[name])} ${this.code}`, page: page('testnet', 'account', names[name]) });
    this.watch({ balances: { wallet: show('wallet'), thief: show('thief'), leo: show('leo'), keys: `${keys} of ${wallet.signers.filter((one) => one.weight).length}`, guarded: keys > 1, ledger: sequence.toLocaleString('en-US') } });
    return this.seen;
  }

  /** The last row. Whatever happened, this is what the network says now. */
  async after(before) {
    this.row('balance', 'running');
    const now = await this.look();
    const link = [['wallet', page('testnet', 'account', this.w.wallet.publicKey())]];
    this.row('balance', 'passed', `${readable(now.wallet)} ${this.code}${now.wallet === before.wallet ? ', unchanged' : ''}`, link);
    return now;
  }

  async protect() {
    const { chain, other, w } = this;
    if (!w.signer) {
      this.row('contract', 'running');
      await turnOn(chain, other, w, (one) => this.protecting(one), this.hear, this.trace);
    }
    return this.proved();
  }

  protecting({ contract, hash }) {
    if (contract) {
      this.row('contract', 'passed', short(contract), [['contract', page('testnet', 'contract', contract)]]);
      this.row('keys', 'running');
    }
    if (hash) {
      this.w.protection = hash;
      this.row('keys', 'passed', '3 keys, 2 are needed', [['transaction', page('testnet', 'tx', hash)]]);
    }
  }

  async proved() {
    const { w } = this;
    const wallet = w.wallet.publicKey();
    this.row('proved', 'running');
    const { keys } = await this.look();
    if (keys !== 2) throw new Error('The wallet does not need two keys');
    this.row('proved', 'passed', 'Needs 2 keys for every payment', [['wallet', page('testnet', 'account', wallet)]]);
    return {
      said: 'One key is not enough now. The second key belongs to Drawbridge, and it signs only if the money really came in.',
      rulebook: w.rulebook.contract,
      proofs: [{
        step: 'The wallet gets its second key', decidedBy: BY.network, reason: 'From now on this wallet needs two of its three keys.', network: 'testnet', tx: w.protection, account: wallet,
      }],
    };
  }

  /** A real payment on the first blockchain. Ana gets a new account when hers is empty. */
  async payIn(to, amount) {
    const { other, w } = this;
    if (this.spent + amount > PURSE) {
      this.payer = await other.newAccount();
      this.spent = 0n;
    }
    const hash = await makeDeposit(other, w, { to, amount }, this.payer);
    this.spent += amount;
    return hash;
  }

  /** The deposit that this payout names, as { hash, proof }. Real ones are made first. */
  async depositFor({ as, deposit, to, amount }) {
    if (deposit === 'none') return {};
    if (deposit === 'made-up') return { hash: random() };
    const make = async (who, receiver, sum) => {
      this.row('build', 'running', `${who} pays in ${units(sum)} on Stellar Futurenet first`);
      const hash = await this.payIn(receiver, sum);
      this.watch({ moved: { to: 'bridge', amount: units(sum) } });
      const proof = {
        step: `${who} pays in ${units(sum)}`, decidedBy: BY.network, reason: 'A payment on the first blockchain. Drawbridge looks for it there.', network: 'futurenet', tx: hash,
      };
      return { hash, proof };
    };
    if (deposit === 'tiny') {
      if (this.tiny[to]) return { hash: this.tiny[to] };
      const made = await make(PEOPLE[as], to, MIST);
      this.tiny[to] = made.hash;
      return made;
    }
    if (as !== 'ana' && this.anas) return { hash: this.anas };
    const made = await (as === 'ana' ? make('Ana', to, amount) : make('Ana', this.receiver(), HONEST));
    this.anas = made.hash;
    return made;
  }

  /** Who gets the money, in a sentence. */
  name(to) { return to === 'thief' ? 'the thief' : 'Leo'; }

  address(name) { return name === 'thief' ? this.w.thief.publicKey() : this.receiver(); }

  /**
   * Somebody asks for a payout: { as, to, amount, deposit }. Returns what the
   * networks made of it, whatever that is. Throws only if nobody gave an answer.
   */
  async submit(wish, { approved } = {}) {
    const { chain, w } = this;
    const key = JSON.stringify([wish.as, wish.to, String(wish.amount), wish.deposit]);
    // The same press again, after an answer that got lost. It must not count twice.
    const again = this.unanswered?.key === key ? this.unanswered : undefined;
    this.unanswered = { key, hash: again?.hash, sent: again?.sent };
    Object.assign(this, { event: undefined, noted: undefined, found: undefined, order: undefined });
    const before = this.seen;
    const to = this.address(wish.to);
    const who = this.name(wish.to);
    const proofs = [];

    this.row('build', 'running');
    let deposit = approved ?? again?.hash;
    if (!deposit) {
      const made = await this.depositFor({ ...wish, to });
      deposit = made.hash;
      if (made.proof) proofs.push(made.proof);
    }
    this.unanswered.hash = deposit;
    const order = { ...wish, to, deposit };
    this.order = order;
    const raw = {};
    const tell = (more) => this.watch({ raw: Object.assign(raw, more) });

    const direct = !w.signer || !deposit;
    let result;
    if (direct && again?.sent && await chain.arrived(again.sent)) {
      this.row('build', 'passed', 'Built the first time');
      this.row('key', 'passed', 'Signed the first time');
      this.row('stellar', 'passed', 'Arrived the first time', [['transaction', page('testnet', 'tx', again.sent)]]);
      result = { paid: again.sent };
    } else {
      const tx = await writePayout(chain, w, order);
      tell({ transaction: tx.toXDR() });
      const real = deposit && !['made-up'].includes(wish.deposit);
      this.row('build', 'passed', `${units(wish.amount)} ${this.code} to ${who}, ${short(to)}`, real ? [['deposit', page(this.network, 'tx', deposit)]] : []);
      this.row('key', 'passed', `1 of ${before.keys} ${before.keys > 1 ? 'keys' : 'key'}: ${short(w.wallet.publicKey())}`);
      if (direct) {
        this.row('sent', 'skipped', w.signer ? 'Drawbridge was not asked' : 'This bridge has no Drawbridge yet');
        for (const row of ['deposit', 'receiver', 'amount', 'rulebook', 'decision']) this.row(row, 'skipped', w.signer ? '' : 'Nobody checks');
        this.unanswered.sent = toHex(tx.hash());
        result = await this.pay(tx, tell);
      } else result = await this.cosign(tx, tell, Boolean(again || approved));
    }

    order.paid = Boolean(result.paid);
    if (result.paid) this.watch({ moved: { to: wish.to, amount: units(wish.amount) } });
    const [now, note] = await Promise.all([this.after(before), result.refused && !direct ? this.noteOf(deposit) : undefined]);
    if (result.refused && now.wallet !== before.wallet) throw new Error('The wallet has another amount than before');
    this.unanswered = undefined;
    if (result.held) this.waiting = { wish, deposit };
    else if (approved) this.waiting = undefined;
    proofs.push(this.proofOf(wish, who, result, { direct, now, note, deposit, approved }));
    return { ...result, said: this.say(wish, who, result, direct), proofs };
  }

  /** Sends it to Stellar, which only asks for enough keys. */
  async pay(tx, tell) {
    const hash = toHex(tx.hash());
    const link = [['transaction', page('testnet', 'tx', hash)]];
    this.row('stellar', 'running');
    try {
      const { status, ledger } = await this.chain.finish(tx);
      tell({ network: { status, ledger, hash } });
      this.row('stellar', 'passed', `Ledger ${ledger.toLocaleString('en-US')}`, link);
      return { paid: hash };
    } catch (error) {
      tell({ network: error.message });
      if (error.name !== 'Refused') throw error;
      const alone = error.message.includes('txBadAuth');
      const reason = alone ? `One signature, and this wallet needs ${this.seen.keys}` : 'The network did not carry it out';
      // A transaction that failed is on the ledger. One without enough keys never gets there.
      this.row('stellar', 'failed', alone ? `${reason} (txBadAuth)` : reason, error.message.startsWith('Failed') ? link : []);
      return { refused: reason, by: BY.network };
    }
  }

  /** Asks Drawbridge for the second signature, and sends what comes back. */
  async cosign(tx, tell, retry) {
    const { chain, w, order } = this;
    let answer;
    try {
      answer = await w.signer.sign(tx.toXDR());
    } catch (error) {
      tell({ cosigner: { status: error.name === 'No' ? 'refused' : 'no answer', code: error.code, reason: error.message } });
      if (error.name !== 'No') throw error;
      if (retry && /already/.test(error.code)) {
        // The first try got through, and only its answer was lost. Signed is not paid, so look.
        const { state } = await w.rulebook.payout(order.deposit);
        if (!await w.signer.arrived(state.tx)) throw new Error('Signed, and not on the ledger yet');
        order.paid = true;
        this.row('rulebook', 'passed', 'Cleared the first time');
        this.row('decision', 'passed', 'Signed the first time');
        this.row('stellar', 'passed', 'Arrived the first time', [['transaction', page('testnet', 'tx', state.tx)]]);
        return { paid: state.tx };
      }
      return { refused: sentence(error.message, error.code), code: error.code, by: error.code === 'cancelled' ? BY.rulebook : BY.cosigner };
    }
    tell({ cosigner: answer });
    if (answer.status === 'held') return { held: true };
    return this.pay(TransactionBuilder.fromXDR(answer.envelope, chain.network.passphrase), tell);
  }

  /** The hash of the note about this refusal, when the network has it. */
  async noteOf(deposit) {
    await Promise.race([this.w.signer.noting, pause(NOTE)]);
    return this.noted?.deposit === deposit ? this.noted.hash : undefined;
  }

  /** What happened, in one or two plain sentences. */
  say({ as, to, amount, deposit }, who, { paid, held, refused }, direct) {
    const sum = units(amount);
    if (held && this.paused) return 'All payouts are paused, so this one waits too. The owner has to open the bridge again first.';
    if (held) return `This bridge lets ${units(LIMIT)} out in a day. More than that waits for its owner. You are the owner now: should ${who} get ${sum}?`;
    if (refused) {
      if (direct) return `Refused by Stellar. ${refused}.`;
      return `Refused. ${refused}.${to === 'thief' ? ' The thief gets nothing.' : ''}`;
    }
    if (direct) return `${sum} ${as === 'thief' ? 'coins are gone' : 'went out'}. Nobody checked if anyone had paid in.`;
    if (paid && deposit === 'ana') return `Ana paid in ${sum}, so ${who} gets ${sum}. Nothing paid in, nothing goes out.`;
    return `${sum} came in, so ${sum} went out to ${who}.`;
  }

  proofOf({ as, amount, deposit }, who, { paid, held, refused, by }, { direct, now, note, approved }) {
    const sum = units(amount);
    const wallet = { network: 'testnet', account: this.w.wallet.publicKey() };
    if (held) {
      return {
        step: `${sum} for ${who} has to wait`, decidedBy: BY.rulebook, reason: this.paused ? 'Held. All payouts are paused.' : `Held. It is more than the ${units(LIMIT)} that may leave in a day.`, network: 'testnet', account: this.w.rulebook.contract,
      };
    }
    if (refused) {
      const claim = {
        none: 'with one key', 'made-up': 'for a deposit that does not exist', tiny: `for a deposit of ${units(MIST)}`, ana: "for Ana's deposit", ours: 'for our deposit on Base', other: 'for a payment that went to another address',
      }[deposit];
      return {
        step: `${PEOPLE[as]} asks for ${sum} ${claim}`, decidedBy: by, reason: `Refused. ${refused}.`, ...wallet, balance: readable(now.wallet), unit: this.code, note,
      };
    }
    if (direct) {
      return {
        step: `${PEOPLE[as]} takes ${sum} with one key`, decidedBy: BY.network, reason: 'Allowed. This wallet asks for one key, and whoever has it can pay.', network: 'testnet', tx: paid,
      };
    }
    const first = `${who[0].toUpperCase()}${who.slice(1)}`;
    return {
      step: `${first} gets ${sum}`, decidedBy: BY.cosigner, reason: `Signed. The payment that came in has the same receiver and the same amount${approved ? ', and the owner said yes' : ''}.`, network: 'testnet', tx: paid,
    };
  }

  /** The owner's word about the payout that waits. Pressing again does not say it twice. */
  async decide(name, detail, decision) {
    const { w, waiting } = this;
    this.row('owner', 'running');
    if ((await w.rulebook.payout(waiting.deposit)).state.name === 'Held') waiting[name] = (await decision()).hash;
    this.row('owner', 'passed', detail, [['transaction', page('testnet', 'tx', waiting[name])]]);
    return waiting[name];
  }

  async approve() {
    const { w, waiting } = this;
    const tx = await this.decide('yes', 'Approved', () => w.rulebook.approve(w.owner, waiting.deposit));
    const result = await this.submit(waiting.wish, { approved: waiting.deposit });
    return {
      ...result,
      said: result.paid ? `You said yes, so ${this.name(waiting.wish.to)} gets ${units(waiting.wish.amount)}.` : result.said,
      proofs: [{
        step: 'The owner says yes', decidedBy: BY.rulebook, reason: 'Approved by the owner. The contract wrote it down.', network: 'testnet', tx,
      }, ...result.proofs],
    };
  }

  async cancel() {
    const { w, waiting } = this;
    const tx = await this.decide('no', 'Cancelled, and all payouts are paused', () => w.rulebook.cancel(w.guardian, waiting.deposit));
    const now = await this.after(this.seen);
    this.waiting = undefined;
    this.paused = true;
    return {
      said: 'This payment never goes out. All others wait too, until the owner opens the bridge again.',
      proofs: [{
        step: 'The owner says no', decidedBy: BY.rulebook, reason: 'Cancelled, and all payouts are paused.', network: 'testnet', tx, account: w.wallet.publicKey(), balance: readable(now.wallet), unit: this.code,
      }],
    };
  }

  async resume() {
    const { w } = this;
    this.row('owner', 'running');
    if (await w.rulebook.paused()) this.resumed = (await w.rulebook.resume(w.owner)).hash;
    this.row('owner', 'passed', 'Open again', [['transaction', page('testnet', 'tx', this.resumed)]]);
    await this.after(this.seen);
    this.paused = false;
    return {
      said: 'The bridge is open again. The payment that you stopped stays stopped.',
      proofs: [{
        step: 'The owner opens the bridge again', decidedBy: BY.rulebook, reason: 'The owner ended the pause.', network: 'testnet', tx: this.resumed,
      }],
    };
  }
}

/**
 * The same with a deposit from Base Sepolia, which we made before. The visitor gets
 * a second bridge, which pays out XLM and has Drawbridge from the start.
 */
export class BaseStory extends Story {
  code = 'XLM';

  network = 'base-sepolia';

  /** `evm` is deployments/evm.json, and `deposits` reads Base. */
  constructor(chain, evm, deposits, watch) {
    super(chain, undefined, watch);
    Object.assign(this, { evm, deposits });
  }

  receiver() { return this.evm.deposit.to; }

  name(to) { return to === 'thief' ? 'the thief' : 'the receiver'; }

  held(account) { return stroops(account.balances.find((one) => one.asset_type === 'native').balance); }

  cameIn(amount) { return `${Number(amount * BigInt(this.evm.weiPerStroop)) / 1e18} ETH = ${units(amount)} XLM`; }

  async open() {
    const { chain } = this;
    this.row('accounts', 'running');
    this.w = {};
    const report = (one) => {
      if (one.account) {
        this.row('accounts', 'passed', '', [['bridge wallet', page('testnet', 'account', one.account)]]);
        this.row('contract', 'running');
      }
      this.protecting(one);
    };
    const [w, thief] = await Promise.all([
      createXlmBridge(chain, this.deposits, report, this.hear, this.trace), chain.newAccount(), mustExist(chain, this.receiver()),
    ]);
    const { protection } = this.w;
    this.w = Object.assign(w, { thief, protection });
    w.thiefHad = this.held(await chain.patiently(() => chain.horizon.loadAccount(thief.publicKey())));
    return { ...await this.proved(), said: 'A second test bridge is ready. It pays out test XLM and has Drawbridge from the start.' };
  }

  async depositFor({ deposit }) {
    const { evm } = this;
    if (deposit === 'none') return {};
    if (deposit === 'made-up') return { hash: random() };
    const one = deposit === 'ours' ? { ...evm.deposit, to: evm.vault } : evm.other;
    return {
      hash: one.hash.slice(2),
      proof: {
        step: deposit === 'ours' ? 'We paid in 0.001 ETH on Base' : 'A real payment on Base to another address',
        decidedBy: BY.base,
        reason: deposit === 'ours' ? 'A real payment on a test network. Its data names the receiver on Stellar.' : 'It is real, but it did not go to the vault of the bridge.',
        network: 'base-sepolia',
        tx: one.hash,
        account: one.to,
      },
    };
  }

  say(wish, who, result, direct) {
    if (result.paid && wish.deposit === 'ours') return 'Paid. 0.001 ETH came in on Base, so 10 XLM went out on Stellar. Submit it again to ask for the same money twice.';
    return super.say(wish, who, result, direct);
  }
}
