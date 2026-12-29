// npm run lock -- CODE:ISSUER --drawbridge C... --key issuer.key [--confirm]
// Without --confirm it only shows what it would do.
import { parseArgs } from 'node:util';
import { Chain } from './chain.mjs';
import { issuerPaths, leftOpen, lock, parseAsset, readIssuer } from './issuer.mjs';
import { keyFrom } from './keys.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    drawbridge: { type: 'string' },
    key: { type: 'string' },
    confirm: { type: 'boolean' },
    'accept-unknown-allowances': { type: 'boolean' },
  },
});
try {
  const chain = new Chain('testnet');
  const asset = parseAsset(positionals[0]);
  if (!values.drawbridge) throw new Error('Name the contract with --drawbridge C...');
  const before = await readIssuer(chain, asset);
  const open = leftOpen(issuerPaths(before, asset.code));
  console.log(`Found on ${asset}:\n${open.map((p) => `- ${p.name}: ${p.text}`).join('\n') || '- nothing that can print'}`);
  if (!before.allowances.complete && !values['accept-unknown-allowances']) {
    throw new Error('This issuer is older than the events that public servers keep, so an old '
      + 'allowance could be missed. An allowance ends by itself after about 180 days at most. '
      + 'Pass --accept-unknown-allowances if you know there is none.');
  }
  if (!values.confirm) {
    console.log('\nThis closes all of them and locks the issuer account FOR GOOD. Everything else it '
      + 'does ends too: other assets, its home domain, its balance.\nRun again with --confirm.');
  } else {
    await lock(chain, keyFrom(values.key), asset, values.drawbridge, ({ step, hash }) => {
      console.log(`- ${step}${hash ? `: ${chain.link(hash)}` : ''}`);
    });
    console.log('\nOnly Drawbridge can create units now.');
  }
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
}
