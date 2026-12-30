// The second signature. It is given only for a payout that is exactly what a
// real deposit asked for, and only after the public rulebook allowed it.
import { compare } from './deposits.mjs';
import { No, readPayout } from './policy.mjs';

export class Cosigner {
  /**
   * `key` is one of the three keys of the wallet, and useless alone. `report`
   * hears about every decision, also about refusals.
   */
  constructor({ chain, key, wallet, bridgeKey = wallet, asset, deposits, rulebook, report = () => {} }) {
    Object.assign(this, { chain, key, wallet, bridgeKey, asset, deposits, rulebook, report });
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
    try {
      payout = readPayout(envelope, { ...this, passphrase: this.chain.network.passphrase, now: await this.chain.now() });
      compare(payout, await this.deposits.find(payout.deposit));
      const answer = await this.ask(payout);
      this.report({ ...answer, payout });
      return answer;
    } catch (error) {
      if (error.name === 'No') this.report({ status: 'refused', code: error.code, reason: error.message, payout });
      throw error;
    }
  }

  async ask(payout) {
    let state = await this.rulebook.admit(this.key, payout);
    if (state.name === 'Held') return { status: 'held', deposit: payout.deposit };
    if (state.name === 'Cancelled') throw new No('cancelled', 'This payout was cancelled');
    // An answer can get lost. The same transaction may be signed twice.
    if (state.name === 'Signed' && state.tx !== payout.hash) await this.replace(state, payout);
    payout.tx.sign(this.key);
    return { status: 'signed', deposit: payout.deposit, envelope: payout.tx.toXDR(), hash: payout.hash };
  }

  /** Signs a second transaction only if the first one can never arrive. */
  async replace(last, payout) {
    const { closeTime, sequence } = await this.chain.latest();
    if (Number(closeTime) <= last.until) throw new No('already-signed', 'This payout is signed. Send that one.');
    await this.chain.caughtUp(sequence);
    if (await this.arrived(last.tx)) throw new No('already-paid', 'This deposit was paid out already');
    await this.rulebook.record(this.key, payout);
  }

  async arrived(hash) {
    try {
      const { successful } = await this.chain.patiently(() => this.chain.horizon.transactions().transaction(hash).call());
      return successful;
    } catch (error) {
      if (error.response?.status === 404) return false;
      throw error;
    }
  }
}
