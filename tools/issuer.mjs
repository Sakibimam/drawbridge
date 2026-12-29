// Finds and closes every way in which an issuer's own account can still create
// units after a contract became the admin of its asset.
//
// The four leftovers (signers, offers, allowances, hash signers) were described
// before us by Ceiling, https://github.com/mikemoulder/ceiling. This is our own
// implementation.
import { Asset, Operation, StrKey, scValToNative, nativeToScVal } from '@stellar/stellar-sdk';
import { arg } from './chain.mjs';

export function parseAsset(text) {
  const [code, issuer] = (text ?? '').split(':');
  if (!code || !issuer) throw new Error('Name the asset as CODE:ISSUER');
  return new Asset(code, issuer);
}

/** Reads the chain and lists what could still create units. */
export async function scan(chain, asset) {
  const issuer = asset.getIssuer();
  const contract = asset.contractId(chain.network.passphrase);
  const [account, offers, admin, allowances] = await Promise.all([
    chain.horizon.loadAccount(issuer),
    openOffers(chain, asset),
    chain.read(contract, 'admin').catch(() => undefined),
    openAllowances(chain, issuer, contract),
  ]);
  return {
    asset: asset.toString(),
    contract,
    admin,
    signers: account.signers.filter((s) => s.weight > 0).map(({ key, type, weight }) => ({
      key, type, weight, master: key === issuer,
    })),
    offers,
    allowances: allowances.open,
    // Public servers forget events after about a week.
    allowancesKnownSince: allowances.since,
    allowancesComplete: await isYounger(chain, issuer, allowances.since),
  };
}

/** One line for each way in. Empty means that only the admin can mint. */
export function waysIn(report) {
  return [
    ...report.signers.map((s) => (s.master
      ? 'The issuer\'s master key can mint'
      : `A second signer can mint: ${s.type} ${s.key}`)),
    ...report.offers.map((o) => `Open offer ${o.id} creates up to ${o.amount} when somebody takes it`),
    ...report.allowances.map((a) => `Allowance: ${a.spender} can create ${a.amount} base units`),
  ];
}

async function openOffers(chain, asset) {
  const found = [];
  let page = await chain.horizon.offers()
    .seller(asset.getIssuer()).selling(asset).limit(200).call();
  while (page.records.length) {
    found.push(...page.records);
    page = await page.next();
  }
  return found.map((o) => ({ id: o.id, amount: o.amount, price: o.price_r, buying: o.buying }));
}

async function openAllowances(chain, issuer, contract) {
  const { oldestLedger, oldestLedgerCloseTime } = await chain.rpc.getHealth()
    .then(async (health) => ({
      oldestLedger: health.oldestLedger,
      oldestLedgerCloseTime: Date.now() / 1000
        - (health.latestLedger - health.oldestLedger) * 5,
    }));
  const topic = [
    nativeToScVal('approve', { type: 'symbol' }).toXDR('base64'),
    arg.address(issuer).toXDR('base64'),
    '*', '*',
  ];
  const spenders = new Set();
  let request = {
    startLedger: oldestLedger + 50,
    filters: [{ type: 'contract', contractIds: [contract], topics: [topic] }],
    limit: 1000,
  };
  let last;
  for (let i = 0; i < 40; i++) {
    const page = await chain.rpc.getEvents(request);
    page.events.forEach((event) => spenders.add(scValToNative(event.topic[2])));
    if (!page.cursor || page.cursor === last) break;
    last = page.cursor;
    // The cursor of an exhausted range points at the newest ledger.
    if (BigInt(page.cursor.split('-')[0]) >> 32n >= BigInt(page.latestLedger)) break;
    request = { filters: request.filters, limit: 1000, cursor: page.cursor };
  }
  const open = [];
  for (const spender of spenders) {
    const amount = await chain.read(contract, 'allowance', arg.address(issuer), arg.address(spender));
    if (amount > 0n) open.push({ spender, amount });
  }
  return { open, since: new Date(oldestLedgerCloseTime * 1000) };
}

async function isYounger(chain, issuer, since) {
  const first = await chain.horizon.operations().forAccount(issuer).order('asc').limit(1).call();
  const created = first.records[0];
  return created?.type === 'create_account' && new Date(created.created_at) > since;
}

/**
 * Hands the asset to Drawbridge and locks the issuer for good.
 * `report` tells what each step did. Throws if anything is left at the end.
 */
export async function lock(chain, issuer, asset, drawbridge, report = () => {}) {
  if (asset.getIssuer() !== issuer.publicKey()) throw new Error('This key is not the issuer of that asset');
  const { token, owner, guardian } = await chain.read(drawbridge, 'config');
  const before = await scan(chain, asset);
  if (token !== before.contract) throw new Error('That Drawbridge was made for another asset');
  report({ step: 'found', ways: waysIn(before), owner, guardian });

  for (const { spender } of before.allowances) {
    const { hash } = await chain.call(issuer, before.contract, 'approve',
      arg.address(issuer.publicKey()), arg.address(spender), arg.i128(0), arg.u32(0));
    report({ step: 'allowance revoked', hash });
  }
  if (before.admin !== drawbridge) {
    const { hash } = await chain.call(issuer, before.contract, 'set_admin', arg.address(drawbridge));
    report({ step: 'Drawbridge is the admin', hash });
  }

  // One transaction, so there is no moment in which half of it is done.
  const operations = [
    ...before.offers.map((o) => Operation.manageSellOffer({
      selling: asset,
      buying: o.buying.asset_type === 'native'
        ? Asset.native() : new Asset(o.buying.asset_code, o.buying.asset_issuer),
      amount: '0',
      price: o.price,
      offerId: o.id,
    })),
    ...before.signers.filter((s) => !s.master).map(({ key, type }) => Operation.setOptions({
      signer: { ...signerOf(key, type), weight: 0 },
    })),
    Operation.setOptions({
      masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1,
    }),
  ];
  if (operations.length > 100) throw new Error('Too many offers for one transaction. Cancel some first');
  const { hash } = await chain.send(issuer, operations);
  report({ step: 'issuer locked', hash });

  const after = await scan(chain, asset);
  const left = waysIn(after);
  if (left.length) throw new Error(`Something can still mint:\n${left.join('\n')}`);
  if (after.admin !== drawbridge) throw new Error('Drawbridge is not the admin');
  report({ step: 'checked again', complete: before.allowancesComplete });
  return { hash, before, after };
}

function signerOf(key, type) {
  switch (type) {
    case 'ed25519_public_key': return { ed25519PublicKey: key };
    case 'sha256_hash': return { sha256Hash: StrKey.decodeSha256Hash(key) };
    case 'preauth_tx': return { preAuthTx: StrKey.decodePreAuthTx(key) };
    case 'ed25519_signed_payload': return { ed25519SignedPayload: key };
    default: throw new Error(`Unknown signer type ${type}`);
  }
}

