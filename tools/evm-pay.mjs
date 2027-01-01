// npm run evm:pay -- <base tx hash> <receiver>
//
// Pays a real deposit from Base Sepolia out on Stellar's testnet, in XLM. The
// vault and the rate are in deployments/evm.json.
//
// The first run creates a protected bridge. Its test keys stay in .secrets, which
// git ignores, and every later run uses the same bridge. A new one would have an
// empty rulebook and could not know that a deposit was paid already.
import {
  existsSync, mkdirSync, readFileSync, writeFileSync,
} from 'node:fs';
import { Asset, Keypair, StrKey } from '@stellar/stellar-sdk';
import { cosignerOf, createXlmBridge, mustExist, payOut } from '../cosigner/demo.mjs';
import { EvmDeposits } from '../cosigner/evm.mjs';
import { Rulebook } from '../cosigner/rulebook.mjs';
import { Chain, units } from './chain.mjs';

const KEYS = ['wallet', 'owner', 'guardian', 'cosigner', 'backup'];
const root = new URL('../', import.meta.url);
const [given = '', receiver, file = new URL('deployments/evm.json', root)] = process.argv.slice(2);
const hash = given.toLowerCase().replace(/^0x/, '');
if (!/^[0-9a-f]{64}$/.test(hash) || !StrKey.isValidEd25519PublicKey(receiver ?? '')) {
  console.error('npm run evm:pay -- <base tx hash> <receiver, a Stellar address that starts with G>');
  process.exit(1);
}

/** The deposit, as soon as it is final. Base makes a block every two seconds. */
async function readDeposit(deposits) {
  for (let i = 0; ; i++) {
    try {
      return await deposits.find(hash);
    } catch (error) {
      if (error.code !== 'not-final' || i === 20) throw error;
      await new Promise((done) => { setTimeout(done, 3_000); });
    }
  }
}

const watch = ({ status, hash: tx }) => { if (status === 'noted') note = tx; };

async function theBridge(chain, deposits) {
  const path = new URL(`.secrets/evm-${deposits.vault}.json`, root);
  if (existsSync(path)) {
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    const w = Object.fromEntries(KEYS.map((name) => [name, Keypair.fromSecret(saved[name])]));
    Object.assign(w, { asset: Asset.native(), deposits, rulebook: new Rulebook(chain, saved.rulebook) });
    w.signer = cosignerOf(chain, w, watch);
    console.log('The same bridge as last time');
    return w;
  }
  const w = await createXlmBridge(chain, deposits, ({ text, hash: tx }) => console.log(text, tx ? chain.link(tx) : ''), watch);
  mkdirSync(new URL('.secrets/', root), { recursive: true, mode: 0o700 });
  const keys = Object.fromEntries(KEYS.map((name) => [name, w[name].secret()]));
  writeFileSync(path, JSON.stringify({ ...keys, rulebook: w.rulebook.contract }), { mode: 0o600 });
  return w;
}

const settings = JSON.parse(readFileSync(file, 'utf8'));
const save = (more) => writeFileSync(file, `${JSON.stringify({ ...settings, ...more }, null, 2)}\n`);
let w;
let note;
try {
  if (!settings.vault) throw new Error('Write the address of the vault into deployments/evm.json first');
  const chain = new Chain('testnet');
  const deposits = new EvmDeposits(settings);
  const deposit = await readDeposit(deposits);
  console.log(`On Base, ${deposit.from} paid in for ${deposit.to}: ${units(deposit.amount)} XLM at our rate`);
  await mustExist(chain, receiver);
  w = await theBridge(chain, deposits);
  const answer = await payOut(chain, w, { to: receiver, amount: deposit.amount, deposit: hash });
  if (answer.status !== 'signed') throw new Error('The rulebook holds this payout until the owner approves it');
  save({
    deposit: { hash: `0x${hash}`, from: deposit.from, to: deposit.to, stroops: String(deposit.amount) },
    payout: { hash: answer.hash, wallet: w.wallet.publicKey(), rulebook: w.rulebook.contract },
    refusal: undefined,
    paidAt: new Date().toISOString(),
  });
  console.log(`Paid: ${chain.link(answer.hash)}\nBoth hashes are in deployments/evm.json`);
  process.exit();
} catch (error) {
  if (error.name !== 'No') throw error;
  console.log(`Refused (${error.code}): ${error.message}`);
  process.exitCode = 2;
  await w?.signer.noting;
  // Kept for the page: the same deposit for the same receiver, a second time.
  if (note && settings.deposit?.hash === `0x${hash}` && settings.deposit.to === receiver) {
    save({ refusal: { code: error.code, reason: error.message, note, at: new Date().toISOString() } });
    console.log(`The co-signer wrote that down: ${new Chain('testnet').link(note)}`);
  }
}
