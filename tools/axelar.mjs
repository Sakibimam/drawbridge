// The real Axelar testnet, https://docs.axelar.dev/its/integrations/stellar/intro
import { nativeToScVal } from '@stellar/stellar-sdk';
import { arg } from './chain.mjs';

export const ITS = 'CC7LAC4S7KAPIM26WKWFSOXWLNLSG7EXTC2EVY2H2UPKSTX3Z2A7M5YP';
export const STELLAR = 'stellar-2026-q1-2';
const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const MINT_BURN_FROM = 1;
const LOCK_UNLOCK = 2;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const text = new TextEncoder();

/** What the message costs, in XLM. Axelar pays the rest of the way with it. */
const gas = (xlm = 5n) => nativeToScVal(
  { address: arg.address(XLM), amount: arg.i128(xlm * 10_000_000n) },
  { type: { address: ['symbol'], amount: ['symbol'] } },
);

/** Registers Drawbridge as the token. Returns the address that will mint. */
export async function register(chain, key, drawbridge, salt) {
  const me = arg.address(key.publicKey());
  const metadata = await chain.call(key, ITS, 'register_token_metadata',
    arg.address(drawbridge), me, gas());
  const { value } = await chain.call(key, ITS, 'register_custom_token',
    me, arg.bytes(salt), arg.address(drawbridge), arg.u32(MINT_BURN_FROM));
  const manager = await chain.read(ITS, 'deployed_token_manager', arg.bytes(value));
  return { tokenId: Buffer.from(value).toString('hex'), manager, metadata: metadata.hash };
}

/** Axelar delivers nothing until the token is linked to one on another chain. */
export function linkTo(chain, key, salt, { chain: other, token }) {
  return chain.call(key, ITS, 'link_token', arg.address(key.publicKey()), arg.bytes(salt),
    arg.string(other), arg.bytes(Buffer.from(token.replace('0x', ''), 'hex')),
    arg.u32(LOCK_UNLOCK), arg.none(), gas());
}

/** Burns here and asks Axelar to deliver the same amount to `to` on Stellar. */
export function transfer(chain, key, tokenId, to, amount) {
  return chain.call(key, ITS, 'interchain_transfer', arg.address(key.publicKey()),
    arg.bytes(fromHex(tokenId)), arg.string(STELLAR), arg.bytes(text.encode(to)),
    arg.i128(amount), arg.none(), gas());
}

const fromHex = (hex) => Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));

async function search(hash) {
  const answer = await fetch('https://testnet.api.axelarscan.io/gmp/searchGMP', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ txHash: hash.startsWith('0x') ? hash : `0x${hash}` }),
  });
  return (await answer.json()).data ?? [];
}

/** Waits until Axelar's hub has handled a message. */
export async function arrivedAtHub(hash, seconds = 150) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const [message] = await search(hash).catch(() => []);
    if (message?.status === 'executed') return message;
    if (message?.status === 'error') {
      throw new Error(`Axelar: ${message.error?.error?.message?.slice(0, 200)}`);
    }
    await pause(3000);
  }
  throw new Error('Axelar took too long');
}

/** Follows a transfer to the end. Returns the Stellar transaction it ended in. */
export async function delivered(hash, seconds = 240) {
  const end = Date.now() + seconds * 1000;
  const first = await arrivedAtHub(hash, seconds);
  let next = first.callback?.transactionHash;
  while (Date.now() < end) {
    if (!next) next = (await search(hash).catch(() => []))[0]?.callback?.transactionHash;
    if (next) {
      const legs = await search(next).catch(() => []);
      const last = legs.find((leg) => leg.call?.chain === 'axelar' && leg.executed?.transactionHash);
      if (last) return last.executed.transactionHash;
    }
    await pause(4000);
  }
  throw new Error('Axelar took too long');
}
