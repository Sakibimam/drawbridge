// Reads what a contract is: its code, its functions and its settings.
import {
  Address, Contract, contract as sdkContract, nativeToScVal, scValToNative, xdr,
} from '@stellar/stellar-sdk';
import { arg } from './chain.mjs';

const PER_QUESTION = 190;
export const symbol = (v) => nativeToScVal(v, { type: 'symbol' });
export const list = (...items) => xdr.ScVal.scvVec(items);

/** Instances by contract id. Contracts that are not live are left out. */
export async function instances(chain, ids) {
  const found = new Map();
  const wanted = [...new Set(ids)];
  for (let i = 0; i < wanted.length; i += PER_QUESTION) {
    const keys = wanted.slice(i, i + PER_QUESTION).map((id) => new Contract(id).getFootprint());
    const { entries } = await chain.patiently(() => chain.rpc.getLedgerEntries(...keys));
    for (const { val } of entries) {
      const { executable, storage } = val.contractData.val.instance;
      const isAsset = executable.type === 'contractExecutableStellarAsset';
      found.set(Address.fromScAddress(val.contractData.contract).toString(), {
        isAsset,
        hash: isAsset ? null : hex(executable.wasmHash?.value),
        // Since protocol 28 a contract can use the code that another one names.
        borrowed: executable.type === 'contractExecutableExternalRef',
        settings: (storage ?? []).map(({ key, val: value }) => [plain(key), plain(value)]),
      });
    }
  }
  return found;
}

const plain = (value) => { try { return scValToNative(value); } catch { return undefined; } };
export const hex = (bytes) => (bytes
  ? [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('') : null);

/** The value of a setting such as `Admin`, `["Admin"]` or `{ role: 'admin' }`. */
export function setting(instance, ...names) {
  const found = instance.settings.find(([key]) => names.includes(
    Array.isArray(key) && key.length === 1 ? key[0] : key,
  ));
  return found?.[1];
}

const interfaces = new Map();

/** Functions of a contract, and whether its code can ever be replaced. */
export function interfaceOf(chain, id, hash) {
  const name = `${chain.network.name} ${hash ?? id}`;
  if (!interfaces.has(name)) {
    const answer = (async () => {
      const wasm = await chain.patiently(() => chain.rpc.getContractWasmByContractId(id));
      const [spec, module] = await Promise.all([
        sdkContract.Spec.fromWasm(wasm), WebAssembly.compile(wasm),
      ]);
      const calls = WebAssembly.Module.imports(module).map((i) => `${i.module}.${i.name}`);
      return {
        functions: new Map(spec.funcs().map((f) => [String(f.name), f.inputs.map((i) => String(i.name))])),
        // Without one of these two host functions the network never lets a
        // contract change its code. Lever showed that this can be read off the
        // compiled code: https://github.com/leverwatch/lever
        replaceable: calls.includes('l.6') || calls.includes('l.j'),
      };
    })();
    interfaces.set(name, answer);
    answer.catch(() => interfaces.delete(name));
  }
  return interfaces.get(name);
}

/** Many persistent entries of one contract. Returns [key, value] pairs. */
export async function entriesOf(chain, id, keys) {
  const found = [];
  for (let i = 0; i < keys.length; i += PER_QUESTION) {
    const wanted = keys.slice(i, i + PER_QUESTION).map((key) => xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(id).toScAddress(),
        key,
        durability: xdr.ContractDataDurability.persistent,
      }),
    ));
    const { entries } = await chain.patiently(() => chain.rpc.getLedgerEntries(...wanted));
    found.push(...entries.map(({ val }) => [plain(val.contractData.key), plain(val.contractData.val)]));
  }
  return found;
}

/** Calls a getter. Returns undefined if the contract refuses. */
export async function ask(chain, id, name, ...args) {
  try {
    return await chain.patiently(() => chain.read(id, name, ...args));
  } catch (error) {
    if (error.name === 'Refused') return undefined;
    throw error;
  }
}

/**
 * Everybody who can make a call, found by simulating it for each candidate. Lever
 * does the same: https://github.com/leverwatch/lever.
 */
export async function whoCan(chain, id, name, args, candidates) {
  const found = await Promise.all(candidates.map(async (candidate) => {
    try {
      const { result } = await chain.patiently(() => chain.simulate(id, name, ...args(candidate)));
      const signers = (result.auth ?? []).map(({ credentials: c }) => c.address ?? c.addressV2)
        .filter(Boolean).map(({ address }) => Address.fromScAddress(address).toString());
      return signers[0];
    } catch (error) {
      if (error.name !== 'Refused') throw error;
      return undefined;
    }
  }));
  return [...new Set(found.filter(Boolean))];
}

export const MOST_MEMBERS = 200;
/** Everybody who holds a role, for contracts with the usual role functions. */
export async function members(chain, id, role) {
  const count = await ask(chain, id, 'get_role_member_count', symbol(role)) ?? 0;
  return (await Promise.all(Array.from({ length: Math.min(count, MOST_MEMBERS) },
    (_, i) => ask(chain, id, 'get_role_member', symbol(role), arg.u32(i))))).filter(Boolean);
}
