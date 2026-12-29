// npm run test:lock     Runs on testnet, about a minute. A thief prints a token
// in four ways although its main key is locked. Then our setup closes the doors,
// and the thief sends the same four transactions again.
import assert from 'node:assert/strict';
import { Chain, UNIT, units } from './chain.mjs';
import { check, headline } from './check.mjs';
import { upload } from './deployment.mjs';
import { cancel, createTrial, repair, steal } from './trial.mjs';

const chain = new Chain('testnet');
const start = Date.now();
const log = (...words) => console.log(`${String(Math.round((Date.now() - start) / 1000)).padStart(3)} s `, ...words);
const deployer = await chain.newAccount();
await upload(chain, deployer, 'drawbridge');
const bridge = await chain.deploy(deployer, await upload(chain, deployer, 'demo_bridge'));

const w = await createTrial(chain, bridge, log);
const before = await check(chain, w.asset.toString());
log(headline(before));
assert.deepEqual(before.paths.filter((p) => p.state !== 'closed').map((p) => p.id).sort(),
  ['allowance', 'issuer-keys', 'minter', 'open-offer']);

const show = (name, { printed, hold, hash }) => log(`  ${name}: ${printed ? `printed ${units(printed)}` : hold ? `held as number ${hold}` : 'refused'}${hash ? ` ${chain.link(hash)}` : ''}`);
const first = await steal(chain, w, show);
assert.equal(first.total, 4_000_000n * UNIT);

const after = await repair(chain, w, ({ step, hash }) => log(`${step}${hash ? ` ${chain.link(hash)}` : ''}`));
log(headline(after));
assert.deepEqual(after.paths.filter((p) => p.state !== 'closed').map((p) => [p.id, p.state]),
  [['minter', 'capped'], ['new-minter', 'delayed']]);

const second = await steal(chain, w, show);
assert.equal(second.total, 0n);
assert.equal(second.results.bridge.hold, 1);
log('cancelled', chain.link((await cancel(chain, w, 1)).hash));
const end = await check(chain, w.asset.toString());
assert.equal(end.paths.find((p) => p.id === 'minter').state, 'closed');
log(headline(end));
