// npm run survey [-- 1000]     Reads mainnet only. Never sends a transaction.
//
// 1. Takes the best rated assets from StellarExpert, plus every token on
//    Axelar's public list that is on Stellar.
// 2. Reads all issuer accounts and token contracts directly from the ledger.
// 3. Runs the full checker on bridged tokens, on tokens whose admin is a
//    contract, and on every asset whose issuer looks locked.
// Counts go to deployments/mainnet-survey.json.
import { writeFileSync } from 'node:fs';
import { Asset, StrKey } from '@stellar/stellar-sdk';
import { Chain } from './chain.mjs';
import { check } from './check.mjs';
import { instances, setting } from './contracts.mjs';
import { accounts, reach } from './signing.mjs';

const wanted = Number(process.argv[2] ?? 1000);
const AT_ONCE = 3;
const chain = new Chain('mainnet');
const json = (url) => chain.patiently(async () => {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
  return answer.json();
});

async function bestRated() {
  const found = [];
  let next = '/explorer/public/asset?sort=rating&order=desc&limit=200';
  while (found.length < wanted) {
    const page = await json(`https://api.stellar.expert${next}`);
    if (!page._embedded.records.length) break;
    found.push(...page._embedded.records.map((r) => r.asset));
    next = page._links.next.href;
  }
  return found.slice(0, wanted);
}

/** Contract addresses of all tokens that Axelar connects to Stellar. */
async function onAxelar() {
  const all = await json('https://api.axelarscan.io/api/getITSAssets');
  return (Array.isArray(all) ? all : all.data).flatMap((t) => Object.entries(t.chains ?? {})
    .filter(([name]) => name === 'stellar').map(([, c]) => c.tokenAddress)).filter(Boolean);
}

const started = await chain.latest();
const [rated, axelar] = await Promise.all([bestRated(), onAxelar()]);
const classic = rated.map((a) => /^([A-Za-z0-9]{1,12})-(G[A-Z2-7]{55})/.exec(a)).filter(Boolean)
  .map(([, code, issuer]) => ({ code, issuer, contract: new Asset(code, issuer).contractId(chain.network.passphrase) }));
const issuers = await accounts(chain, classic.map((a) => a.issuer));
const tokens = await instances(chain, classic.map((a) => a.contract));
for (const a of classic) {
  const account = issuers.get(a.issuer);
  const { fewest = null } = account ? reach(account) : {};
  a.issuerIs = !account ? 'deleted' : fewest === Infinity ? 'locked' : fewest === 1 ? 'one key' : 'several keys';
  const token = tokens.get(a.contract);
  a.admin = token && (setting(token, 'Admin') ?? null);
}

const full = [...new Set([
  ...axelar,
  ...rated.filter((a) => StrKey.isValidContract(a)),
  ...classic.filter((a) => a.admin?.startsWith('C') || a.issuerIs === 'locked' || a.issuerIs === 'deleted')
    .map((a) => `${a.code}:${a.issuer}`),
])];
console.log(`${classic.length} classic assets, ${full.length} need the full check`);
const results = [];
const failed = [];
const queue = [...full];
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  while (queue.length) {
    const asset = queue.shift();
    const start = Date.now();
    try {
      results.push(await check(chain, asset));
    } catch (error) {
      if (!error.message.startsWith('Lumens')) failed.push({ asset, reason: error.message.slice(0, 200) });
    }
    console.log(`${full.length - queue.length}/${full.length} ${asset.slice(0, 20)} ${Date.now() - start} ms`);
  }
}));

const tally = (list, name) => list.reduce((all, item) => {
  const key = name(item);
  return { ...all, [key]: (all[key] ?? 0) + 1 };
}, {});
const byName = new Map(results.map((r) => [r.asset, r]));
const locked = classic.filter((a) => a.issuerIs === 'locked').map((a) => byName.get(`${a.code}:${a.issuer}`)).filter(Boolean);
const has = (r, id, ...states) => r.paths.some((p) => p.id === id && states.includes(p.state));
const viaBridge = results.filter((r) => r.paths.some((p) => /LayerZero|Axelar/.test(p.name)));
const survey = {
  method: 'tools/survey.mjs, read only',
  day: new Date().toISOString().slice(0, 10),
  ledger: started.sequence,
  assets: { rated: rated.length, classic: classic.length, contractOnly: rated.filter((a) => StrKey.isValidContract(a)).length },
  classicIssuer: tally(classic, (a) => a.issuerIs),
  tokenContract: tally(classic, (a) => (!a.admin ? 'not live' : a.admin === a.issuer ? 'admin is the issuer'
    : a.admin.startsWith('G') ? 'admin is another account' : 'admin is a contract')),
  lockedIssuers: {
    checked: locked.length,
    openOffer: locked.filter((r) => has(r, 'open-offer', 'capped')).length,
    allowance: locked.filter((r) => has(r, 'allowance', 'capped')).length,
    allowanceNotVisible: locked.filter((r) => has(r, 'allowance', 'unknown')).length,
    approvedTransaction: locked.filter((r) => has(r, 'approved-transaction', 'unknown')).length,
    secretOrMessage: locked.filter((r) => has(r, 'secret-word', 'open') || has(r, 'signed-message', 'open')).length,
    otherAccountIsAdmin: locked.filter((r) => has(r, 'admin', 'open')).length,
    contractIsAdmin: locked.filter((r) => r.admin?.startsWith('C')).length,
    everythingClosed: locked.filter((r) => r.paths.every((p) => p.state === 'closed')).length,
  },
  bridged: viaBridge.map((r) => ({
    asset: r.asset,
    code: r.code,
    supply: r.supply,
    decimals: r.decimals,
    paths: r.paths.filter((p) => p.state !== 'closed')
      .map(({ id, name, state, text, most, share }) => ({ id, name, state, text, most, share })),
  })),
  leftovers: locked.filter((r) => r.paths.some((p) => p.state !== 'closed' && p.id !== 'allowance') || has(r, 'allowance', 'capped'))
    .map((r) => ({ asset: r.asset, paths: r.paths.filter((p) => p.state !== 'closed').map((p) => `${p.id}: ${p.state}`) })),
  failed,
};
writeFileSync(new URL('../deployments/mainnet-survey.json', import.meta.url),
  `${JSON.stringify(survey, (_, v) => (typeof v === 'bigint' ? String(v) : v), 2)}\n`);
await import('./survey-report.mjs');
console.log(JSON.stringify({ ...survey, bridged: survey.bridged.length, leftovers: survey.leftovers.length }, null, 2));
