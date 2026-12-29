// npm run prove     Reads only. Checks every claim of the README on testnet.
import { readFileSync } from 'node:fs';
import { Address, scValToNative, xdr } from '@stellar/stellar-sdk';
import { ITS } from './axelar.mjs';
import { Chain, UNIT, arg } from './chain.mjs';
import { check as examine } from './check.mjs';
import { hashOf } from './deployment.mjs';
import { issuerPaths, leftOpen, parseAsset, readIssuer } from './issuer.mjs';

const chain = new Chain('testnet');
const demo = JSON.parse(readFileSync(new URL('../deployments/testnet.json', import.meta.url)));
const lane = demo.axelar.manager;
let failed = 0;
const check = async (claim, test) => {
  let good = false;
  let reason = '';
  try { good = await test(); } catch (error) { reason = ` (${error.message})`; }
  if (!good) failed += 1;
  console.log(`${good ? 'yes' : 'NO '}  ${claim}${good ? '' : reason}`);
};
const transaction = (name) => chain.horizon.transactions().transaction(demo.transactions[name]).call();
const safe = parseAsset(demo.safe.asset);

await Promise.all([
  check('The code on testnet is artifacts/drawbridge.wasm', async () => {
    const instance = await chain.rpc.getContractWasmByContractId(demo.drawbridge);
    const { createHash } = await import('node:crypto');
    return createHash('sha256').update(instance).digest().equals(hashOf('drawbridge'));
  }),
  check('Drawbridge is the only admin of SAFE', async () => (
    await chain.read(demo.safe.contract, 'admin') === demo.drawbridge)),
  check('The issuer of SAFE has no way left to mint', async () => (
    leftOpen(issuerPaths(await readIssuer(chain, safe))).length === 0)),
  check('The checker finds two bridges with a limit, and changes that have to wait', async () => {
    const { counts } = await examine(chain, demo.safe.asset);
    return counts.open === 0 && counts.unknown === 0 && counts.capped === 2 && counts.delayed === 1;
  }),
  check('The held 150 SAFE need the issuer, because they are over the limit', async () => (
    (await chain.read(demo.drawbridge, 'outlook', arg.u32(demo.axelar.hold)))[0] === 'NeedsOwner')),
  check('Before the lock the issuer\'s own key could mint', async () => (
    (await transaction('issuer key can mint before the lock')).successful)),
  check('Axelar itself says that its token is Drawbridge', async () => (
    await chain.read(ITS, 'registered_token_address',
      arg.bytes(Buffer.from(demo.axelar.tokenId, 'hex'))) === demo.drawbridge)),
  check('Axelar\'s limit is 100 SAFE a day', async () => (
    (await chain.read(demo.drawbridge, 'room', arg.address(lane))).limit === 100n * UNIT)),
  check('5 SAFE over Axelar were minted', async () => (
    (await event('5 SAFE minted', 'minted'))?.amount === 5n * UNIT)),
  check('150 SAFE over Axelar were held, and the bridge\'s transaction succeeded', async () => (
    (await event('150 SAFE held', 'held'))?.amount === 150n * UNIT)),
]);
process.exitCode = failed ? 1 : 0;

/** Reads what Drawbridge reported about the Axelar bridge in one transaction. */
async function event(name, kind) {
  const record = await transaction(name);
  if (!record.successful) return undefined;
  const found = await chain.rpc.getTransaction(demo.transactions[name]);
  const events = found.events?.contractEventsXdr?.flat() ?? [];
  for (const entry of events) {
    const { v0 } = entry.body;
    const [topic, bridge] = v0.topics.map(scValToNative);
    if (topic === kind && bridge === lane) {
      const data = scValToNative(v0.data);
      return { amount: data.amount ?? data };
    }
  }
  return undefined;
}
