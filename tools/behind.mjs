// What a contract that may create units can do: who makes it print, how much
// before a limit stops it, and who can change its rules.
//
// Contracts are recognised by their functions and by the settings they store.
// Anybody can copy those functions, so what a contract says about its own limits
// only counts if its code is on the list in known.mjs.
import { xdr } from '@stellar/stellar-sdk';
import { arg, units } from './chain.mjs';
import {
  MOST_MEMBERS, ask, entriesOf, hex, instances, interfaceOf, list, members, setting, symbol, whoCan,
} from './contracts.mjs';
import { short } from './issuer.mjs';
import { FOUNDRY, KNOWN } from './known.mjs';
import { accounts, power } from './signing.mjs';

const AXELAR = {
  mainnet: { service: 'CBDBMIOFHGWUFRYH3D3STI2DHBOWGDDBCRKQEUB4RGQEBVG74SEED6C6', list: 'https://api.axelarscan.io/api/getITSAssets' },
  testnet: { service: 'CC7LAC4S7KAPIM26WKWFSOXWLNLSG7EXTC2EVY2H2UPKSTX3Z2A7M5YP', list: 'https://testnet.api.axelarscan.io/api/getITSAssets' },
};
/** Axelar counts per fixed period of six hours. */
const AXELAR_PERIOD = 6 * 3600;
/**
 * Bridges cannot list their connected chains, so each possible id is looked up.
 * The ranges cover every id in https://metadata.layerzero-api.com/v1/metadata on
 * 29 Dec 2026, with room for new ones.
 */
const range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
/** The endpoint of the five bridges in known.mjs. We know no official one on testnet. */
const LAYERZERO_ENDPOINT = { mainnet: 'CCQLLRE5JBAWYCW3KTWOIWLMFDUOKROQVZNSALQMGOSXNW3ERUOWTZGK' };
const LAYERZERO_CHAINS = { mainnet: [...range(30_000, 31_000), 33_002], testnet: [...range(40_000, 41_000), 43_002] };
const NO_LIMIT = 'open';

export function duration(seconds) {
  const s = Number(seconds);
  const fits = [[86_400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']].find(([size]) => s >= size * 0.98) ?? [1, 'second'];
  const count = Math.round(s / fits[0]);
  return count === 1 ? fits[1] : `${count} ${fits[1]}s`;
}

const HACKED = {
  id: 'minter',
  name: 'The bridge',
  state: 'open',
  text: 'A message from another chain prints new coins. No limit is set. This demo bridge is hacked: it believes anybody.',
};

/** All paths that lead through the contract `id`. */
export async function contractPaths(chain, id, ctx) {
  const instance = (await instances(chain, [id])).get(id);
  if (!instance) {
    return [{ id: 'admin', name: 'A contract that is asleep', state: 'unknown', text: `${short(id)} is in charge, but the network has archived it. It can be woken up again.` }];
  }
  const face = await interfaceOf(chain, id, instance.hash);
  const has = (...names) => names.every((name) => face.functions.has(name));
  const me = { chain, id, instance, face, has, ctx };
  const newCode = instance.borrowed ? borrowing(me) : face.replaceable ? replacing(me) : null;
  newCode?.catch(() => {}); // handled below, after the slower part

  let paths;
  if (has('in_control', 'room', 'bridges')) paths = await drawbridge(me);
  else if (has('request_mint', 'vote_recovery', 'minter_room')) paths = [ceiling(me)];
  else if (KNOWN[instance.hash] === 'Demo bridge') paths = [{ ...HACKED, who: id }];
  else if (has('underlying_sac', 'get_existing_roles')) paths = await roleManager(me);
  else if (has('get_all_sc_addresses', 'get_supply_controller_config')) paths = await quotaManager(me);
  else if (has('get_minter_allow_asset', 'swap_mint')) paths = await circle(me);
  else if (has('get_minters', 'mint_from')) paths = await minterList(me, await ask(chain, id, 'get_minters'));
  else if (has('is_minter', 'token_id', 'add_minter')) {
    paths = await minterList(me, instance.settings.filter(([key]) => Array.isArray(key) && key[0] === 'Minter').map(([key]) => key[1]));
  } else paths = [unreadable(me)];

  if (newCode) paths.push(await newCode);
  if (!KNOWN[instance.hash]) return paths.map((path) => doubt(path));
  return KNOWN[instance.hash] === 'Drawbridge' && !await isMade(chain, id)
    ? paths.map((path) => doubt(path, 'It has the code of Drawbridge, but Drawbridge\'s foundry did not create it. So somebody could have hidden other settings in it before.')) : paths;
}

/** Whether a Drawbridge had its code from the start. See contracts/foundry. */
export async function isMade(chain, id) {
  const foundry = FOUNDRY[chain.network.name];
  return Boolean(foundry && await ask(chain, foundry, 'made', arg.address(id)));
}

/**
 * Good news from code that we do not know does not count. Bad news about new code
 * does not either, because the function that we looked at can be a decoy.
 */
function doubt(path, reason = DOUBT) {
  if (path.sure) return path;
  const { most, ...rest } = path;
  const state = path.state === 'open' && path.id !== 'replaced-code' ? 'open' : 'unknown';
  return { ...rest, state, text: path.text.endsWith(reason) ? path.text : `${path.text} ${reason}` };
}
const DOUBT = 'The contract says this about itself, and we do not know its code.';

/** An address as a person would describe it, and whether it can act at all. */
async function whoIs(chain, address) {
  if (!address) return { text: 'someone we could not find', state: 'unknown' };
  if (address.startsWith('C')) return { text: `the contract ${short(address)}`, state: 'unknown' };
  const account = (await accounts(chain, [address])).get(address);
  if (!account) return { text: `the deleted account ${short(address)}, which its first key can bring back`, state: 'open' };
  const { state, text } = power(account);
  return { text: `${short(address)}, ${text}`, state };
}

/** Several addresses of which each one is enough. The most dangerous one is named. */
async function whoAre(chain, addresses) {
  const order = ['open', 'unknown', 'closed'];
  const all = (await Promise.all(addresses.map(async (who) => ({ who, ...await whoIs(chain, who) }))))
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  if (!all.length) return whoIs(chain);
  const others = all.slice(1).filter((a) => a.state !== 'closed').length;
  // A contract cannot prove who has no right. So people who cannot act are never
  // a reason to say "closed".
  if (all[0].state === 'closed') return { ...all[0], state: 'unknown', text: `${all[0].text}, and maybe by somebody that we did not find` };
  return { ...all[0], text: `${all[0].text}${others ? `, or by ${others === 1 ? 'one other' : `${others} others`}` : ''}` };
}

const MOST_CANDIDATES = 40;
/** Settings that answer the same as a getter, so it needs no question. */
const NAMED_BY = { owner: 'Owner', get_owner: 'Owner', admin: 'Admin', get_admin: 'Admin' };
/** Every address that the contract itself names as being in charge of something. */
async function candidates({ chain, id, instance, has }) {
  const getters = ['get_admin', 'owner', 'get_owner', 'admin', 'administrator', 'get_administrator', 'operator',
    'get_minter_asset_controller'].filter((n) => has(n) && !setting(instance, NAMED_BY[n]));
  const existing = has('get_existing_roles') ? await ask(chain, id, 'get_existing_roles') ?? [] : [];
  // Contracts that can list their roles need no guessing.
  const roles = existing.length ? existing
    : has('get_role_member_count') && !has('get_existing_roles') ? ['UPGRADER_ROLE', 'upgrader', 'UPGRADER', 'SC_MGR'] : [];
  const named = [
    ...await Promise.all(getters.map((name) => ask(chain, id, name))),
    ...(await Promise.all(roles.map((role) => members(chain, id, role)))).flat(),
    ...instance.settings.map(([, value]) => value),
  ];
  return [...new Set(named.filter((v) => typeof v === 'string' && /^[GC][A-Z2-7]{55}$/.test(v)))].slice(0, MOST_CANDIDATES);
}

/** Holders of the role that gives out `role`, and of the role that gives out that one, and so on. */
async function givers({ chain, id, has }, role) {
  const found = [];
  const seen = new Set();
  for (let next = role; has('get_role_admin') && seen.size < 10;) {
    next = await ask(chain, id, 'get_role_admin', symbol(next));
    if (!next || seen.has(next)) break;
    seen.add(next);
    found.push(...await members(chain, id, next));
  }
  return found;
}

/** Somebody who was offered the contract and only has to accept. */
async function heirs({ chain, id, has }) {
  const getters = ['pending_owner', 'get_pending_owner', 'get_pending_admin'].filter((n) => has(n));
  return (await Promise.all(getters.map((name) => ask(chain, id, name)))).filter((v) => typeof v === 'string');
}

/**
 * Everybody who can make one of these calls, who holds one of the roles in `needs`,
 * or who can give themselves a role in `needs` or `gives`. `calls` holds [function, arguments for somebody]. The arguments change nothing,
 * so a simulation can only be refused because of who asks.
 */
async function whoDecides(me, calls, { needs = [], gives = [] } = {}) {
  const { chain, id, face } = me;
  const roles = [...needs, ...gives];
  me.candidates ??= candidates(me);
  me.heirs ??= heirs(me);
  const all = await me.candidates;
  const grant = face.functions.get('grant_role');
  const grants = !grant ? [] : roles.map((role) => ['grant_role',
    (who) => grant.map((input) => (/role/.test(input) ? symbol(role) : arg.address(who)))]);
  const found = await Promise.all([
    ...needs.map((role) => members(chain, id, role)),
    ...[...calls.filter(([name]) => face.functions.has(name)), ...grants].map(([name, args]) => whoCan(chain, id, name, args, all)),
    ...roles.map((role) => givers(me, role)),
    me.heirs,
  ]);
  return whoAre(chain, [...new Set(found.flat())]);
}

/** The call that installs the code that a contract already runs. */
function sameCode({ face, instance }) {
  const name = ['upgrade', 'upgrade_contract', 'update_code'].find((n) => face.functions.has(n));
  const inputs = name ? face.functions.get(name) : [];
  if (inputs.filter((i) => /hash|wasm/.test(i)).length !== 1 || inputs.length > 2) return [];
  const same = arg.bytes(Uint8Array.from(instance.hash.match(/../g), (pair) => parseInt(pair, 16)));
  return [[name, (who) => inputs.map((i) => (/hash|wasm/.test(i) ? same : arg.address(who)))]];
}

async function replacing(me) {
  const { who, text, state } = await whoDecides(me, sameCode(me), { needs: ['UPGRADER_ROLE'] });
  return {
    id: 'replaced-code',
    name: 'New code for that contract',
    state,
    text: `The code can be replaced, and new code can print anything. ${who ? `That takes ${text}.` : 'We could not find out who can do it.'}`,
    who,
  };
}

const borrowing = async () => ({
  id: 'replaced-code',
  name: 'New code for that contract',
  state: 'unknown',
  sure: true,
  text: 'Its code is borrowed from a name that another contract keeps. Whoever runs that contract can put new code behind the name, and new code can print anything.',
});

function unreadable({ id, face }) {
  const printers = [...face.functions.keys()].filter((n) => /mint|issue|harvest|distribute|deposit/i.test(n) && !/^(get|is|has|max|preview|set)_/.test(n));
  return {
    id: 'admin',
    name: 'A contract with its own rules',
    state: 'unknown',
    sure: true,
    text: `${short(id)} is in charge. We do not know this kind of contract, so its own rules decide who prints and how much.${printers.length ? ` Look at: ${printers.slice(0, 5).join(', ')}.` : ''}`,
  };
}

// ---- Admin contracts ---------------------------------------------------------

/** LayerZero's role manager and contracts with the same functions. */
async function roleManager(me) {
  const { chain, id } = me;
  const [minters, count, appointing, leaving] = await Promise.all([
    members(chain, id, 'MINTER_ROLE'),
    ask(chain, id, 'get_role_member_count', symbol('MINTER_ROLE')),
    whoDecides(me, [], { gives: ['MINTER_ROLE'] }),
    handingOver(me),
  ]);
  const paths = (await Promise.all(minters.map((minter) => minterPaths(me, minter)))).flat();
  if (count > MOST_MEMBERS) paths.push({ id: 'minter', name: 'More minters', state: 'unknown', text: `We read ${MOST_MEMBERS} of ${count} minters.` });
  return [...paths, appoint(appointing), leaving];
}

/** Whoever can name another admin of the asset can name themselves, and print. */
async function handingOver(me) {
  const inputs = me.face.functions.get('set_admin') ?? [];
  const { who, text, state } = await whoDecides(me, [
    ['set_admin', (by) => inputs.map((i) => arg.address(/new/.test(i) ? me.id : by))],
  ], { needs: ['ADMIN_MANAGER_ROLE'] });
  return {
    id: 'hand-over', name: 'Handing the token to a new admin', state, text: `A new admin can print anything. It is chosen by ${text}.`, who,
  };
}

const appoint = ({ who, text, state }) => ({
  id: 'new-minter', name: 'Adding another minter', state, text: `New minters are chosen by ${text}.`, who,
});

/** Paxos gives each minter a bucket that fills up again. */
async function quotaManager(me) {
  const { chain, id, ctx } = me;
  const minters = await ask(chain, id, 'get_all_sc_addresses') ?? [];
  const paths = await Promise.all(minters.map(async (minter) => {
    const [bucket, targets, anywhere] = await ask(chain, id, 'get_supply_controller_config', arg.address(minter));
    const most = {
      amount: bucket.capacity,
      refills: true,
      seconds: bucket.refill_per_second > 0n ? bucket.capacity / bucket.refill_per_second : undefined,
    };
    const where = anywhere ? '' : ` Only to ${targets.length === 1 ? 'one approved address' : `${targets.length} approved addresses`}.`;
    return (await minterPaths(me, minter)).map((path) => {
      if (path.id !== 'minter') return path;
      const tighter = path.most && rate(path.most) <= rate(most) ? path.most : most;
      return {
        ...path,
        state: 'capped',
        most: tighter,
        text: `${path.text.replace('can print any amount.', 'can print.')} Its quota at the token is ${units(most.amount, ctx.decimals)} at once${most.seconds ? `, and it refills within ${duration(most.seconds).replace(/^(?=[a-z])/, 'one ')}` : ''}.${where}`,
      };
    });
  }));
  // Writing the limits that are set already changes nothing.
  const [first] = minters;
  const config = first && await ask(chain, id, 'get_supply_controller_config', arg.address(first));
  const [boss, leaving] = await Promise.all([
    whoDecides(me, config ? [['update_limit_config', (who) => [arg.address(who), arg.address(first),
      arg.i128(config[0].capacity), arg.i128(config[0].refill_per_second)]]] : [], { needs: ['SC_MGR'] }),
    handingOver(me),
  ]);
  return [...paths.flat(), { ...appoint(boss), text: `New minters and higher quotas are up to ${boss.text}.` }, leaving];
}
const rate = ({ amount, seconds = 86_400 }) => Number(amount) / Number(seconds);

/** Circle gives each minter a quota token and takes it back as it prints. */
async function circle(me) {
  const { chain, id, instance, ctx } = me;
  const minters = instance.settings.filter(([key]) => Array.isArray(key) && key[0] === 'Minters');
  const paths = await Promise.all(minters.map(async ([[, minter], quota]) => {
    const left = await ask(chain, quota, 'balance', arg.address(minter)) ?? 0n;
    // Only the network's own token contract is sure to tell the truth here.
    const real = (await instances(chain, [quota])).get(quota)?.isAsset;
    return {
      id: 'minter',
      name: 'A minter with a quota',
      state: real ? 'capped' : 'unknown',
      most: real ? { amount: left } : undefined,
      text: `${short(minter)} can create ${units(left, ctx.decimals)} ${ctx.code} more. Then somebody has to refill its quota.${real ? '' : ' That number comes from a contract that we do not know.'}`,
      who: minter,
    };
  }));
  const quotas = await Promise.all([...new Set(minters.map(([, quota]) => quota))].map((quota) => refilling(chain, quota)));
  const controller = await ask(chain, id, 'get_minter_asset_controller');
  // The owner can name another controller, so both can end up choosing.
  const [first, second] = await Promise.all([
    controller ? [controller] : minters.length ? whoCan(chain, id, 'configure_minter',
      () => [arg.address(minters[0][0][1]), arg.address(minters[0][1])], [chain.reader]) : [],
    controller ? whoCan(chain, id, 'update_minter_asset_controller', () => [arg.address(controller)], [chain.reader]) : [],
  ]);
  return [...paths, ...quotas, appoint(await whoAre(chain, [...new Set([...first, ...second, ...await heirs(me)])]))];
}

/** Circle's quota is a token of its own. Whoever issues it can refill a minter. */
async function refilling(chain, quota) {
  const base = { id: 'quota', name: 'Refilling a minter\'s quota', who: quota };
  if (!(await instances(chain, [quota])).get(quota)?.isAsset) {
    return { ...base, state: 'unknown', text: 'The quota is counted by a contract that we do not know.' };
  }
  const [name, admin] = await Promise.all([ask(chain, quota, 'name'), ask(chain, quota, 'admin')]);
  const [code, issuer] = name.split(':');
  const { who, text, state } = await whoAre(chain, [...new Set([issuer, admin])]);
  return { ...base, state, text: `The quota is a token itself, ${code}. More of it can be made by ${text}.`, who };
}

/** Tokens that keep their own list of minters, such as Axelar's and Solv's. */
async function minterList(me, minters) {
  const { chain, id, has } = me;
  if (!minters) return [unreadable(me)];
  const paths = (await Promise.all(minters.map((minter) => minterPaths(me, minter)))).flat();
  if (!minters.length) paths.push({ id: 'minter', name: 'A minter', state: 'closed', text: 'The list of minters is empty.' });
  const boss = has('get_minter_manager') ? await ask(chain, id, 'get_minter_manager') : await ask(chain, id, 'owner');
  const service = AXELAR[chain.network.name].service;
  paths.push(boss === service
    ? { id: 'new-minter', name: 'Adding another minter', state: 'unknown', text: 'Axelar\'s token service chooses the minters.', who: boss }
    : appoint(await whoAre(chain, boss ? [boss] : [])));
  return paths;
}

async function drawbridge(me) {
  const { chain, id, ctx } = me;
  const [bridges, config, inControl] = await Promise.all([
    ask(chain, id, 'bridges'), ask(chain, id, 'config'), ask(chain, id, 'in_control'),
  ]);
  if (!inControl) return [{ id: 'admin', name: 'Drawbridge', state: 'unknown', text: 'This Drawbridge is not the admin of the asset yet.' }];
  if (config?.token !== ctx.contract) return [{ id: 'admin', name: 'Drawbridge', state: 'unknown', text: 'This Drawbridge was made for another asset.' }];
  const paths = await Promise.all(bridges.map(async (bridge) => {
    const room = await ask(chain, id, 'room', arg.address(bridge));
    const name = (await kindOf(chain, bridge)).name;
    return room.limit === 0n
      ? { id: 'minter', name, state: 'closed', text: 'Paused at Drawbridge. Everything it sends is held.', who: bridge }
      : {
        id: 'minter',
        name,
        state: 'capped',
        most: { amount: room.limit, seconds: config.window },
        text: `Drawbridge lets ${units(room.limit, ctx.decimals)} ${ctx.code} per ${duration(config.window)} through. More than that is held.`,
        who: bridge,
      };
  }));
  const [who, pending, watching] = await Promise.all([
    whoIs(chain, config.owner), waiting(me), awake(chain, config.guardians),
  ]);
  const owner = config.owner.startsWith('C') ? `${who.text}, if it can do that,` : `${who.text},`;
  return [...paths, ...pending, {
    id: 'new-minter',
    name: 'Adding another minter',
    state: 'delayed',
    text: `The owner, ${owner} can propose it, raise a limit or let a held mint pass. Each of these waits ${duration(config.wait).replace(/^(?=[a-z])/, 'one ')} in public, and ${watching ? `any of ${watching} guardians can stop it` : 'none of its guardians can act, so nobody can stop it'}. The owner can also ask to replace the guardians${watching ? ', which most of them together can stop' : ''}.`,
    who: config.owner,
  }];
}

/** How many guardians can sign, as far as we can see. */
async function awake(chain, guardians) {
  const found = await accounts(chain, guardians.filter((g) => g.startsWith('G')));
  return guardians.filter((g) => g.startsWith('C') || (found.has(g) && power(found.get(g)).state !== 'closed')).length;
}

const MOST_HOLDS = 4000;
const MOST_MISSING = 100;
const clock = (seconds) => new Date(Number(seconds) * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

/** What the owner has started already: approved mints and proposed changes. */
async function waiting({ chain, id, instance, ctx }) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const [holds, proposals] = await Promise.all(['held_count', 'proposal_count'].map((name) => ask(chain, id, name)));
  // Proposals up to this one are dead.
  const proposed = proposals - (setting(instance, 'Void') ?? 0);
  const read = async (name, last, count) => (await entriesOf(chain, id,
    Array.from({ length: Math.min(count, MOST_HOLDS) }, (_, i) => list(symbol(name), arg.u32(last - i)))))
    .map(([[, number], value]) => ({ number, ...value }));
  const [stored, changes] = await Promise.all([read('Hold', holds, holds), read('Proposal', proposals, proposed)]);
  const paths = [];
  // The network puts entries to sleep that nobody touched for a month.
  if (holds > MOST_HOLDS || stored.length < Math.min(holds, MOST_HOLDS)) {
    paths.push({ id: 'waiting', name: 'Older held mints', state: 'unknown', text: `We could read ${stored.length} of ${holds} held mints. The owner may have approved one of the others.` });
  }
  if (proposed > MOST_HOLDS) {
    paths.push({ id: 'proposal', name: 'Older changes that the owner proposed', state: 'unknown', text: `We only read the last ${MOST_HOLDS} of ${proposed}. One of the others may hand over the asset.` });
  }
  const approved = stored.filter((hold) => hold.state[0] === 'Approved');
  // One that is missing was applied, or the server left it out. The contract knows.
  const there = new Set(changes.map((change) => change.number));
  const missing = Array.from({ length: Math.min(proposed, MOST_HOLDS) }, (_, i) => proposals - i).filter((number) => !there.has(number));
  if (missing.length > MOST_MISSING) {
    paths.push({ id: 'proposal', name: 'Older changes that the owner proposed', state: 'unknown', text: `The server did not show ${missing.length} of them. Most were probably applied, but one may hand over the asset.` });
  }
  const alive = [...changes.filter((change) => change.expires_at >= now), ...missing.slice(0, MOST_MISSING).map((number) => ({ number }))];
  await Promise.all([
    ...approved.map(async ({ number, amount, to }) => {
      const [state, from] = await ask(chain, id, 'outlook', arg.u32(number)) ?? [];
      if (state !== 'From') return;
      paths.push({
        id: 'approved-mint',
        name: 'A large mint that the owner approved',
        state: from > now ? 'delayed' : 'capped',
        most: { amount },
        text: `${units(amount, ctx.decimals)} ${ctx.code} for ${short(to)}. ${from > now ? `It can be created from ${clock(from)}, unless a guardian cancels it.` : 'Anybody can create it now.'}`,
      });
    }),
    ...alive.map(async ({ number }) => {
      const proposal = await ask(chain, id, 'proposal', arg.u32(number));
      if (proposal === undefined) paths.push({ id: 'proposal', name: 'A change that the owner proposed', state: 'unknown', text: `Proposal ${number} could not be read.` });
      if (!proposal || proposal.expires_at < now) return;
      const [kind, ...values] = proposal.change;
      const what = {
        Limit: () => `The limit of ${short(values[0])} becomes ${units(values[1], ctx.decimals)} ${ctx.code}.`,
        Owner: () => `${short(values[0])} becomes the owner.`,
        Guardians: () => 'All guardians are replaced.',
        HandOver: () => `${short(values[0])} becomes the admin, and Drawbridge protects nothing any more.`,
      }[kind]();
      const ready = proposal.ready_at <= now;
      paths.push({
        id: 'proposal',
        name: 'A change that the owner proposed',
        state: ready ? 'open' : 'delayed',
        text: `${what} ${ready ? 'It can be applied now.' : `It can be applied from ${clock(proposal.ready_at)}, unless guardians object.`}`,
      });
    }),
  ]);
  return paths;
}

const ceiling = ({ id }) => ({
  id: 'admin',
  name: 'A contract with its own rules',
  state: 'unknown',
  text: `${short(id)} has the functions of Ceiling, which limits each minter and lets guardians stop larger mints. Its own page shows the limits.`,
});

// ---- Bridges ----------------------------------------------------------------

/** What kind of thing a minter is. */
async function kindOf(chain, minter) {
  if (minter.startsWith('G')) return { kind: 'account', name: 'An account that may print' };
  const instance = (await instances(chain, [minter])).get(minter);
  if (!instance || instance.isAsset) return { kind: 'unknown', name: 'A contract that may print' };
  const face = await interfaceOf(chain, minter, instance.hash);
  if (face.functions.has('lz_receive') && face.functions.has('peer')) {
    return { kind: 'layerzero', name: 'A LayerZero bridge', known: Boolean(KNOWN[instance.hash]) };
  }
  if (KNOWN[instance.hash] === 'Demo bridge') return { kind: 'demo', name: 'The bridge' };
  if (setting(instance, 'Interfaces_Owner') === AXELAR[chain.network.name].service) {
    return { kind: 'axelar', name: 'An Axelar bridge' };
  }
  return { kind: 'unknown', name: 'A contract that may print' };
}

async function minterPaths({ chain, id: manager, ctx }, minter) {
  const kind = await kindOf(chain, minter);
  const base = { id: 'minter', name: kind.name, who: minter };
  if (kind.kind === 'account') {
    const who = await whoIs(chain, minter);
    return [{ ...base, state: who.state, text: `${capital(who.text)}, can print any amount.` }];
  }
  if (kind.kind === 'layerzero') {
    const paths = await Promise.all([
      layerzero(chain, minter, ctx).then((path) => ({ ...base, ...path })), bridgeRules(chain, minter),
    ]);
    return kind.known ? paths : paths.map((path) => doubt(path));
  }
  if (kind.kind === 'axelar') {
    const path = { ...base, ...await axelar(chain, minter, manager, ctx) };
    return [path, ...await axelarRules(chain, path)];
  }
  return [{ ...base, state: 'unknown', text: `${short(minter)} is allowed to print. We do not know this kind of contract, so we cannot tell when it does.` }];
}
const capital = (text) => text[0].toUpperCase() + text.slice(1);

const rules = ({ who, text, state }, what) => ({
  id: 'bridge-rules', name: 'Changing the rules of the bridge', state, text: `${what} can be changed by ${text}.`, who,
});

/** A limit is worth as much as the person who can raise it. */
async function bridgeRules(chain, id) {
  const instance = (await instances(chain, [id])).get(id);
  const face = await interfaceOf(chain, id, instance.hash);
  const me = { chain, id, instance, face, has: (...names) => names.every((n) => face.functions.has(n)) };
  // A lane that no chain has, so the answer depends only on who asks.
  const boss = await whoDecides(me, [
    ['set_peer', (who) => [arg.u32(1), arg.bytes(new Uint8Array(32).fill(1)), arg.address(who)]],
    ...sameCode(me),
  ], { needs: ['RATE_LIMITER_MANAGER_ROLE', ...face.replaceable ? ['UPGRADER_ROLE'] : []] });
  return rules(boss, `Its limit${face.replaceable ? ', its code' : ''} and the chains that it believes`);
}

async function axelarRules(chain, { tokenId, most }) {
  const { service } = AXELAR[chain.network.name];
  const instance = (await instances(chain, [service])).get(service);
  const face = await interfaceOf(chain, service, instance.hash);
  const me = { chain, id: service, instance, face, has: (...names) => names.every((n) => face.functions.has(n)) };
  const token = tokenId && arg.bytes(Uint8Array.from(tokenId.match(/../g), (pair) => parseInt(pair, 16)));
  const same = most ? arg.i128(most.amount) : xdr.ScVal.scvVoid();
  const [limiter, coder] = await Promise.all([
    token ? whoDecides(me, [['set_flow_limit', (who) => [arg.address(who), token, same]]]) : undefined,
    whoDecides(me, sameCode(me)),
  ]);
  return [
    ...limiter ? [rules(limiter, 'Its limit')] : [],
    { ...rules(coder, 'The code of Axelar\'s token service'), id: 'replaced-code', name: 'New code for Axelar\'s service' },
  ];
}

/** One lane for each connected chain, and a limit for each lane if one is set. */
export async function layerzeroLanes(chain, bridge) {
  const peers = await entriesOf(chain, bridge, LAYERZERO_CHAINS[chain.network.name].map((e) => list(symbol('Peer'), arg.u32(e))));
  const limits = await entriesOf(chain, bridge,
    peers.map(([[, lane]]) => list(symbol('RateLimit'), list(symbol('Inbound')), arg.u32(lane))));
  const limitOf = new Map(limits.map(([[, , lane], value]) => [lane, value?.config]));
  return peers.map(([[, lane]]) => ({
    lane, limit: limitOf.get(lane)?.limit, seconds: limitOf.get(lane)?.window_seconds, net: limitOf.get(lane)?.mode?.[0] === 'Net',
  }));
}

async function layerzero(chain, bridge, ctx) {
  const lanes = await layerzeroLanes(chain, bridge);
  if (!lanes.length) return { state: 'unknown', text: 'We found no connected chain, but the bridge cannot list them, so one can be missing here.' };
  const from = lanes.length === 1 ? 'one other chain' : `${lanes.length} other chains`;
  const free = lanes.filter((l) => l.limit === undefined);
  if (free.length) {
    return {
      state: NO_LIMIT,
      lanes,
      text: `A message from ${from} prints new ${ctx.code}.${free.length === lanes.length ? ' No limit is set on Stellar.' : ` No limit is set for ${free.length} of them.`}`,
    };
  }
  // The limit drains all the time. All of it can go at once, and again later.
  const amount = lanes.reduce((sum, l) => sum + l.limit, 0n);
  // A bridge believes its endpoint, and anybody can build one.
  const endpoint = setting((await instances(chain, [bridge])).get(bridge), 'Endpoint');
  if (endpoint !== LAYERZERO_ENDPOINT[chain.network.name]) {
    return { state: 'unknown', lanes, text: `The bridge has a limit of ${units(amount, ctx.decimals)}, but it gets its messages from a contract that is not LayerZero's own. So there can be other ways into it.` };
  }
  const seconds = lanes.map((l) => l.seconds).reduce((a, b) => (b < a ? b : a));
  return {
    state: 'capped',
    lanes,
    most: { amount, seconds, refills: true },
    text: `A message from ${from} prints new ${ctx.code}. The bridge stops at ${units(amount, ctx.decimals)} at once, and that refills within ${duration(seconds).replace(/^(?=[a-z])/, 'one ')}.${lanes.some((l) => l.net) ? ' Coins that leave make more room.' : ''} A mint above that fails and has to be sent again.`,
  };
}

let axelarList;
async function axelar(chain, manager, token, ctx) {
  const { service, list: url } = AXELAR[chain.network.name];
  let tokenId = await ask(chain, token, 'token_id');
  if (!tokenId) {
    // The manager does not know its own token. Axelar's public list does, and
    // the network then has to agree with it.
    axelarList ??= fetch(url).then((answer) => answer.json()).catch(() => { axelarList = undefined; return []; });
    const all = await axelarList;
    const entry = (Array.isArray(all) ? all : all.data ?? []).find((t) => JSON.stringify(t.chains ?? {}).includes(manager));
    tokenId = entry && Uint8Array.from(entry.id.slice(2).match(/../g), (pair) => parseInt(pair, 16));
  }
  if (!tokenId || await ask(chain, service, 'deployed_token_manager', arg.bytes(tokenId)) !== manager) {
    return { state: 'unknown', text: `Axelar prints new ${ctx.code} when a message arrives. We could not find its limit.` };
  }
  const limit = await ask(chain, service, 'flow_limit', arg.bytes(tokenId));
  return limit === undefined || limit === null
    ? { state: NO_LIMIT, tokenId: hex(tokenId), text: `A message from another chain prints new ${ctx.code}. No limit is set on Stellar.` }
    : {
      state: 'capped',
      tokenId: hex(tokenId),
      most: { amount: limit, seconds: AXELAR_PERIOD },
      text: `A message from another chain prints new ${ctx.code}. Axelar stops at ${units(limit, ctx.decimals)} per 6 hours. Coins that leave make more room. A mint above that fails and has to be sent again.`,
    };
}
