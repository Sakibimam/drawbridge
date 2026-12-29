// "How many ways can someone print your token, and how much before anything
// stops them?" Reads only. Works for classic assets and for contract tokens.
import { StrKey } from '@stellar/stellar-sdk';

import { ask, instances, interfaceOf } from './contracts.mjs';
import { contractPaths, duration } from './behind.mjs';
import { issuerPaths, parseAsset, readIssuer, short } from './issuer.mjs';
import { accounts, whoSigns } from './signing.mjs';

/** Worst first. */
export const STATES = {
  open: 'No limit',
  capped: 'Up to a limit',
  unknown: 'We cannot tell',
  delayed: 'Only after a wait',
  closed: 'Closed',
};

export async function check(chain, text) {
  const id = text.trim();
  if (StrKey.isValidContract(id)) {
    const instance = (await instances(chain, [id])).get(id);
    if (!instance) throw new Error('There is no live contract with that address');
    if (!instance.isAsset) {
      const behind = await tokenBehind(chain, id, instance);
      return behind ? check(chain, behind) : checkToken(chain, id);
    }
    const name = await ask(chain, id, 'name');
    if (name === 'native') throw new Error('Lumens have no issuer. Nobody can print them');
    return checkAsset(chain, parseAsset(name));
  }
  return checkAsset(chain, parseAsset(id));
}

/**
 * People may paste a bridge or an admin contract instead of the token. Those
 * answer some token questions too, and would hide what the issuer can do.
 */
async function tokenBehind(chain, id, instance) {
  const { functions } = await interfaceOf(chain, id, instance.hash);
  const real = functions.has('in_control') ? (await ask(chain, id, 'config'))?.token
    : functions.has('underlying_sac') ? await ask(chain, id, 'underlying_sac')
      : functions.has('lz_receive') && functions.has('token') ? await ask(chain, id, 'token') : undefined;
  return StrKey.isValidContract(real ?? '') && real !== id ? real : undefined;
}

async function checkToken(chain, id) {
  const [code, decimals, supply] = await Promise.all(['symbol', 'decimals', 'total_supply'].map((f) => ask(chain, id, f)));
  if (decimals === undefined) throw new Error('That contract is not a token');
  const ctx = { code: code ?? short(id), decimals };
  return finish({ asset: id, code: ctx.code, contract: id, decimals, supply, admin: id, paths: await contractPaths(chain, id, ctx) });
}

async function checkAsset(chain, asset) {
  const issuer = asset.getIssuer();
  const contract = asset.contractId(chain.network.passphrase);
  const ctx = { code: asset.code, decimals: 7 };
  const [facts, admin, supply] = await Promise.all([
    readIssuer(chain, asset), adminOf(chain, contract), supplyOf(chain, asset),
  ]);
  if (!facts.account && !facts.offers.length && supply === undefined && !admin) {
    throw new Error('Nobody has issued an asset with that name');
  }
  const paths = issuerPaths(facts, asset.code);
  paths.push(...await adminPaths(chain, admin, issuer, facts, ctx));
  return finish({ asset: asset.toString(), code: asset.code, contract, decimals: 7, supply, admin: admin ?? issuer, issuer, paths });
}

/** Also works for an archived contract, because asking wakes it up in the simulation. */
const adminOf = (chain, contract) => ask(chain, contract, 'admin');

async function adminPaths(chain, admin, issuer, facts, ctx) {
  const base = { id: 'admin', name: 'The token contract\'s admin' };
  if (!admin || admin === issuer) {
    const can = !facts.account || whoSigns(facts.account);
    return [{
      ...base,
      state: can ? 'open' : 'closed',
      text: `${admin ? 'The admin is the issuer itself' : 'The token contract is not used yet. Its first admin would be the issuer'}, ${can ? 'so the same keys can print there.' : 'and the issuer is locked.'}`,
    }];
  }
  if (admin.startsWith('G')) {
    const account = (await accounts(chain, [admin])).get(admin);
    const who = account && whoSigns(account);
    return [{
      ...base,
      state: !account || who ? 'open' : 'closed',
      text: !account ? 'The admin account was deleted. Its first key can bring it back and print.'
        : who ? `The admin is another account, ${short(admin)}. There, ${who} can print any amount.`
          : `The admin is ${short(admin)}, and nobody can sign for it.`,
      who: admin,
    }];
  }
  return contractPaths(chain, admin, ctx);
}

async function supplyOf(chain, asset) {
  const { records } = await chain.patiently(() => chain.horizon.assets().forCode(asset.code).forIssuer(asset.getIssuer()).call());
  if (!records.length) return undefined;
  const r = records[0];
  return [r.balances.authorized, r.balances.authorized_to_maintain_liabilities, r.balances.unauthorized,
    r.claimable_balances_amount, r.liquidity_pools_amount, r.contracts_amount]
    .reduce((sum, v) => sum + BigInt((v ?? '0').replace('.', '')), 0n);
}

function finish(result) {
  const order = Object.keys(STATES);
  const paths = result.paths
    .map((path) => ({ ...path, share: shareOf(path, result.supply) }))
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  const count = (state) => paths.filter((p) => p.state === state).length;
  return { ...result, paths, counts: Object.fromEntries(order.map((s) => [s, count(s)])) };
}

/** What a capped path is, compared with everything that exists. */
function shareOf({ state, most }, supply) {
  if (state !== 'capped' || !most?.amount || !supply) return undefined;
  const times = Number(most.amount) / Number(supply);
  const per = most.seconds ? ` per ${duration(most.seconds)}` : '';
  if (times >= 1.5) return `${times >= 100 ? Math.round(times).toLocaleString('en-US') : Number(times.toPrecision(2))} times everything that exists${per}`;
  const percent = times * 100;
  return `${percent >= 1 ? Math.round(percent) : percent < 0.01 ? 'under 0.01' : Number(percent.toPrecision(1))}% of everything that exists${per}`;
}

export function headline({ code, counts }) {
  const known = counts.open + counts.capped + counts.delayed;
  const more = counts.unknown ? ` ${counts.unknown} more ${counts.unknown === 1 ? 'is' : 'are'} possible, but we cannot tell.` : '';
  if (!known) return `${counts.unknown ? 'We found no way' : 'There is no way'} to print ${code}.${more}`;
  const ways = `${known} ${known === 1 ? 'way' : 'ways'} to print ${code}`;
  const free = counts.open === 0 ? `${known === 1 ? 'It' : 'Each'} has a limit or a wait.`
    : counts.open === known ? (known === 1 ? 'It has no limit.' : 'None has a limit.')
      : `${counts.open} ${counts.open === 1 ? 'has' : 'have'} no limit.`;
  return `${ways}. ${free}${more}`;
}
