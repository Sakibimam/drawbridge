// npm run check -- CODE:ISSUER [--testnet]     Reads only. Also takes a C... token.
import { parseArgs } from 'node:util';
import { Chain, units } from './chain.mjs';
import { STATES, check, headline } from './check.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { testnet: { type: 'boolean' }, json: { type: 'boolean' } },
});
try {
  const result = await check(new Chain(values.testnet ? 'testnet' : 'mainnet'), positionals.join(' '));
  if (values.json) {
    console.log(JSON.stringify(result, (_, v) => (typeof v === 'bigint' ? String(v) : v), 2));
  } else {
    if (result.pasted) console.log(`You named a contract that can print ${result.code}. This is about ${result.code} itself:`);
    console.log(`${headline(result)}\n${result.supply === undefined ? '' : `${units(result.supply, result.decimals)} ${result.code} exist.\n`}`);
    for (const { state, name, text, share, next } of result.paths) {
      console.log(`${STATES[state].padEnd(18)}${name}\n${' '.repeat(18)}${text}${share ? ` That is ${share}.` : ''}${next ? ` Check ${next} too.` : ''}`);
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
