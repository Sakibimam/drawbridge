// npm run close -- CODE:ISSUER --key issuer.key --payer payer.key --owner G...
//   --guardian G... --guardian G... --bridge C...=1000 [--confirm]
// Testnet. Without --confirm it checks everything and sends nothing. Give --key
// more than once if the issuer needs several keys. If it stopped halfway, add
// --drawbridge C... to go on with the Drawbridge that it created. Halfway, only a
// key that is made from yours can sign for the issuer, so go on with the same keys,
// or use --give-back to let your keys sign again.
import { parseArgs } from 'node:util';
import { Chain, UNIT } from './chain.mjs';
import { STATES, headline } from './check.mjs';
import { issuerPaths, leftOpen, parseAsset } from './issuer.mjs';
import { keyFrom } from './keys.mjs';
import { giveBack, inspect, preflight } from './lock.mjs';
import { compare, setup } from './setup.mjs';
import { accounts, reach } from './signing.mjs';

const many = { type: 'string', multiple: true, default: [] };
const options = {
  key: many,
  payer: { type: 'string' },
  owner: { type: 'string' },
  guardian: many,
  bridge: many,
  drawbridge: { type: 'string' },
  confirm: { type: 'boolean' },
  'give-back': { type: 'boolean' },
  'accept-unknown-allowances': { type: 'boolean' },
  'end-other-assets': { type: 'boolean' },
  'accept-contracts': { type: 'boolean' },
};

async function run() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options });
  const chain = new Chain('testnet');
  const asset = parseAsset(positionals[0]);
  if (values['give-back']) {
    const { hash } = await giveBack(chain, values.key.map(keyFrom), asset);
    console.log(`Your keys can sign for the issuer again, all of them together: ${chain.link(hash)}`);
    return;
  }
  const bridges = values.bridge.map((text) => {
    const [, bridge, limit] = /^(C[A-Z2-7]{55})=(\d+)$/.exec(text) ?? [];
    if (!bridge) throw new Error('Name each bridge with its limit: --bridge C...=1000');
    return { bridge, limit: BigInt(limit) * UNIT };
  });
  if (!values.owner || !values.key.length) throw new Error('Name an --owner and the --key of the issuer');
  const settings = {
    owner: values.owner,
    guardians: values.guardian,
    acceptUnknown: values['accept-unknown-allowances'],
    acceptOthers: values['end-other-assets'],
    acceptContracts: values['accept-contracts'],
  };
  const key = values.key.map(keyFrom);

  if (!values.confirm) {
    if (values.drawbridge) {
      await compare(chain, values.drawbridge, { ...settings, bridges });
      if ((await inspect(chain, asset, values.drawbridge)).finished) {
        console.log('This setup is finished already.');
        return;
      }
    }
    const before = await preflight(chain, key, asset, {
      ...settings, bridges: bridges.map((b) => b.bridge), drawbridge: values.drawbridge,
    });
    const open = leftOpen(issuerPaths(before, asset.code));
    console.log(`Open on the issuer's side:\n${open.map((p) => `- ${p.name}: ${p.text}`).join('\n') || '- nothing'}`);
    const owner = (await accounts(chain, [values.owner].filter((a) => a.startsWith('G')))).get(values.owner);
    if (owner && reach(owner).fewest === 1) {
      console.log('\nOne key is enough to act as this owner. If it is lost or stolen, nobody can replace\nthe owner. Better use an account that needs several keys.');
    }
    console.log('\nThis closes all of them, ends every sale of the issuer, and locks the issuer account\nFOR GOOD. Its home domain and its balance stay as they are for ever.\nNothing was sent. Run again with --confirm.');
    return;
  }
  const { drawbridge, result } = await setup(chain, {
    ...settings,
    key,
    payer: values.payer ? keyFrom(values.payer) : key[0],
    asset,
    drawbridge: values.drawbridge,
    bridges,
    report: ({ step, hash, drawbridge: id }) => console.log(`- ${step}${id ? `: ${id}` : ''}${hash ? `: ${chain.link(hash)}` : ''}`),
  });
  console.log(`\nDrawbridge: ${drawbridge}\n${headline(result)}`);
  result.paths.forEach((p) => console.log(`${STATES[p.state].padEnd(18)}${p.name}: ${p.text}`));
}

run().catch((error) => {
  const [, flag] = [[/also made/, ' with --end-other-assets'], [/no contract wallet/, ' with --accept-contracts'], [/./, ' with --accept-unknown-allowances']]
    .find(([about]) => about.test(error.message));
  console.error(`\n${error.message}${error.message.endsWith('say so') ? flag : ''}`);
  process.exitCode = 1;
});
