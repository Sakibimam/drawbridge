// A small bridge of your own between two test networks, to rob and to protect.
// The page and `npm run test:cosigner` run exactly this.
//
// People deposit test XLM on Futurenet, and the bridge pays the same amount of
// COIN out of its wallet on testnet.
import {
  Asset, Keypair, Memo, Operation, StrKey, TransactionBuilder,
} from '@stellar/stellar-sdk';
import { UNIT } from '../tools/chain.mjs';
import { toHex } from './bytes.mjs';
import { Cosigner } from './cosigner.mjs';
import { StellarDeposits } from './deposits.mjs';
import { Rulebook } from './rulebook.mjs';
import { protect } from './wallet.mjs';

const HOUR = 3_600;
export const LIMIT = 1_000n * UNIT;
export const FILLED = 1_000_000n * UNIT;

export const money = (amount) => `${amount / UNIT}.${String(amount % UNIT).padStart(7, '0')}`;

/** The bridge as it is today: one wallet, one key. */
export async function createBridge(chain, other, report = () => {}) {
  const [accounts, far] = await Promise.all([
    Promise.all(Array.from({ length: 7 }, () => chain.newAccount())),
    Promise.all([other.newAccount(), other.newAccount()]),
  ]);
  const [issuer, wallet, owner, guardian, cosigner, customer, thief] = accounts;
  const [vault, depositor] = far;
  const asset = new Asset('COIN', issuer.publicKey());
  await Promise.all([wallet, customer, thief].map((one) => chain.send(one, Operation.changeTrust({ asset }))));
  const { hash } = await chain.send(issuer, Operation.payment({ destination: wallet.publicKey(), asset, amount: money(FILLED) }));
  report({ text: 'The bridge has a wallet with 1,000,000 COIN and one key', hash });
  return {
    asset, issuer, wallet, owner, guardian, cosigner, customer, thief, vault, depositor, backup: Keypair.random(),
  };
}

/** The bridge writes a payout and signs it. A thief with its key does the same. */
export async function writePayout(chain, w, { to, amount, deposit, life = 90 }) {
  const source = await chain.patiently(() => chain.rpc.getAccount(w.wallet.publicKey()));
  const tx = new TransactionBuilder(source, {
    fee: '10000',
    networkPassphrase: chain.network.passphrase,
    memo: deposit ? Memo.hash(deposit) : Memo.none(),
    timebounds: { minTime: 0, maxTime: await chain.now() + life },
  }).addOperation(Operation.payment({ destination: to, asset: w.asset, amount: money(amount) })).build();
  tx.sign(w.wallet);
  return tx;
}

/** Turns the protection on. The money stays where it is. */
export async function turnOn(chain, other, w, code, report = () => {}, watch = () => {}) {
  w.rulebook ??= await Rulebook.deploy(chain, w.owner, code, {
    wallet: w.wallet.publicKey(),
    token: w.asset.contractId(chain.network.passphrase),
    owner: w.owner.publicKey(),
    guardians: [w.guardian.publicKey()],
    cosigner: w.cosigner.publicKey(),
    window: 24 * HOUR,
    wait: HOUR,
    limit: LIMIT,
  });
  report({ text: 'The limits are public', contract: w.rulebook.contract });
  const hash = await protect(chain, w.wallet, { cosigner: w.cosigner.publicKey(), backup: w.backup.publicKey() });
  report({ text: 'The wallet needs two of three keys now', hash });
  w.signer = new Cosigner({
    chain,
    key: w.cosigner,
    wallet: w.wallet.publicKey(),
    asset: w.asset,
    deposits: new StellarDeposits(other, { vault: w.vault.publicKey() }),
    rulebook: w.rulebook,
    report: watch,
  });
}

/** Somebody sends money to the vault on the other chain, for a receiver here. */
export async function makeDeposit(other, w, { to, amount }, key = w.depositor) {
  const from = await other.patiently(() => other.rpc.getAccount(key.publicKey()));
  const tx = new TransactionBuilder(from, {
    fee: '10000',
    networkPassphrase: other.network.passphrase,
    memo: Memo.hash(toHex(StrKey.decodeEd25519PublicKey(to))),
    timebounds: { minTime: 0, maxTime: await other.now() + 90 },
  }).addOperation(Operation.payment({ destination: w.vault.publicKey(), asset: Asset.native(), amount: money(amount) })).build();
  tx.sign(key);
  const { txHash, ledger } = await other.finish(tx);
  await other.caughtUp(ledger);
  return txHash;
}

/** The bridge asks for the second signature and sends what comes back. */
export async function payOut(chain, w, order) {
  const tx = await writePayout(chain, w, order);
  const answer = await w.signer.sign(tx.toXDR());
  if (answer.status === 'signed') {
    await chain.submit(TransactionBuilder.fromXDR(answer.envelope, chain.network.passphrase));
  }
  return answer;
}

export async function balance(chain, w, who) {
  const account = await chain.patiently(() => chain.horizon.loadAccount(who.publicKey()));
  return account.balances.find((one) => one.asset_code === 'COIN')?.balance;
}
