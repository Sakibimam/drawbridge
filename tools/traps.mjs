// npm run traps     Runs on testnet, once. Builds tokens that fooled an earlier
// version of the checker and leaves them unspent, so that `npm run test:check` can
// ask about them again. The admin and bridge code is the code that USDY uses on
// mainnet, copied from the ledger.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  Asset, Operation, hash, nativeToScVal,
} from '@stellar/stellar-sdk';
import { Chain, UNIT, arg } from './chain.mjs';
import { list, symbol } from './contracts.mjs';

const chain = new Chain('testnet');
const mainnet = new Chain('mainnet');
const file = new URL('../deployments/traps.json', import.meta.url);
const recorded = JSON.parse(readFileSync(file));
const LOCK = Operation.setOptions({ masterWeight: 0 });
const who = (key) => arg.address(key.publicKey());

const [builder, holder] = await Promise.all([chain.newAccount(), chain.newAccount()]);
const install = async (contract) => {
  const wasm = await mainnet.rpc.getContractWasmByContractId(contract);
  await chain.send(builder, Operation.uploadContractWasm({ wasm }));
  return hash(wasm);
};
const managerCode = await install('CCD3RTQ4YBRLNPIVPT7LQUGT7VXZFIYYOG7ISGOCFMHUT6C6QT6MMBCH');
const bridgeCode = await install('CAJ4WISNJNHNL6EMO75K7L4EBMUUNFTAQ3MFAQAFNLYRTB72B2NYJIIX');

async function world() {
  const [issuer, owner] = await Promise.all([chain.newAccount(), chain.newAccount()]);
  const asset = new Asset('TRAP', issuer.publicKey());
  await chain.send(issuer, Operation.createStellarAssetContract({ asset }));
  return { issuer, owner, asset, token: asset.contractId(chain.network.passphrase) };
}

async function managed() {
  const w = await world();
  const manager = await chain.deploy(w.owner, managerCode, [arg.address(w.token), who(w.owner)]);
  await chain.call(w.issuer, w.token, 'set_admin', arg.address(manager));
  return { ...w, manager };
}

async function bridged(lane, limit) {
  const w = await managed();
  const boss = await chain.newAccount();
  const bridge = await chain.deploy(boss, bridgeCode, [arg.address(w.token), arg.u32(6),
    list(symbol('MintBurn'), arg.address(w.manager)), arg.address(recorded.endpoint), who(boss)]);
  await chain.call(w.owner, w.manager, 'grant_role', arg.address(bridge), symbol('MINTER_ROLE'), who(w.owner));
  await chain.call(boss, bridge, 'set_peer', arg.u32(lane), arg.bytes(randomBytes(32)), who(boss));
  if (limit) {
    await chain.call(boss, bridge, 'grant_role', who(boss), symbol('RATE_LIMITER_MANAGER_ROLE'), who(boss));
    const config = nativeToScVal({ limit: arg.i128(limit), mode: list(symbol('Net')), window_seconds: arg.u64(86_400) },
      { type: { limit: ['symbol'], mode: ['symbol'], window_seconds: ['symbol'] } });
    await chain.call(boss, bridge, 'set_rate_limit', list(symbol('Inbound')), arg.u32(lane), config, who(boss));
  }
  return w;
}

const traps = {
  'secret-word-admin': async () => {
    const w = await world();
    await chain.call(w.issuer, w.token, 'set_admin', who(w.owner));
    await chain.send(w.owner, [Operation.setOptions({ signer: { sha256Hash: hash(randomBytes(32)), weight: 1 } }), LOCK]);
    return w;
  },
  'hand-over-role': async () => {
    const w = await managed();
    await chain.call(w.owner, w.manager, 'grant_role', who(holder), symbol('ADMIN_MANAGER_ROLE'), who(w.owner));
    await chain.send(w.owner, LOCK);
    return w;
  },
  'bridge-with-a-boss': async () => {
    const w = await bridged(40_161, 100n * UNIT);
    await chain.send(w.owner, LOCK);
    return w;
  },
  'far-away-lane': async () => {
    const w = await bridged(40_700);
    await chain.send(w.owner, LOCK);
    return w;
  },
};
await Promise.all(Object.entries(traps).map(async ([name, build]) => {
  const { issuer, asset } = await build();
  await chain.send(issuer, LOCK);
  recorded.traps[name] = asset.toString();
  console.log(`${name}: ${asset}`);
}));
writeFileSync(file, `${JSON.stringify(recorded, null, 2)}\n`);
