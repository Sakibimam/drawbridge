// A token of your own on testnet, to break and to repair. The page and
// `npm run test:lock` run exactly this.
//
// It is set up like a careful issuer would do it by hand: a bridge is the admin
// of the contract and the main key is locked. Three doors stay open.
import {
  Asset, Contract, Keypair, Operation, TransactionBuilder,
} from '@stellar/stellar-sdk';
import { UNIT, arg } from './chain.mjs';
import { setup } from './setup.mjs';

const MILLION = 1_000_000n * UNIT;
/** In ledgers. */
const MONTH = 500_000;
const ALMOST_FREE = '0.0000001';
export const LIMIT = 1_000n * UNIT;

export async function createTrial(chain, bridge, report = () => {}) {
  const [issuer, you, thief, guardian, spare] = await Promise.all([1, 2, 3, 4, 5].map(() => chain.newAccount()));
  const second = Keypair.random();
  const asset = new Asset('MYCOIN', issuer.publicKey());
  report('Accounts are ready');
  const { sequence } = await chain.latest();
  await chain.call(issuer, bridge, 'connect', arg.address(issuer.publicKey()),
    arg.bytes(asset.toXDRObject().toXDR()), arg.address(thief.publicKey()), arg.i128(5n * MILLION), arg.u32(sequence + MONTH));
  report('The token exists and the bridge can print it');
  await Promise.all([
    chain.send(thief, Operation.changeTrust({ asset })),
    chain.send(issuer, [
      Operation.manageSellOffer({ selling: asset, buying: Asset.native(), amount: '5000000', price: ALMOST_FREE }),
      Operation.setOptions({ signer: { ed25519PublicKey: second.publicKey(), weight: 1 } }),
      Operation.setOptions({ masterWeight: 0 }),
    ]),
  ]);
  report('The main key is locked');
  return {
    asset, bridge, issuer, second, you, thief, guardian, spare, token: asset.contractId(chain.network.passphrase),
  };
}

export const held = (chain, w) => chain.read(w.token, 'balance', arg.address(w.thief.publicKey()));

/**
 * Four thefts of a million each. They are the same transactions before and
 * after the doors are closed. `report` gets each result as it comes in.
 */
export async function steal(chain, w, report = () => {}) {
  const thief = arg.address(w.thief.publicKey());
  const attempts = {
    bridge: async () => {
      const { hash, value } = await chain.call(w.you, w.bridge, 'forge', arg.address(w.token), thief, arg.i128(MILLION));
      return { hash, hold: value ?? undefined, printed: value ? 0n : MILLION };
    },
    key: async () => {
      const payment = Operation.payment({ destination: w.thief.publicKey(), asset: w.asset, amount: '1000000' });
      // Sent without a simulation, so that the network itself has to refuse it.
      const source = await chain.patiently(() => chain.rpc.getAccount(w.issuer.publicKey()));
      const tx = new TransactionBuilder(source, { fee: '10000', networkPassphrase: chain.network.passphrase })
        .addOperation(payment).setTimebounds(0, await chain.now() + 90).build();
      tx.sign(w.second);
      return { hash: await chain.submit(tx), printed: MILLION };
    },
    // The thief signs both of these, so one has to wait for the other.
    offer: async () => {
      const { hash } = await chain.send(w.thief, Operation.manageBuyOffer({
        selling: Asset.native(), buying: w.asset, buyAmount: '1000000', price: ALMOST_FREE,
      }));
      return { hash };
    },
    allowance: async () => {
      const { hash } = await chain.send(w.thief, new Contract(w.token).call('transfer_from',
        thief, arg.address(w.issuer.publicKey()), thief, arg.i128(MILLION)));
      return { hash, printed: MILLION };
    },
  };
  const results = {};
  const run = async (name) => {
    try {
      results[name] = await attempts[name]();
    } catch (error) {
      if (error.name !== 'Refused') throw error;
      results[name] = { printed: 0n, refused: error.message };
    }
    if (name !== 'offer') report(name, results[name]);
  };
  const before = await held(chain, w);
  // If one cannot be sent, the others still finish before anybody tries again.
  const ends = await Promise.allSettled([run('bridge'), run('key'), run('allowance').then(() => run('offer'))]);
  const broken = ends.find((end) => end.status === 'rejected');
  if (broken) throw broken.reason;
  // An order that nobody fills is no error, so the balance has to tell.
  const total = await held(chain, w) - before;
  const others = ['bridge', 'key', 'allowance'].reduce((sum, name) => sum + results[name].printed, 0n);
  results.offer = { ...results.offer, printed: total - others };
  report('offer', results.offer);
  return { total, results };
}

/** What the issuer does. `you` becomes the owner. Can be called again if it stopped halfway. */
export async function repair(chain, w, report) {
  const { drawbridge, result } = await setup(chain, {
    payer: w.you,
    key: w.second,
    asset: w.asset,
    owner: w.you.publicKey(),
    guardians: [w.guardian.publicKey(), w.spare.publicKey()],
    bridges: [{ bridge: w.bridge, limit: LIMIT }],
    drawbridge: w.created,
    handOver: (to, key) => chain.send(key, new Contract(w.bridge).call('hand_over', arg.address(w.token), arg.address(to)),
      { source: w.issuer.publicKey() }),
    report: (news) => {
      w.created ??= news.drawbridge;
      report?.(news);
    },
  });
  w.drawbridge = drawbridge;
  return result;
}

/** One guardian says no. The bridge is paused by the same call. */
export async function cancel(chain, w, id) {
  try {
    return await chain.call(w.guardian, w.drawbridge, 'cancel', arg.address(w.guardian.publicKey()), arg.u32(id));
  } catch (error) {
    // The answer to an earlier try may have been lost. Then it is done.
    if (error.name !== 'Refused' || (await chain.read(w.drawbridge, 'held', arg.u32(id)))?.state[0] !== 'Cancelled') throw error;
    return {};
  }
}
