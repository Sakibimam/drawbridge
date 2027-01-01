// npm run record:story     Plays every step of the page once, live, and writes it down.
//
// The page shows this run when a test network is down. The file holds public
// addresses and hashes, and no keys.
import { writeFileSync } from 'node:fs';
import { Story } from '../cosigner/story.mjs';
import { Chain } from './chain.mjs';
import { upload } from './deployment.mjs';

const chain = new Chain('testnet');
const story = new Story(chain, new Chain('futurenet'));
const ranAt = new Date().toISOString();

/** Runs some steps, one after the other. */
async function play(...names) {
  const steps = {};
  for (const name of names) {
    const [method, argument] = name.split(' ');
    const result = await story[method](argument);
    // The note about a refusal comes a little later than the refusal.
    for (const proof of result.proofs ?? []) {
      if (!proof.note) continue;
      proof.note = await proof.note;
      if (!proof.note) throw new Error(`The refusal of "${name}" was not written down`);
    }
    steps[name] = result;
    console.log(`✓ ${name}: ${result.said ?? ''}`);
  }
  return steps;
}

await chain.newAccount().then((payer) => upload(chain, payer, 'payouts'));
// The page plays them in this order, because the numbers depend on it.
const steps = await play('open', 'steal', 'protect', 'lie', 'deposit honest', 'pay', 'tinyDeposit', 'tinyTheft', 'keyOnly', 'deposit large', 'ask', 'approve');
// Another large payment, for the no. It comes last, because it pauses the bridge.
story.w.large = undefined;
// Friendbot gives 10,000, and that is not enough for two of them.
story.w.depositor = await story.other.newAccount();
const stopped = await play('deposit large', 'ask', 'cancel', 'resume');
// The page keeps one card for each name, and these two have to stay apart from the first time.
for (const name of ['deposit large', 'ask']) stopped[name].proofs[0].step += ', the second time';
writeFileSync(new URL('../deployments/story.json', import.meta.url), `${JSON.stringify({ ranAt, steps, stopped }, null, 2)}\n`);
console.log(`Written to deployments/story.json. The wallet: https://stellar.expert/explorer/testnet/account/${story.w.wallet.publicKey()}`);
