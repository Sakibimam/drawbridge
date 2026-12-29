// Puts contracts on testnet. Nothing here needs the Stellar CLI.
import { readFileSync } from 'node:fs';
import { Operation } from '@stellar/stellar-sdk';
import { arg } from './chain.mjs';

export const wasm = (name) => readFileSync(new URL(`../artifacts/${name}.wasm`, import.meta.url));

export async function upload(chain, key, name) {
  const { value } = await chain.send(key, Operation.uploadContractWasm({ wasm: wasm(name) }));
  return value;
}

/** Creates the contract of a classic asset, so that contracts can use it. */
export async function deployAsset(chain, key, asset) {
  await chain.send(key, Operation.createStellarAssetContract({ asset }));
  return asset.contractId(chain.network.passphrase);
}

export function drawbridgeArgs({ token, owner, guardian, window = 86_400, wait = 3_600 }) {
  return [arg.address(token), arg.address(owner), arg.address(guardian), arg.u64(window), arg.u64(wait)];
}
