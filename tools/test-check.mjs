// npm run test:check     Reads testnet. Every trap that `npm run ways` really
// used must be found, and nothing else may be called open.
import { readFileSync } from 'node:fs';
import { Chain } from './chain.mjs';
import { check } from './check.mjs';

const chain = new Chain('testnet');
const read = (name) => JSON.parse(readFileSync(new URL(`../deployments/${name}.json`, import.meta.url)));
const { traps } = read('traps');
const ways = { ...read('ways'), ...Object.fromEntries(Object.entries(traps).map(([name, asset]) => [name, { asset }])) };
/** What the checker has to answer for each trap, before it is used up. */
const keys = { open: ['admin', 'issuer-keys'] };
/** What only a locked account can do, as far as we can see. */
const LOCKED = ['hand-over', 'new-minter', 'replaced-code'];
const expected = {
  'second-key': keys,
  'weak-keys-together': keys,
  'rule-changer': keys,
  'secret-word': { open: ['admin', 'secret-word'] },
  'approved-transaction': { unknown: ['admin', 'approved-transaction'] },
  'signed-message': { open: ['admin', 'signed-message'] },
  'open-offer': { capped: ['open-offer'] },
  allowance: { capped: ['allowance'] },
  'admin-account': { open: ['admin'] },
  'admin-contract': { unknown: ['admin'] },
  'replaced-code': { unknown: ['admin', 'replaced-code'] },
  'deleted-issuer': { open: ['admin', 'deleted-issuer'] },
  // These once got "There is no way to print", or a limit that one key can lift.
  'secret-word-admin': { open: ['admin'] },
  'hand-over-role': { open: ['hand-over'], unknown: ['new-minter', 'replaced-code'] },
  // Its endpoint is not LayerZero's own, so its limit does not count.
  'bridge-with-a-boss': { open: ['bridge-rules'], unknown: ['minter', ...LOCKED] },
  'far-away-lane': { open: ['bridge-rules', 'minter'], unknown: LOCKED },
  'pending-owner': { open: LOCKED },
  'chain-of-roles': { open: ['new-minter'], unknown: ['hand-over', 'replaced-code'] },
  'circle-without-minters': { open: ['new-minter'], unknown: ['replaced-code'] },
  'refilled-quota': { open: ['quota'], capped: ['minter'], unknown: ['new-minter', 'replaced-code'] },
  'paxos-without-minters': { open: ['new-minter'], unknown: ['hand-over', 'replaced-code'] },
  'hidden-lane': { unknown: ['bridge-rules', 'minter', ...LOCKED] },
  'somebody-lifts-the-limit': { open: ['bridge-rules', 'minter'], unknown: LOCKED },
  'drawbridge-of-unknown-origin': { unknown: ['minter', 'new-minter'] },
  // It is a bridge of the token that it names, and it hides that it is a token.
  'token-behind-a-token': { unknown: ['admin'] },
  'token-that-names-a-token': { unknown: ['admin'] },
  'points-at-another-token': { unknown: ['admin'] },
  // Its new code hides behind a function with a harmless name.
  'decoy-upgrade': { unknown: ['admin'] },
  'borrowed-code': { unknown: ['admin', 'replaced-code'] },
};
let wrong = 0;
await Promise.all(Object.entries(ways).map(async ([name, { asset, unused }]) => {
  const { paths } = await check(chain, unused ?? asset);
  const before = wrong;
  for (const state of ['open', 'capped', 'unknown']) {
    const found = paths.filter((p) => p.state === state).map((p) => p.id).sort().join(' ');
    const wanted = (expected[name][state] ?? []).toSorted().join(' ');
    if (found !== wanted) { wrong += 1; console.log(`WRONG  ${name}: ${state} is "${found}", not "${wanted}"`); }
  }
  if (wrong === before) console.log(`ok     ${name}`);
}));
process.exitCode = wrong ? 1 : 0;
