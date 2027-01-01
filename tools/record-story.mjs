// npm run record:story     Plays every step of the page once, live, and writes it down.
//
// The page shows this run when a test network is down. The file holds public
// addresses, hashes and test transactions, and no keys.
import { readFileSync, writeFileSync } from 'node:fs';
import { EvmDeposits } from '../cosigner/evm.mjs';
import {
  BaseStory, HAUL, HONEST, LARGE, Story,
} from '../cosigner/story.mjs';
import { Chain } from './chain.mjs';
import { upload } from './deployment.mjs';

const file = (path) => new URL(`../deployments/${path}`, import.meta.url);
const evm = JSON.parse(readFileSync(file('evm.json'), 'utf8'));
const ranAt = new Date().toISOString();

/** Returns `play(name, title, action)`, which keeps what the page would have shown at the end. */
function recorder(steps) {
  let now;
  const watch = ({ row, balances, moved, raw }) => {
    if (row) now.rows.set(row.row, row);
    if (balances) now.balances = balances;
    if (moved) now.moved = moved;
    if (raw) now.raw = raw;
  };
  const play = async (name, title, action) => {
    now = { rows: new Map() };
    const mine = now;
    const started = Date.now();
    const { said, proofs, held } = await action();
    for (const proof of proofs) {
      if (proof.decidedBy === 'Drawbridge co-signer' && !proof.tx && !proof.note) throw new Error(`The refusal of "${name}" was not written down`);
    }
    steps[name] = {
      title, said, held, seconds: (Date.now() - started) / 1000, rows: [...mine.rows.values()], balances: mine.balances, moved: mine.moved, raw: mine.raw, proofs,
    };
    console.log(`✓ ${name}: ${said}`);
  };
  return { watch, play };
}

async function main() {
  const steps = {};
  const { watch, play } = recorder(steps);
  const story = new Story(new Chain('testnet'), new Chain('futurenet'), watch);
  const pay = (name, as, to, amount, deposit) => play(name, 'payout', () => story.submit({
    as, to, amount, deposit,
  }));
  await play('open', 'setup', () => story.open());
  await pay('steal', 'thief', 'thief', HAUL, 'none');
  await play('protect', 'protect', () => story.protect());
  await pay('fake', 'thief', 'thief', HAUL, 'made-up');
  await pay('tiny', 'thief', 'thief', HAUL, 'tiny');
  await pay('honest', 'ana', 'leo', HONEST, 'ana');
  await pay('large', 'ana', 'leo', LARGE, 'ana');
  await play('cancel', 'owner', () => story.cancel());
  await play('resume', 'owner', () => story.resume());
  // The first one is stopped for good, so the yes is about a second one of the same size.
  await pay('large again', 'ana', 'leo', LARGE, 'ana');
  await play('approve', 'approve', () => story.approve());
  steps.approve.said += ' In this recording it was a second deposit of the same size, because we stopped the first one.';
  return steps;
}

async function base() {
  const steps = {};
  const { watch, play } = recorder(steps);
  const story = new BaseStory(new Chain('testnet'), evm, new EvmDeposits(evm), watch);
  const pay = (name, deposit) => play(name, 'payout', () => story.submit({
    as: 'owner', to: 'leo', amount: BigInt(evm.deposit.stroops), deposit,
  }));
  await play('base open', 'setup', () => story.open());
  await pay('base ours', 'ours');
  await pay('base again', 'ours');
  await pay('base other', 'other');
  return steps;
}

const chain = new Chain('testnet');
await chain.newAccount().then((payer) => upload(chain, payer, 'payouts'));
const [one, two] = await Promise.all([main(), base()]);
writeFileSync(file('story.json'), `${JSON.stringify({ ranAt, steps: { ...one, ...two } }, null, 1)}\n`);
console.log('Written to deployments/story.json');
