// npm run close -- CODE:ISSUER --key issuer.key --payer payer.key --owner G...
//   --guardian G... --guardian G... --bridge C...=1000 [--confirm]
// Testnet. Without --confirm it only shows what it would do. If it stopped
// halfway, add --drawbridge C... to go on with the Drawbridge that it created.
import { parseArgs } from 'node:util';
import { Chain, UNIT } from './chain.mjs';
import { STATES, headline } from './check.mjs';
import { issuerPaths, leftOpen, parseAsset, readIssuer } from './issuer.mjs';
import { keyFrom } from './keys.mjs';
import { setup } from './setup.mjs';
import { accounts, reach } from './signing.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    key: { type: 'string' },
    payer: { type: 'string' },
    owner: { type: 'string' },
    guardian: { type: 'string', multiple: true, default: [] },
    bridge: { type: 'string', multiple: true, default: [] },
    drawbridge: { type: 'string' },
    confirm: { type: 'boolean' },
    'accept-unknown-allowances': { type: 'boolean' },
  },
});
try {
  const chain = new Chain('testnet');
  const asset = parseAsset(positionals[0]);
  const bridges = values.bridge.map((text) => {
    const [, bridge, limit] = /^(C[A-Z2-7]{55})=(\d+)$/.exec(text) ?? [];
    if (!bridge) throw new Error('Name each bridge with its limit: --bridge C...=1000');
    return { bridge, limit: BigInt(limit) * UNIT };
  });
  if (!values.owner || values.guardian.length < 2 || !bridges.length) {
    throw new Error('Name an --owner, two or more --guardian and a --bridge');
  }
  const before = await readIssuer(chain, asset);
  const open = leftOpen(issuerPaths(before, asset.code));
  console.log(`Open on the issuer's side:\n${open.map((p) => `- ${p.name}: ${p.text}`).join('\n') || '- nothing'}`);
  if (!before.allowances.complete && !values['accept-unknown-allowances']) {
    throw new Error('This issuer is older than the events that public servers keep, so an old '
      + 'spending permission could be missed. It ends by itself after about 180 days at most. '
      + 'Pass --accept-unknown-allowances if you know there is none.');
  }
  const owner = (await accounts(chain, [values.owner])).get(values.owner);
  if (owner && reach(owner).fewest === 1) {
    console.log('\nOne key is enough to act as this owner. If it is lost or stolen, nobody can replace\nthe owner. Better use an account that needs several keys.');
  }
  if (!values.confirm) {
    console.log('\nThis closes all of them and locks the issuer account FOR GOOD. Everything else it '
      + 'does ends too: other assets, its home domain, its balance.\nRun again with --confirm.');
  } else {
    const { drawbridge, result } = await setup(chain, {
      key: keyFrom(values.key),
      payer: keyFrom(values.payer ?? values.key),
      asset,
      drawbridge: values.drawbridge,
      acceptUnknown: values['accept-unknown-allowances'],
      owner: values.owner,
      guardians: values.guardian,
      bridges,
      report: ({ step, hash, drawbridge: id }) => console.log(`- ${step}${id ? `: ${id}` : ''}${hash ? `: ${chain.link(hash)}` : ''}`),
    });
    console.log(`\nDrawbridge: ${drawbridge}\n${headline(result)}`);
    result.paths.forEach((p) => console.log(`${STATES[p.state].padEnd(18)}${p.name}: ${p.text}`));
  }
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
}
