// npm run evm:deposit -- accounts     Makes throwaway accounts and prints their addresses
// npm run evm:deposit -- balance      What the sender has
// npm run evm:deposit -- send         Sends 0.001 ETH to the vault, and names the receiver
// npm run evm:deposit -- other        The same to another address, which the bridge has to refuse
//
// Base Sepolia only. The keys stay in .secrets, which git ignores.
import { createECDH } from 'node:crypto';
import {
  existsSync, mkdirSync, readFileSync, writeFileSync,
} from 'node:fs';
import { pathToFileURL } from 'node:url';
import { keccak_256 as keccak } from '@noble/hashes/sha3.js';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { fromHex, toHex } from '../cosigner/bytes.mjs';
import { mustExist } from '../cosigner/demo.mjs';
import { EvmDeposits } from '../cosigner/evm.mjs';
import { Chain } from './chain.mjs';

const BASE_SEPOLIA = 84_532n;
const AMOUNT = 10n ** 15n;
/** The number of points on the curve secp256k1. */
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

const big = (bytes) => BigInt(`0x${toHex(bytes)}`);
/** A number without zeros in front, as RLP wants it. Zero is empty. */
const short = (number) => {
  const hex = number ? number.toString(16) : '';
  return fromHex(hex.padStart(hex.length + (hex.length % 2), '0'));
};

/** Ethereum's way to put a list into bytes. */
export function rlp(item) {
  const list = Array.isArray(item);
  const body = list ? Buffer.concat(item.map(rlp)) : Buffer.from(item);
  if (!list && body.length === 1 && body[0] < 0x80) return body;
  const base = list ? 0xc0 : 0x80;
  if (body.length < 56) return Buffer.concat([Buffer.from([base + body.length]), body]);
  const size = short(BigInt(body.length));
  return Buffer.concat([Buffer.from([base + 55 + size.length]), size, body]);
}

function point(secret) {
  const curve = createECDH('secp256k1');
  curve.setPrivateKey(secret);
  return curve.getPublicKey().subarray(1);
}
export const addressOf = (secret) => `0x${toHex(keccak(point(secret)).slice(-20))}`;

function inverse(a) {
  let [r, next, t, after] = [N, a % N, 0n, 1n];
  while (next) {
    const times = r / next;
    [r, next, t, after] = [next, r - times * next, after, t - times * after];
  }
  return ((t % N) + N) % N;
}

/** Signs a hash. OpenSSL does the work on the curve, with a new random number each time. */
export function sign(hash, secret) {
  const nonce = createECDH('secp256k1');
  nonce.generateKeys();
  const spot = nonce.getPublicKey().subarray(1);
  const x = big(spot.subarray(0, 32));
  const r = x % N;
  let s = (inverse(big(nonce.getPrivateKey())) * (big(hash) + r * big(secret))) % N;
  let odd = BigInt(spot[63] & 1);
  if (!r || !s || x >= N) return sign(hash, secret);
  // The network takes only the smaller one of the two possible answers.
  if (s > N / 2n) { s = N - s; odd = 1n - odd; }
  return { r, s, odd };
}

/** A signed transfer with data. */
export function transfer({ chain = BASE_SEPOLIA, nonce, tip, fee, gas, to, value, data }, secret) {
  const fields = [chain, nonce, tip, fee, gas].map(short);
  fields.push(fromHex(to.slice(2)), short(value), data, []);
  const { r, s, odd } = sign(keccak(Buffer.concat([Buffer.from([2]), rlp(fields)])), secret);
  const raw = Buffer.concat([Buffer.from([2]), rlp([...fields, short(odd), short(r), short(s)])]);
  return { raw: `0x${toHex(raw)}`, hash: `0x${toHex(keccak(raw))}` };
}

async function main(what) {
  const root = new URL('../', import.meta.url);
  const file = new URL('deployments/evm.json', root);
  const keys = new URL('.secrets/evm-accounts.json', root);
  const settings = JSON.parse(readFileSync(file, 'utf8'));
  const save = (all) => writeFileSync(keys, JSON.stringify(all, null, 2), { mode: 0o600 });

  if (what === 'accounts' && !existsSync(keys)) {
    const fresh = () => { const curve = createECDH('secp256k1'); curve.generateKeys(); return curve.getPrivateKey('hex').padStart(64, '0'); };
    const receiver = Keypair.random();
    mkdirSync(new URL('.secrets/', root), { recursive: true, mode: 0o700 });
    save({ sender: fresh(), vault: fresh(), receiver: receiver.secret() });
    settings.vault = addressOf(fromHex(JSON.parse(readFileSync(keys, 'utf8')).vault));
    writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  }
  const mine = JSON.parse(readFileSync(keys, 'utf8'));
  const secret = fromHex(mine.sender);
  const sender = addressOf(secret);
  const receiver = Keypair.fromSecret(mine.receiver).publicKey();
  if (what === 'accounts') {
    await mustExist(new Chain('testnet'), receiver);
    console.log(`Sender   ${sender}\nVault    ${settings.vault}\nReceiver ${receiver}`);
    return;
  }
  const base = new EvmDeposits(settings);
  if (BigInt(await base.ask('eth_chainId')) !== BASE_SEPOLIA) throw new Error('This server is not Base Sepolia');
  const has = BigInt(await base.ask('eth_getBalance', sender, 'latest'));
  console.log(`${sender} has ${Number(has) / 1e18} ETH on Base Sepolia`);
  if (what === 'balance') return;
  // The other one goes back to the sender, so it costs only the fee.
  const to = what === 'send' ? settings.vault : sender;
  const name = what === 'send' ? 'sent' : 'other';

  // Written down before it is sent, so that a second run sends the same one and pays once.
  if (!mine[name]) {
    const data = StrKey.decodeEd25519PublicKey(receiver);
    const order = { from: sender, to, value: `0x${AMOUNT.toString(16)}`, data: `0x${toHex(data)}` };
    const [nonce, price, gas] = (await Promise.all([
      base.ask('eth_getTransactionCount', sender, 'pending'), base.ask('eth_gasPrice'), base.ask('eth_estimateGas', order),
    ])).map(BigInt);
    const tip = 1_000_000n;
    mine[name] = transfer({
      nonce, tip, fee: price * 2n + tip, gas: (gas * 12n) / 10n, to, value: AMOUNT, data,
    }, secret);
    save(mine);
  }
  const { raw, hash } = mine[name];
  if (!await base.ask('eth_getTransactionByHash', hash)) await base.ask('eth_sendRawTransaction', raw);
  console.log(`Sent ${settings.explorer}/tx/${hash}`);
  if (what === 'send') console.log(`Now: npm run evm:pay -- ${hash} ${receiver}`);
  else writeFileSync(file, `${JSON.stringify({ ...settings, other: { hash, to } }, null, 2)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const what = process.argv[2];
  if (!['accounts', 'balance', 'send', 'other'].includes(what)) {
    console.error('npm run evm:deposit -- accounts | balance | send | other');
    process.exit(1);
  }
  await main(what);
}
