// Checks the co-signer. Everything it signed has to be in the public rulebook,
// so this needs no permission and no trust, only two public lists.
import { Asset } from '@stellar/stellar-sdk';
import { fromBase64, toHex } from './bytes.mjs';
import { No, stroops } from './policy.mjs';
import { readWallet, spenders } from './wallet.mjs';

/** What can leave the money alone. Everything else is worth a look. */
const HARMLESS = new Set(['change_trust', 'manage_data', 'bump_sequence']);

/** What somebody else took out of the wallet, for example with a permission. */
const takenFrom = (one, wallet) => (one.asset_balance_changes ?? []).filter(({ from }) => from === wallet);

const isProtection = (one) => one.type === 'set_options' && one.high_threshold === 2 && one.med_threshold === 2;

export async function audit(chain, rulebook) {
  // Everything below believes the rulebook, so this comes first.
  if (!await rulebook.genuine()) throw new No('unknown-code', 'This contract is not a Drawbridge rulebook, so nothing it says counts');
  const [config, list] = await Promise.all([rulebook.config(), rulebook.all()]);
  const { wallet } = config;
  const book = new Map(list.map((one) => [one.deposit, one]));

  // Back to the moment in which the wallet was protected.
  const since = [];
  let protectedAt;
  let page = await chain.patiently(() => chain.horizon.operations().forAccount(wallet)
    .join('transactions').order('desc').limit(200).call());
  while (page.records.length && !protectedAt) {
    for (const one of page.records) {
      if (isProtection(one)) { protectedAt = one.created_at; break; }
      since.push(one);
    }
    if (!protectedAt) page = await chain.patiently(() => page.next());
  }

  const paid = [];
  const strange = [];
  for (const one of since.reverse()) {
    const taken = takenFrom(one, wallet);
    if (taken.length || (one.type === 'clawback' && one.from === wallet)) {
      const [{ to, amount }] = taken.length ? taken : [one];
      strange.push({
        hash: one.transaction_hash, at: one.created_at, type: one.type, to, amount: stroops(amount), why: 'Taken out without a payout',
      });
      continue;
    }
    if (one.source_account !== wallet || HARMLESS.has(one.type)) continue;
    const tx = one.transaction_attr ?? one.transaction;
    const row = {
      hash: one.transaction_hash, at: one.created_at, type: one.type, to: one.to, amount: one.amount && stroops(one.amount),
    };
    const deposit = tx?.memo_type === 'hash' ? toHex(fromBase64(tx.memo)) : undefined;
    const entry = deposit && book.get(deposit);
    const why = one.type === 'set_options' ? 'The keys or rules of the wallet were changed'
      : one.type !== 'payment' ? 'This is not a payout'
        : !entry ? 'The rulebook does not know it'
          : entry.to !== row.to || entry.amount !== row.amount ? 'The rulebook says something else'
            : entry.state.tx !== row.hash ? 'Another transaction was allowed' : undefined;
    if (why) strange.push({ ...row, why });
    else paid.push({ ...row, deposit });
  }

  const keys = await readWallet(chain, wallet);
  const weak = [];
  const { thresholds, signers, offers, balances } = keys;
  const asset = balances.filter((one) => one.asset_code || one.asset_type === 'native')
    .map((one) => (one.asset_code ? new Asset(one.asset_code, one.asset_issuer) : Asset.native()))
    .find((one) => one.contractId(chain.network.passphrase) === config.token);
  if (!asset) weak.push('The wallet does not hold the asset that the rulebook is for');
  const { open = [], complete = true, since: from } = asset ? await spenders(chain, wallet, asset) : {};
  for (const spender of open) weak.push(`${spender} may spend from the wallet without its signature`);
  if (!protectedAt) weak.push('The wallet was never protected');
  for (const name of ['low_threshold', 'med_threshold', 'high_threshold']) {
    if (thresholds[name] !== 2) weak.push(`${name.replace('_', ' ')} is ${thresholds[name]} and should be 2`);
  }
  const able = signers.filter(({ weight }) => weight);
  if (able.some(({ weight }) => weight > 1)) weak.push('One key can sign alone');
  if (able.length > 3) weak.push('More than three keys can sign');
  if (!able.some(({ key }) => key === config.cosigner)) weak.push('The co-signer has no key to this wallet');
  if (offers.length) weak.push('The wallet has open offers, which need no signature');
  return { config, code: asset?.code ?? 'units', protectedAt, paid, strange, weak, unseenBefore: complete ? undefined : from };
}
