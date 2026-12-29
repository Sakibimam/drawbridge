// npm run test:check     Reads testnet. Every trap that `npm run ways` really
// used must be found, and nothing else may be called open.
import { readFileSync } from 'node:fs';
import { Chain } from './chain.mjs';
import { check } from './check.mjs';

const chain = new Chain('testnet');
const ways = JSON.parse(readFileSync(new URL('../deployments/ways.json', import.meta.url)));
/** What the checker has to answer for each trap, before it is used up. */
const keys = { open: ['admin', 'issuer-keys'] };
const expected = {
  'second-key': keys,
  'weak-keys-together': keys,
  'rule-changer': keys,
  'secret-word': { open: ['secret-word'] },
  'approved-transaction': { unknown: ['approved-transaction'] },
  'signed-message': { open: ['signed-message'] },
  'open-offer': { capped: ['open-offer'] },
  allowance: { capped: ['allowance'] },
  'admin-account': { open: ['admin'] },
  'admin-contract': { unknown: ['admin'] },
  'replaced-code': { open: ['replaced-code'], unknown: ['admin'] },
  'deleted-issuer': { open: ['admin', 'deleted-issuer'] },
};
let wrong = 0;
await Promise.all(Object.entries(ways).map(async ([name, { asset, unused }]) => {
  const { paths } = await check(chain, unused ?? asset);
  const before = wrong;
  for (const state of ['open', 'capped', 'unknown']) {
    const found = paths.filter((p) => p.state === state).map((p) => p.id).sort().join(' ');
    const wanted = (expected[name][state] ?? []).join(' ');
    if (found !== wanted) { wrong += 1; console.log(`WRONG  ${name}: ${state} is "${found}", not "${wanted}"`); }
  }
  if (wrong === before) console.log(`ok     ${name}`);
}));
process.exitCode = wrong ? 1 : 0;
