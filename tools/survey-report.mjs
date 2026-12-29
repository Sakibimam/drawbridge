// Writes docs/mainnet-survey.md from deployments/mainnet-survey.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { units } from './chain.mjs';
import { STATES } from './check.mjs';

const file = (path) => new URL(`../${path}`, import.meta.url);
const s = JSON.parse(readFileSync(file('deployments/mainnet-survey.json')));
const { classicIssuer: who, lockedIssuers: locked, tokenContract: admin } = s;
const share = (n) => `${Math.round((n / s.assets.classic) * 100)}%`;
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');

/** Only tokens that a known bridge mints today. Alphabetical, not ranked. */
const bridged = [...s.bridged].sort((a, b) => a.code.localeCompare(b.code)).map((r) => {
  const bridge = r.paths.filter((p) => p.id === 'minter' && /bridge/.test(p.name))
    .map((p) => `${p.name.replace(/^An? /, '')}: ${p.most ? `${units(p.most.amount, r.decimals)} per ${p.most.seconds >= 86_400 ? 'day' : `${Math.round(p.most.seconds / 3600)} h`}${p.share ? `, ${p.share.replace(/ (per|at once).*/, '')}` : ''}` : STATES[p.state].toLowerCase()}`).join('; ');
  const keys = r.paths.find((p) => p.id === 'issuer-keys');
  const rules = r.paths.find((p) => p.id === 'bridge-rules')?.text.replace(/.* can be changed by /, '').replace(/\.$/, '') ?? 'not read';
  const name = !r.asset.includes(':') ? `${r.code} (contract ${r.asset.slice(0, 4)}…${r.asset.slice(-4)})` : r.code;
  return [name, r.supply ? units(r.supply, r.decimals) : 'not reported', bridge, rules, keys ? keys.text.replace(/ can print any amount.*/, '') : !r.asset.includes(':') ? 'no classic issuer' : 'locked'];
});

writeFileSync(file('docs/mainnet-survey.md'), `# Who can print the best rated tokens on Stellar

Read on ${s.day}, from ledger ${s.ledger.toLocaleString('en-US')} on. Read only. Everything here is VERIFIED
in the sense that the ledger said so at that time. \`npm run survey\` repeats it
and writes this page.

This is about what the ledger allows. It does not say that anybody did or will do
anything wrong. An issuer that can print is normal for a stablecoin.

## The issuer's own keys

The ${s.assets.classic} classic assets among the ${s.assets.rated} best rated assets on StellarExpert:

${table(['Who can sign for the issuer', 'Assets', 'Share'], [
    ['One key', who['one key'], share(who['one key'])],
    ['Several keys together', who['several keys'], share(who['several keys'])],
    ['Nobody. The issuer is locked', who.locked, share(who.locked)],
    ['The issuer account was deleted', who.deleted ?? 0, share(who.deleted ?? 0)],
  ])}

One key on the ledger can still be shared by several people or machines.

## Locked issuers

We ran the full check on ${locked.checked} of the ${who.locked} locked issuers.

- ${locked.everythingClosed} of them: nobody can print any more, by any way that we know.
- ${locked.openOffer}: the issuer still has an open sale, which creates tokens for whoever buys.
- ${locked.contractIsAdmin}: a contract is the admin, so its rules decide.
- ${locked.allowanceNotVisible}: the issuer signed something in the last half year, so an old spending permission could exist that public servers no longer show.
- ${locked.allowance + locked.secretOrMessage + locked.approvedTransaction + locked.otherAccountIsAdmin}: other leftovers.

**So forgotten leftovers are rare.** They matter when a team locks its issuer and
hands its token to a contract, because then everybody believes that only the
contract can print.

## Contracts in charge

- ${admin['admin is a contract']} of the ${s.assets.classic} assets have a contract as admin.
- Another account is the admin of ${admin['admin is another account'] ?? 0}.
- ${admin['admin is the issuer']} have a live token contract whose admin is still the issuer.
- ${admin['not live']} have no live token contract.

## Tokens that a bridge can mint

Every token in this survey for which we recognised a LayerZero or Axelar bridge
that may mint.

${table(['Token', 'Exists on Stellar', 'Limit of the bridge on Stellar', 'Who can change the bridge\'s rules', 'Issuer keys'], bridged)}

A limit fills up again all the time, so up to twice as much can pass within one
period. "No limit" means that no limit is set in the bridge contract **on Stellar**. The
other chains, the bridge's validators and the project itself can have more
safeguards. We cannot see those from here.

## Method

1. The list is StellarExpert's asset list, sorted by its rating, plus every token
   that Axelar's public list connects to Stellar.
2. Issuer accounts, their signers and thresholds, and token contracts come from
   \`getLedgerEntries\` on a public server.
3. Bridged tokens, contract admins, locked and deleted issuers get the full check
   of [\`tools/check.mjs\`](../tools/check.mjs).
4. Limits only count when the bridge runs code that is listed in
   [\`tools/known.mjs\`](../tools/known.mjs).
${s.failed.length ? `\n${s.failed.length} checks gave no answer: ${s.failed.map((f) => `${f.asset.split(':')[0].slice(0, 12)} (${f.reason.slice(0, 60)})`).join(', ')}.\n` : ''}
Raw results: [\`deployments/mainnet-survey.json\`](../deployments/mainnet-survey.json).
`);
