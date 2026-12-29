// One setup: a Drawbridge for an asset, its bridges behind it, every other way
// to print closed, and the check again at the end. Runs in Node and in the page.
import { arg } from './chain.mjs';
import { check } from './check.mjs';
import { list } from './contracts.mjs';
import { lock } from './issuer.mjs';
import { KNOWN } from './known.mjs';

const hexToBytes = (hex) => Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));
export const CODE = hexToBytes(Object.keys(KNOWN).find((hash) => KNOWN[hash] === 'Drawbridge'));

export function drawbridgeArgs({ token, owner, guardians, window = 86_400, wait = 3_600, bridges = [] }) {
  return [
    arg.address(token), arg.address(owner), list(...guardians.map((g) => arg.address(g))),
    arg.u64(window), arg.u64(wait),
    list(...bridges.map(({ bridge, limit }) => list(arg.address(bridge), arg.i128(limit)))),
  ];
}

/**
 * `payer` pays for the new contract, `key` signs for the issuer. The code has to
 * be on the network already: `npm run deploy:demo` puts it there.
 */
export async function setup(chain, { payer, key, asset, handOver, drawbridge, report = () => {}, ...settings }) {
  const token = asset.contractId(chain.network.passphrase);
  let id = drawbridge;
  if (!id) {
    id = await chain.deploy(payer, CODE, drawbridgeArgs({ token, ...settings }));
    report({ step: 'Drawbridge created', drawbridge: id });
  }
  await lock(chain, key, asset, id, { report, handOver: handOver && (() => handOver(id)) });
  const result = await check(chain, asset.toString());
  report({ step: 'Checked again' });
  return { drawbridge: id, result };
}
