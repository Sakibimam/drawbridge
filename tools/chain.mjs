// Everything that talks to a Stellar network. Runs in Node and in the browser.
import {
  Account, Address, Contract, Horizon, Keypair, Networks, Operation, TransactionBuilder,
  nativeToScVal, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';

export const UNIT = 10_000_000n;
export const NETWORKS = {
  testnet: {
    name: 'testnet',
    passphrase: Networks.TESTNET,
    rpc: ['https://soroban-testnet.stellar.org'],
    horizon: 'https://horizon-testnet.stellar.org',
    friendbot: 'https://friendbot.stellar.org',
    test: true,
  },
  /** A second test network. It plays the other chain of a bridge. */
  futurenet: {
    name: 'futurenet',
    passphrase: Networks.FUTURENET,
    rpc: ['https://rpc-futurenet.stellar.org'],
    horizon: 'https://horizon-futurenet.stellar.org',
    friendbot: 'https://friendbot-futurenet.stellar.org',
    test: true,
  },
  mainnet: {
    name: 'mainnet',
    passphrase: Networks.PUBLIC,
    // Free public servers. If one is busy, the next one is asked.
    rpc: ['https://rpc.lightsail.network', 'https://mainnet.sorobanrpc.com', 'https://soroban-rpc.mainnet.stellar.gateway.fm'],
    horizon: 'https://horizon.stellar.org',
  },
};

export const arg = {
  address: (v) => new Address(v).toScVal(),
  i128: (v) => nativeToScVal(BigInt(v), { type: 'i128' }),
  u64: (v) => nativeToScVal(BigInt(v), { type: 'u64' }),
  u32: (v) => nativeToScVal(Number(v), { type: 'u32' }),
  string: (v) => nativeToScVal(v, { type: 'string' }),
  bytes: (v) => xdr.ScVal.scvBytes(v),
  none: () => xdr.ScVal.scvVoid(),
};

/** Public servers refuse callers that ask for much at once. */
const AT_ONCE = 8;

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** A refused call. `code` is the contract's error number, if it gave one. */
export class Refused extends Error {
  constructor(message) {
    super(message);
    this.name = 'Refused';
    this.code = Number(/Error\(Contract, #(\d+)\)/.exec(message)?.[1]) || undefined;
  }
}

export class Chain {
  constructor(network = 'testnet') {
    this.network = NETWORKS[network];
    this.servers = this.network.rpc.map((url) => new rpc.Server(url));
    this.running = 0;
    this.waiting = [];
    /** Whether friendbot gave test money since somebody set this to false. */
    this.friendly = false;
    /** Nobody. It asks questions, so nobody can have given it a role. */
    this.reader = Keypair.random().publicKey();
    this.horizon = new Horizon.Server(this.network.horizon);
  }

  get rpc() {
    return this.servers[0];
  }

  /** Public servers have bad moments. Tries again unless the answer is a refusal. */
  async patiently(ask, times = 6) {
    if (this.running >= AT_ONCE) await new Promise((next) => { this.waiting.push(next); });
    else this.running += 1;
    try {
      for (let attempt = 1; ; attempt++) {
        const server = this.rpc;
        try {
          return await ask();
        } catch (error) {
          const status = error.response?.status;
          if (error.name === 'Refused' || status === 404 || status === 400 || attempt === times) throw error;
          // Only the first of several failed questions moves on to the next server.
          if (server === this.rpc) this.servers.push(this.servers.shift());
          await pause(500 * 2 ** (attempt - 1));
        }
      }
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }

  link(hash) {
    const net = this.network.name === 'mainnet' ? 'public' : this.network.name;
    return `https://stellar.expert/explorer/${net}/tx/${hash}`;
  }

  /** A new account with test money in it. */
  async newAccount(keypair = Keypair.random()) {
    if (!this.network.test) throw new Error('Test money only exists on test networks');
    for (let attempt = 1; ; attempt++) {
      try {
        const url = `${this.network.friendbot}/?addr=${keypair.publicKey()}`;
        const answer = await fetch(url);
        if (answer.ok) { this.friendly = true; break; }
        if (attempt === 5) throw new Error(`Friendbot answered ${answer.status}`);
      } catch (error) {
        if (attempt === 5) throw error;
      }
      await pause(1500 * attempt);
    }
    for (let i = 0; i < 10; i++) {
      try {
        await this.rpc.getAccount(keypair.publicKey());
        return keypair;
      } catch {
        await pause(1000);
      }
    }
    throw new Error('The new account did not show up');
  }

  /** Signs with one key or several, sends and waits. Test networks only, whatever the caller asks for. */
  async send(keys, operations, { source: account = [keys].flat()[0].publicKey(), memo } = {}) {
    if (!this.network.test) throw new Error('Drawbridge only sends to test networks');
    const list = [operations].flat();
    const source = await this.patiently(() => this.rpc.getAccount(account));
    const builder = new TransactionBuilder(source, {
      fee: String(100_000 * list.length),
      networkPassphrase: this.network.passphrase,
      memo,
    });
    list.forEach((operation) => builder.addOperation(operation));
    let tx = builder.setTimebounds(0, await this.now() + 90).build();
    if (tx.operations[0].type === 'invokeHostFunction') {
      tx = rpc.assembleTransaction(tx, await this.dryRun(tx)).build();
    }
    tx.sign(...[keys].flat());
    const done = await this.finish(tx);
    return {
      hash: done.txHash,
      value: done.returnValue ? scValToNative(done.returnValue) : undefined,
    };
  }

  /** Sends a signed transaction and returns its hash. Test networks only. */
  async submit(tx) {
    return (await this.finish(tx)).txHash;
  }

  async finish(tx) {
    if (!this.network.test) throw new Error('Drawbridge only sends to test networks');
    // Sending the same signed transaction twice is safe: it can only count once.
    let sendings = 0;
    const send = () => this.patiently(() => { sendings += 1; return this.rpc.sendTransaction(tx); });
    let sent = await send();
    for (let i = 0; sent.status === 'TRY_AGAIN_LATER' && i < 5; i++) {
      await pause(2000);
      sent = await send();
    }
    // If an answer got lost, the first sending may have worked. Then the network
    // refuses the second one, and that says nothing.
    if (sent.status === 'ERROR' && (sendings === 1 || !await this.arrived(sent.hash))) {
      throw new Refused(`Refused by the network: ${sent.errorResult?.result?.type ?? 'unknown reason'}`);
    }
    // Transactions expire after 90 seconds, so by then the answer is final.
    let done;
    for (let i = 0; i < 100; i++) {
      done = await this.patiently(() => this.rpc.getTransaction(sent.hash));
      if (done.status !== 'NOT_FOUND') break;
      await pause(1000);
    }
    if (done.status === 'FAILED') throw new Refused(`Failed: ${this.link(sent.hash)}`);
    if (done.status !== 'SUCCESS') throw new Error(`The network did not say what happened to ${this.link(sent.hash)}`);
    return { ...done, txHash: sent.hash };
  }

  /** Whether a transaction got through. New ones take some seconds to show up. */
  async arrived(hash) {
    for (let i = 0; i < 8; i++) {
      const { status } = await this.patiently(() => this.rpc.getTransaction(hash));
      if (status !== 'NOT_FOUND') return true;
      await pause(1000);
    }
    return false;
  }

  /** Waits until Horizon, which runs apart from the RPC server, knows this ledger. */
  async caughtUp(ledger) {
    for (let i = 0; i < 40; i++) {
      const { records: [last] } = await this.patiently(() => this.horizon.ledgers().order('desc').limit(1).call());
      if (last.sequence >= ledger) return;
      await pause(1000);
    }
    throw new Error('Horizon is far behind the network');
  }

  latest() {
    return this.patiently(() => this.rpc.getLatestLedger());
  }

  /** The network's time. The clock of a visitor can be wrong by minutes. */
  async now() {
    this.behind ??= Number((await this.latest()).closeTime) - Date.now() / 1000;
    return Math.floor(Date.now() / 1000 + (this.behind || 0));
  }

  call(keypair, contract, name, ...args) {
    return this.send(keypair, new Contract(contract).call(name, ...args));
  }

  /** Reads without signing or paying. Any funded account can be the source. */
  async read(contract, name, ...args) {
    return scValToNative((await this.simulate(contract, name, ...args)).result.retval);
  }

  /** Runs a call without sending it. The answer names everybody who has to sign. */
  async simulate(contract, name, ...args) {
    const source = new Account(this.reader, '0');
    const tx = new TransactionBuilder(source, {
      fee: '100',
      networkPassphrase: this.network.passphrase,
    })
      .addOperation(new Contract(contract).call(name, ...args))
      .setTimeout(30)
      .build();
    return this.dryRun(tx);
  }

  /** Only the network's own answer is a refusal. A server with a problem is asked again. */
  dryRun(tx) {
    return this.patiently(async () => {
      const simulated = await this.rpc.simulateTransaction(tx);
      if (!simulated.error) return simulated;
      throw /HostError/.test(simulated.error) ? new Refused(simulated.error) : new Error(simulated.error);
    });
  }

  async deploy(keypair, wasmHash, args = []) {
    const { value } = await this.send(keypair, Operation.createCustomContract({
      address: new Address(keypair.publicKey()),
      wasmHash,
      constructorArgs: args,
    }));
    return value;
  }
}

/** 12345678 becomes "1.2345678". Long tails of small numbers are cut, not rounded up. */
export function units(amount, decimals = 7) {
  const value = BigInt(amount);
  const one = 10n ** BigInt(decimals);
  const whole = (value / one).toLocaleString('en-US');
  if (value / one >= 1000n) return whole;
  const part = String(value % one).padStart(decimals, '0').slice(0, 7).replace(/0+$/, '');
  return part && decimals ? `${whole}.${part}` : whole;
}
