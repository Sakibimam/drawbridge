// What a contract that may create units can do: who makes it print, how much
// before a limit stops it, and who can change its rules.
//
// Contracts are recognised by their functions and by the settings they store.
// Anybody can copy those functions, so what a contract says about its own limits
// only counts if its code is on the list in known.mjs.
import { arg, units } from './chain.mjs';
import {
  ask, entriesOf, hex, instances, interfaceOf, list, members, setting, symbol, whoCan,
} from './contracts.mjs';
import { short } from './issuer.mjs';
import { KNOWN } from './known.mjs';
import { accounts, whoSigns } from './signing.mjs';

const AXELAR = {
  mainnet: { service: 'CBDBMIOFHGWUFRYH3D3STI2DHBOWGDDBCRKQEUB4RGQEBVG74SEED6C6', list: 'https://api.axelarscan.io/api/getITSAssets' },
  testnet: { service: 'CC7LAC4S7KAPIM26WKWFSOXWLNLSG7EXTC2EVY2H2UPKSTX3Z2A7M5YP', list: 'https://testnet.api.axelarscan.io/api/getITSAssets' },
};
/** Axelar counts per fixed period of six hours. */
const AXELAR_PERIOD = 6 * 3600;
const LAYERZERO_CHAINS = { mainnet: [30_100, 30_500], testnet: [40_100, 40_600] };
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
  const newCode = face.replaceable ? replacing(me) : null;
  newCode?.catch(() => {}); // handled below, after the slower part

  let paths;
  if (has('in_control', 'room', 'bridges')) paths = await drawbridge(me);
  else if (has('request_mint', 'vote_recovery', 'minter_room')) paths = [ceiling(me)];
  else if (KNOWN[instance.hash] === 'Demo bridge') paths = [{ ...HACKED, who: id }];
  else if (has('underlying_sac', 'get_existing_roles')) paths = await roleManager(me);
  else if (has('get_all_sc_addresses', 'get_supply_controller_config')) paths = await quotaManager(me);
  else if (has('get_minter_allow_asset', 'swap_mint')) paths = await circle(me);
  else if (has('get_minters', 'mint_from')) paths = await minterList(me, await ask(chain, id, 'get_minters') ?? []);
  else if (has('is_minter', 'token_id', 'add_minter')) {
    paths = await minterList(me, instance.settings.filter(([key]) => Array.isArray(key) && key[0] === 'Minter').map(([key]) => key[1]));
  } else paths = [unreadable(me)];

  if (!KNOWN[instance.hash]) paths = paths.map(doubt);
  if (newCode) paths.push(await newCode);
  return paths;
}

/** Bad news from code that we do not know is kept. Good news is not. */
function doubt(path) {
  if (path.state === 'open' || path.state === 'unknown') return path;
  const { most, ...rest } = path;
  return { ...rest, state: 'unknown', text: `${path.text} The contract says this about itself, and we do not know its code.` };
}

/** An address as a person would describe it, and whether it can act at all. */
async function whoIs(chain, address) {
  if (!address) return { text: 'someone we could not find', state: 'unknown' };
  if (address.startsWith('C')) return { text: `the contract ${short(address)}`, state: 'unknown' };
  const account = (await accounts(chain, [address])).get(address);
  if (!account) return { text: `the deleted account ${short(address)}, which its first key can bring back`, state: 'open' };
  const keys = whoSigns(account);
  return keys ? { text: `${short(address)}, signed by ${keys}`, state: 'open' } : { text: `${short(address)}, which nobody can sign for`, state: 'closed' };
}

/** Every address that the contract itself names as being in charge of something. */
async function candidates({ chain, id, instance, has }) {
  const getters = ['get_admin', 'owner', 'get_owner', 'admin', 'administrator', 'get_administrator', 'operator'].filter((n) => has(n));
  const roles = has('get_role_member_count') ? ['UPGRADER_ROLE', 'upgrader', 'UPGRADER'] : [];
  const named = [
    ...(await Promise.all(roles.map((role) => members(chain, id, role)))).flat(),
    ...await Promise.all(getters.map((name) => ask(chain, id, name))),
    ...instance.settings.map(([, value]) => value),
  ];
  return [...new Set(named.filter((v) => typeof v === 'string' && /^[GC][A-Z2-7]{55}$/.test(v)))].slice(0, 12);
}

/** Who can give a role to themselves. */
const granterOf = ({ chain, id }, role, all) => whoCan(chain, id, 'grant_role',
  (who) => [arg.address(who), symbol(role), arg.address(who)], all);

async function replacing(me) {
  const { chain, id, instance, face } = me;
  const all = await candidates(me);
  const name = ['upgrade', 'upgrade_contract', 'update_code'].find((n) => face.functions.has(n));
  const inputs = name ? face.functions.get(name) : [];
  // Installing the code it already runs changes nothing, so the simulation can
  // only be refused because of who asks.
  const same = arg.bytes(Uint8Array.from(instance.hash.match(/../g), (pair) => parseInt(pair, 16)));
  const boss = name && inputs.filter((i) => /hash|wasm/.test(i)).length === 1 && inputs.length <= 2
    ? await whoCan(chain, id, name, (who) => inputs.map((i) => (/hash|wasm/.test(i) ? same : arg.address(who))), all)
    : null;
  if (!boss && face.functions.has('grant_role') && face.functions.has('get_role_member')) {
    // Nobody has the right now, but somebody can give it to themselves.
    const granter = await granterOf(me, 'UPGRADER_ROLE', all);
    const who = await whoIs(chain, granter);
    return {
      id: 'replaced-code',
      name: 'New code for that contract',
      state: who.state,
      text: `The code can be replaced, and new code can print anything. Nobody has that right today. The right is given out by ${who.text}.`,
      who: granter ?? undefined,
    };
  }
  const who = await whoIs(chain, boss);
  return {
    id: 'replaced-code',
    name: 'New code for that contract',
    state: who.state,
    text: `The code can be replaced, and new code can print anything. ${boss ? `That takes ${who.text}.` : 'We could not find out who can do it.'}`,
    who: boss ?? undefined,
  };
}

function unreadable({ id, face }) {
  const printers = [...face.functions.keys()].filter((n) => /mint|issue|harvest|distribute|deposit/i.test(n) && !/^(get|is|has|max|preview|set)_/.test(n));
  return {
    id: 'admin',
    name: 'A contract with its own rules',
    state: 'unknown',
    text: `${short(id)} is in charge. We do not know this kind of contract, so its own rules decide who prints and how much.${printers.length ? ` Look at: ${printers.slice(0, 5).join(', ')}.` : ''}`,
  };
}

// ---- Admin contracts ---------------------------------------------------------

/** LayerZero's role manager and contracts with the same functions. */
async function roleManager(me) {
  const { chain, id } = me;
  const minters = async () => (await Promise.all((await members(chain, id, 'MINTER_ROLE')).filter(Boolean)
    .map((minter) => minterPaths(me, minter)))).flat();
  const appointing = async () => {
    const role = await ask(chain, id, 'get_role_admin', symbol('MINTER_ROLE'));
    const admins = role ? (await members(chain, id, role)).filter(Boolean) : [];
    return appoint(chain, await granterOf(me, 'MINTER_ROLE', [...admins, ...await candidates(me)]));
  };
  const [paths, last] = await Promise.all([minters(), appointing()]);
  return [...paths, last];
}

async function appoint(chain, boss, extra = '') {
  const who = await whoIs(chain, boss);
  return {
    id: 'new-minter',
    name: 'Adding another minter',
    state: who.state,
    text: `New minters are chosen by ${who.text}.${extra}`,
    who: boss,
  };
}

/** Paxos gives each minter a bucket that fills up again. */
async function quotaManager(me) {
  const { chain, id, ctx } = me;
  const minters = await ask(chain, id, 'get_all_sc_addresses') ?? [];
  const paths = await Promise.all(minters.map(async (minter) => {
    const [bucket, targets, anywhere] = await ask(chain, id, 'get_supply_controller_config', arg.address(minter));
    const most = {
      amount: bucket.capacity,
      seconds: bucket.refill_per_second > 0n ? bucket.capacity / bucket.refill_per_second : undefined,
    };
    const where = anywhere ? '' : ` Only to ${targets.length === 1 ? 'one approved address' : `${targets.length} approved addresses`}.`;
    return (await minterPaths(me, minter)).map((path) => {
      const tighter = path.most && rate(path.most) <= rate(most) ? path.most : most;
      return {
        ...path,
        state: 'capped',
        most: tighter,
        text: `${path.text.replace('can print any amount.', 'can print.')} Its quota at the token is ${units(most.amount, ctx.decimals)} per ${duration(most.seconds ?? 86_400)}.${where}`,
      };
    });
  }));
  return [...paths.flat(), await appoint(chain, await ask(chain, id, 'get_admin'))];
}
const rate = ({ amount, seconds = 86_400 }) => Number(amount) / Number(seconds);

/** Circle gives each minter a quota token and takes it back as it prints. */
async function circle(me) {
  const { chain, id, instance, ctx } = me;
  const minters = instance.settings.filter(([key]) => Array.isArray(key) && key[0] === 'Minters');
  const paths = await Promise.all(minters.map(async ([[, minter], quota]) => {
    const left = await ask(chain, quota, 'balance', arg.address(minter)) ?? 0n;
    return {
      id: 'minter',
      name: 'A minter with a quota',
      state: 'capped',
      most: { amount: left },
      text: `${short(minter)} can create ${units(left, ctx.decimals)} ${ctx.code} more. Then somebody has to refill its quota.`,
      who: minter,
    };
  }));
  const [[, minter], quota] = minters[0] ?? [[]];
  const controller = minter && await whoCan(chain, id, 'configure_minter',
    () => [arg.address(minter), arg.address(quota)], [minter]);
  return [...paths, await appoint(chain, controller)];
}

/** Tokens that keep their own list of minters, such as Axelar's and Solv's. */
async function minterList(me, minters) {
  const { chain, id, has } = me;
  const paths = (await Promise.all(minters.map((minter) => minterPaths(me, minter)))).flat();
  if (!minters.length) paths.push({ id: 'minter', name: 'A minter', state: 'closed', text: 'The list of minters is empty.' });
  const boss = has('get_minter_manager') ? await ask(chain, id, 'get_minter_manager') : await ask(chain, id, 'owner');
  const service = AXELAR[chain.network.name].service;
  paths.push(boss === service
    ? { id: 'new-minter', name: 'Adding another minter', state: 'unknown', text: 'Axelar\'s token service chooses the minters.', who: boss }
    : await appoint(chain, boss));
  return paths;
}

async function drawbridge(me) {
  const { chain, id, ctx } = me;
  const [bridges, config, inControl] = await Promise.all([
    ask(chain, id, 'bridges'), ask(chain, id, 'config'), ask(chain, id, 'in_control'),
  ]);
  if (!inControl) return [{ id: 'admin', name: 'Drawbridge', state: 'unknown', text: 'This Drawbridge is not the admin of the asset yet.' }];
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
  const [who, pending] = await Promise.all([whoIs(chain, config.owner), waiting(me)]);
  return [...paths, ...pending, {
    id: 'new-minter',
    name: 'Adding another minter',
    state: 'delayed',
    text: `The owner, ${who.text}, can propose it, raise a limit or let a held mint pass. Each of these waits ${duration(config.wait).replace(/^(?=[a-z])/, 'one ')} in public, and any of ${config.guardians.length} guardians can stop it. The owner can also ask to replace the guardians, which most of them together can stop.`,
    who: config.owner,
  }];
}

const MOST_HOLDS = 4000;
const clock = (seconds) => new Date(Number(seconds) * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

/** What the owner has started already: approved mints and proposed changes. */
async function waiting({ chain, id, ctx }) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const [holds, proposals] = await Promise.all(['held_count', 'proposal_count'].map((name) => ask(chain, id, name)));
  const read = async (name, count, most) => (await entriesOf(chain, id,
    Array.from({ length: Math.min(count, most) }, (_, i) => list(symbol(name), arg.u32(count - i)))))
    .map(([[, number], value]) => ({ number, ...value }));
  const [stored, changes] = await Promise.all([read('Hold', holds, MOST_HOLDS), read('Proposal', proposals, MOST_HOLDS)]);
  const paths = [];
  if (Math.max(holds, proposals) > MOST_HOLDS) {
    paths.push({ id: 'waiting', name: 'Older held mints and proposals', state: 'unknown', text: 'There are too many to read them all.' });
  }
  const approved = stored.filter((hold) => hold.state[0] === 'Approved');
  const alive = changes.filter((change) => change.expires_at + 30n * 86_400n * 7n > now);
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
    const path = { ...base, ...await layerzero(chain, minter, ctx) };
    return [kind.known ? path : doubt(path)];
  }
  if (kind.kind === 'axelar') return [{ ...base, ...await axelar(chain, minter, manager, ctx) }];
  return [{ ...base, state: 'unknown', text: `${short(minter)} is allowed to print. We do not know this kind of contract, so we cannot tell when it does.` }];
}
const capital = (text) => text[0].toUpperCase() + text.slice(1);

/** One lane for each connected chain, and a limit for each lane if one is set. */
export async function layerzeroLanes(chain, bridge) {
  const [from, to] = LAYERZERO_CHAINS[chain.network.name];
  const chains = Array.from({ length: to - from }, (_, i) => from + i);
  const [peers, limits] = await Promise.all([
    entriesOf(chain, bridge, chains.map((e) => list(symbol('Peer'), arg.u32(e)))),
    entriesOf(chain, bridge, chains.map((e) => list(symbol('RateLimit'), list(symbol('Inbound')), arg.u32(e)))),
  ]);
  const limitOf = new Map(limits.map(([[, , lane], value]) => [lane, value?.config]));
  return peers.map(([[, lane]]) => ({ lane, limit: limitOf.get(lane)?.limit, seconds: limitOf.get(lane)?.window_seconds }));
}

async function layerzero(chain, bridge, ctx) {
  const lanes = await layerzeroLanes(chain, bridge);
  if (!lanes.length) return { state: 'closed', text: 'No other chain is connected.' };
  const from = lanes.length === 1 ? 'one other chain' : `${lanes.length} other chains`;
  const free = lanes.filter((l) => l.limit === undefined);
  if (free.length) {
    return {
      state: NO_LIMIT,
      lanes,
      text: `A message from ${from} prints new ${ctx.code}.${free.length === lanes.length ? ' No limit is set on Stellar.' : ` No limit is set for ${free.length} of them.`}`,
    };
  }
  const seconds = lanes[0].seconds;
  const same = lanes.every((l) => l.seconds === seconds);
  const amount = lanes.reduce((sum, l) => sum + (same ? l.limit : l.limit * 86_400n / l.seconds), 0n);
  const most = { amount, seconds: same ? seconds : 86_400n };
  return {
    state: 'capped',
    lanes,
    most,
    text: `A message from ${from} prints new ${ctx.code}. The bridge stops at ${units(amount, ctx.decimals)} per ${duration(most.seconds)}. A mint above that fails and has to be sent again.`,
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
      text: `A message from another chain prints new ${ctx.code}. Axelar stops at ${units(limit, ctx.decimals)} per 6 hours. A mint above that fails and has to be sent again.`,
    };
}
