// One setup: a Drawbridge for an asset, its bridges behind it, every other way
// to print closed, and the check again at the end. Runs in Node and in the page.
import { Contract, Keypair, Operation } from '@stellar/stellar-sdk';
import { arg } from './chain.mjs';
import { check } from './check.mjs';
import { list } from './contracts.mjs';
import { lock, preflight, setupKey } from './lock.mjs';
import { FOUNDRY } from './known.mjs';

const DAY = 86_400;
const HOUR = 3_600;

export function drawbridgeArgs({ token, owner, guardians, window = DAY, wait = HOUR, bridges = [] }) {
  return [
    arg.address(token), arg.address(owner), list(...guardians.map((g) => arg.address(g))),
    arg.u64(window), arg.u64(wait),
    list(...bridges.map(({ bridge, limit }) => list(arg.address(bridge), arg.i128(limit)))),
  ];
}

/** Creates a Drawbridge, which has no power yet. */
export async function create(chain, payer, settings, from) {
  const make = new Contract(FOUNDRY[chain.network.name]).call('make', arg.bytes(Keypair.random().rawPublicKey()), ...drawbridgeArgs(settings));
  const { value, hash } = await chain.send(payer, make, from);
  return { id: value, hash };
}

/**
 * `payer` pays for the new contract, `key` signs for the issuer: one key, or a
 * list of them.
 */
export async function setup(chain, { payer, key, asset, handOver, drawbridge, acceptUnknown, acceptOthers, acceptContracts, report = () => {}, ...settings }) {
  const token = asset.contractId(chain.network.passphrase);
  let id = drawbridge;
  let ready;
  if (id) await compare(chain, id, settings);
  else {
    ready = await preflight(chain, key, asset, {
      ...settings, bridges: settings.bridges.map((b) => b.bridge), handOver, acceptUnknown, acceptOthers, acceptContracts,
    });
    // If the issuer pays and an earlier run took over its keys, only that key works.
    const signer = ready.alone && payer.publicKey() === asset.getIssuer() ? setupKey(key, asset.getIssuer()) : payer;
    const from = { source: payer.publicKey() };
    if (!ready.admin) {
      const { hash } = await chain.send(signer, Operation.createStellarAssetContract({ asset }), from);
      ready.admin = asset.getIssuer();
      report({ step: 'Token contract created', hash });
    }
    const made = await create(chain, signer, { token, ...settings }, from);
    ({ id } = made);
    report({ step: 'Drawbridge created', drawbridge: id, hash: made.hash });
  }
  await lock(chain, key, asset, id, {
    report, ready, acceptUnknown, acceptOthers, acceptContracts, handOver: handOver && ((key) => handOver(id, key)),
  });
  const result = await check(chain, asset.toString());
  report({ step: 'Checked again' });
  return { drawbridge: id, result };
}

/** Anybody can create a real Drawbridge for your asset, with themselves in charge. */
export async function compare(chain, id, { owner, guardians, bridges, window = DAY, wait = HOUR }) {
  const [config, listed] = await Promise.all([chain.read(id, 'config'), chain.read(id, 'bridges')]);
  const same = (a, b) => [...a].sort().join() === [...b].sort().join();
  if (config.owner !== owner) throw new Error(`The owner of that Drawbridge is ${config.owner}, not yours`);
  if (!same(config.guardians, guardians)) throw new Error(`That Drawbridge has other guardians: ${config.guardians.join(', ')}`);
  if (!same(listed, bridges.map((b) => b.bridge))) throw new Error(`That Drawbridge has other bridges: ${listed.join(', ')}`);
  if (Number(config.window) !== window || Number(config.wait) !== wait) {
    throw new Error(`That Drawbridge counts per ${config.window} seconds and waits ${config.wait} seconds, not ${window} and ${wait}`);
  }
  for (const { bridge, limit } of bridges) {
    const room = await chain.read(id, 'room', arg.address(bridge));
    // Lower is fine: a guardian may have paused it since an earlier run.
    if (room.limit > limit) throw new Error(`The limit of ${bridge} is ${room.limit} there, not ${limit}`);
  }
}
