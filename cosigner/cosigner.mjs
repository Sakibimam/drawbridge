// The second signature. It is given only for a payout that is exactly what a
// real deposit asked for, and only after the public rulebook allowed it.
import { compareAmount, compareReceiver } from './deposits.mjs';
import { No, readPayout } from './policy.mjs';
import { recordRefusal, worthNoting } from './refusals.mjs';

/**
 * How long after its end a lost payout can be signed again, in seconds. Servers
 * forget old transactions, and "we do not know it" must never mean "not paid".
 */
const MEMORY = 86_400;

/** What is checked, in this order. */
export const CHECKS = ['payout-read', 'deposit-found', 'receiver', 'amount', 'rulebook', 'signed-or-refused'];

export class Cosigner {
  /**
   * `key` is one of the three keys of the wallet, and useless alone. `report`
   * hears about every decision, also about refusals. `note` writes a refusal on
   * Stellar and returns the hash. `trace` hears about each check while it runs.
   */
  constructor({ chain, key, wallet, bridgeKey = wallet, asset, deposits, rulebook, report = () => {}, note = recordRefusal, trace = () => {} }) {
    Object.assign(this, { chain, key, wallet, bridgeKey, asset, deposits, rulebook, report, note, trace });
    this.last = Promise.resolve();
  }

  /** Takes payouts one after the other, so that two can never race. */
  sign(envelope) {
    const mine = this.last.then(() => this.decide(envelope));
    this.last = mine.catch(() => {});
    return mine;
  }

  async decide(envelope) {
    let payout;
    const trail = this.trail();
    try {
      trail.run('payout-read');
      payout = readPayout(envelope, { ...this, passphrase: this.chain.network.passphrase, now: await this.chain.now() });
      trail.pass({ to: payout.to, amount: payout.amount, deposit: payout.deposit, hash: payout.hash });
      trail.run('deposit-found', { deposit: payout.deposit });
      const deposit = await this.deposits.find(payout.deposit);
      trail.pass({ deposit: payout.deposit, ...deposit });
      trail.run('receiver');
      compareReceiver(payout, deposit);
      trail.pass({ to: deposit.to });
      trail.run('amount');
      compareAmount(payout, deposit);
      trail.pass({ amount: deposit.amount });
      trail.run('rulebook');
      const answer = await this.ask(payout, trail);
      this.report({ ...answer, payout });
      return answer;
    } catch (error) {
      if (error.name === 'No') {
        trail.fail(error, { status: 'refused', deposit: payout?.deposit });
        this.report({ status: 'refused', code: error.code, reason: error.message, payout });
        this.remember(error.code, payout?.deposit);
      } else trail.fail(error, { status: 'unknown', deposit: payout?.deposit });
      throw error;
    }
  }

  /** Tells `trace` about the checks. Whatever it does, the answer stays the same. */
  trail() {
    let at = -1;
    const tell = (check, state, detail = {}) => {
      try { this.trace({ check, state, detail }); } catch { /* It only watches. */ }
    };
    const skip = (until) => CHECKS.slice(at + 1, until).forEach((check) => tell(check, 'skipped'));
    const last = CHECKS.at(-1);
    return {
      run(check, detail) { at = CHECKS.indexOf(check); tell(check, 'running', detail); },
      pass(detail) { tell(CHECKS[at], 'passed', detail); },
      hold(detail) {
        tell(CHECKS[at], 'failed', detail);
        tell(last, 'skipped', { status: 'held' });
      },
      fail({ code, message, server }, more) {
        const detail = { code, reason: message, ...(server && { server }) };
        if (CHECKS[at] !== last) tell(CHECKS[at], 'failed', detail);
        skip(-1);
        tell(last, more.status === 'refused' ? 'failed' : 'skipped', { ...detail, ...more });
      },
    };
  }

  /**
   * Writes a refusal on Stellar. Nobody waits for it, and if it fails nothing
   * else changes. While one is being written the others are left out, or a thief
   * could hold up honest payouts with a pile of refusals.
   */
  remember(code, deposit) {
    if (this.noting || !worthNoting(code)) return;
    this.noting = Promise.resolve()
      .then(() => this.note(this.chain, this.key, { deposit, code }))
      .then((hash) => {
        this.report({ status: 'noted', code, deposit, hash });
        this.trace({ check: 'signed-or-refused', state: 'failed', detail: { status: 'refused', code, deposit, note: hash } });
      })
      .catch(() => {})
      .finally(() => { this.noting = undefined; });
  }

  async ask(payout, trail) {
    // The rulebook is called from the same account, and two transactions of one
    // account at once would get in each other's way.
    await this.noting;
    let state = await this.rulebook.admit(this.key, payout);
    const seen = { state: state.name, hash: state.written };
    if (state.name === 'Held') {
      trail.hold({ ...seen, reason: 'More than the limit, so it waits for the owner' });
      return { status: 'held', deposit: payout.deposit };
    }
    if (state.name === 'Cancelled') throw new No('cancelled', 'This payout was cancelled');
    // An answer can get lost. The same transaction may be signed twice.
    if (state.name === 'Signed' && state.tx !== payout.hash) await this.replace(state, payout);
    trail.pass(seen);
    trail.run('signed-or-refused');
    payout.tx.sign(this.key);
    trail.pass({ status: 'signed', hash: payout.hash });
    return { status: 'signed', deposit: payout.deposit, envelope: payout.tx.toXDR(), hash: payout.hash };
  }

  /** Signs a second transaction only if the first one can never arrive. */
  async replace(last, payout) {
    const { closeTime, sequence } = await this.chain.latest();
    if (Number(closeTime) <= last.until) throw new No('already-signed', 'This payout is signed. Send that one.');
    if (Number(closeTime) > last.until + MEMORY) throw new No('too-old', 'This payout was signed long ago. A person has to look whether it was paid.');
    await this.chain.caughtUp(sequence);
    if (await this.arrived(last.tx)) throw new No('already-paid', 'This deposit was paid out already');
    await this.rulebook.record(this.key, payout);
  }

  /** Two servers have to agree that a transaction never got in. */
  async arrived(hash) {
    const { status } = await this.chain.patiently(() => this.chain.rpc.getTransaction(hash));
    if (status !== 'NOT_FOUND') return status === 'SUCCESS';
    try {
      const { successful } = await this.chain.patiently(() => this.chain.horizon.transactions().transaction(hash).call());
      return successful;
    } catch (error) {
      if (error.response?.status === 404) return false;
      throw error;
    }
  }
}
