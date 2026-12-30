// npm run audit -- <rulebook contract> [testnet]
//
// Compares every payout of a protected wallet with its public rulebook.
import { audit } from '../cosigner/audit.mjs';
import { Rulebook } from '../cosigner/rulebook.mjs';
import { Chain, units } from './chain.mjs';

const [contract, network = 'testnet'] = process.argv.slice(2);
if (!contract) {
  console.error('npm run audit -- <rulebook contract> [testnet]');
  process.exit(1);
}
try {
  const chain = new Chain(network);
  const { config, protectedAt, paid, strange, weak, unseenBefore } = await audit(chain, new Rulebook(chain, contract));
  console.log(`Wallet ${config.wallet}\nProtected since ${protectedAt ?? 'never'}`);
  console.log(`${paid.length} ${paid.length === 1 ? 'payout matches' : 'payouts match'} the rulebook`);
  for (const one of strange) console.log(`! ${one.why}: ${one.amount ? units(one.amount) : ''} ${one.type} ${chain.link(one.hash)}`);
  for (const one of weak) console.log(`! ${one}`);
  if (unseenBefore) console.log(`We cannot see spending permissions from before ${unseenBefore.toISOString().slice(0, 10)}`);
  if (strange.length || weak.length) process.exitCode = 2;
  else console.log('Nothing went around the co-signer');
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
