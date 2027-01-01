// Talks to one payouts contract, the public record of what may be paid.
import { nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { arg } from '../tools/chain.mjs';
import { instances } from '../tools/contracts.mjs';
import { fromHex, toHex } from './bytes.mjs';

/**
 * Hash of artifacts/payouts.wasm. Anybody can write a contract that says "all
 * good", so only this code is believed. It cannot be replaced after creation.
 */
export const CODE = 'a7898d74b6536ec39d622b652851b2ad5f450678cdb4c410e37b5216752a15a0';

const bytes = (value) => arg.bytes(fromHex(value));

/** What the contract's enum looks like in JavaScript. */
const state = ([name, more]) => (more
  ? { name, tx: toHex(more.tx), until: Number(more.until) }
  : { name });
const payout = (deposit, one) => ({
  deposit, to: one.to, amount: one.amount, askedAt: Number(one.asked_at), state: state(one.state),
});

const struct = (fields) => xdr.ScVal.scvMap(Object.keys(fields).sort().map((key) => new xdr.ScMapEntry({
  key: nativeToScVal(key, { type: 'symbol' }), val: fields[key],
})));

export class Rulebook {
  constructor(chain, contract) {
    Object.assign(this, { chain, contract });
  }

  static async deploy(chain, payer, {
    wallet, token, owner, guardians, cosigner, window, wait, limit,
  }) {
    const config = struct({
      wallet: arg.address(wallet),
      token: arg.address(token),
      owner: arg.address(owner),
      guardians: xdr.ScVal.scvVec(guardians.map(arg.address)),
      cosigner: arg.address(cosigner),
      window: arg.u64(window),
      wait: arg.u64(wait),
    });
    return new Rulebook(chain, await chain.deploy(payer, fromHex(CODE), [config, arg.i128(limit)]));
  }

  /** Whether this contract runs our code. */
  async genuine() {
    return (await instances(this.chain, [this.contract])).get(this.contract)?.hash === CODE;
  }

  /** `written` is the transaction that asked and wrote it down. */
  async admit(key, { deposit, to, amount, hash, until }) {
    const { value, hash: written } = await this.chain.call(key, this.contract, 'admit',
      bytes(deposit), arg.address(to), arg.i128(amount), bytes(hash), arg.u64(until));
    return { ...state(value), written };
  }

  record(key, { deposit, hash, until }) {
    return this.chain.call(key, this.contract, 'record', bytes(deposit), bytes(hash), arg.u64(until));
  }

  approve(owner, deposit) { return this.chain.call(owner, this.contract, 'approve', bytes(deposit)); }

  release(payer, deposit) { return this.chain.call(payer, this.contract, 'release', bytes(deposit)); }

  cancel(key, deposit) {
    return this.chain.call(key, this.contract, 'cancel', arg.address(key.publicKey()), bytes(deposit));
  }

  pause(key) { return this.chain.call(key, this.contract, 'pause', arg.address(key.publicKey())); }

  resume(owner) { return this.chain.call(owner, this.contract, 'resume'); }

  setLimit(owner, limit) { return this.chain.call(owner, this.contract, 'set_limit', arg.i128(limit)); }

  apply(payer) { return this.chain.call(payer, this.contract, 'apply'); }

  stop(key) { return this.chain.call(key, this.contract, 'stop', arg.address(key.publicKey())); }

  config() { return this.chain.read(this.contract, 'config'); }

  room() { return this.chain.read(this.contract, 'room'); }

  paused() { return this.chain.read(this.contract, 'paused'); }

  async payout(deposit) {
    const one = await this.chain.read(this.contract, 'payout', bytes(deposit));
    return one ? payout(deposit, one) : undefined;
  }

  async latest(skip = 0) {
    const list = await this.chain.read(this.contract, 'latest', arg.u32(skip));
    return list.map(([deposit, one]) => payout(toHex(deposit), one));
  }

  /** Every payout that was ever asked for, the newest first. */
  async all() {
    const list = [];
    for (;;) {
      const page = await this.latest(list.length);
      list.push(...page);
      if (page.length < 20) return list;
    }
  }
}
