// npm run test:resume     Runs on testnet. One request in ten fails, and the setup
// breaks off after every single step. Calling it again has to finish it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chain } from './chain.mjs';
import { createTrial, repair, steal } from './trial.mjs';

const demo = JSON.parse(readFileSync(new URL('../deployments/testnet.json', import.meta.url)));
const chain = new Chain('testnet');
const world = await createTrial(chain, demo.bridge);

const real = globalThis.fetch;
let failed = 0;
globalThis.fetch = (...request) => {
  if (Math.random() > 0.1) return real(...request);
  failed += 1;
  return Promise.reject(new TypeError('fetch failed'));
};
const seen = new Set();
let runs = 0;
for (let result; !result; runs++) {
  assert.ok(runs < 12, 'it never finishes');
  result = await repair(chain, world, ({ step }) => {
    if (seen.has(step)) return;
    seen.add(step);
    throw new Error(`Interrupted after: ${step}`);
  }).catch((error) => { console.log(error.message); });
  if (result) assert.ok(result.counts.open === 0, 'something is still open');
}
const { total, results } = await steal(chain, world);
assert.equal(total, 0n);
assert.ok(results.bridge.hold && results.key.refused && results.allowance.refused && !results.offer.refused);
console.log(`Finished in run ${runs}, although ${failed} requests failed. The same thefts then print nothing.`);
