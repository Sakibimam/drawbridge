// npm run scan -- CODE:ISSUER [--mainnet]     Reads only.
import { parseArgs } from 'node:util';
import { Chain } from './chain.mjs';
import { parseAsset, scan, waysIn } from './issuer.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { mainnet: { type: 'boolean' } },
});
try {
  const chain = new Chain(values.mainnet ? 'mainnet' : 'testnet');
  const report = await scan(chain, parseAsset(positionals[0]));
  const ways = waysIn(report);
  console.log(`${report.asset}\nAdmin of the asset contract: ${report.admin ?? 'not deployed yet'}\n`);
  console.log(ways.length
    ? `The issuer's own account can create units, whatever the admin says:\n- ${ways.join('\n- ')}`
    : 'Only the admin can create units.');
  if (!report.allowancesComplete) {
    console.log(`\nAllowances given before ${report.allowancesKnownSince.toISOString().slice(0, 10)}`
      + ' are unknown: public servers forget events after about a week.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
