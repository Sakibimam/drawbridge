// The VELO drain, read from Stellar's public record while the page is open.
import { stroops } from '../cosigner/policy.mjs';
import { Chain } from '../tools/chain.mjs';
import marks from '../data/velo-drain.json';

/** The payments between the two marks. Both are fixed, so the answer never changes. */
export async function readDrain() {
  const chain = new Chain('mainnet');
  const [code, issuer] = marks.asset.split(':');
  const last = BigInt(marks.last);
  let count = 0;
  let total = 0n;
  let page = await chain.patiently(() => chain.horizon.payments().forAccount(marks.wallet)
    .cursor(marks.after).order('asc').limit(200).call());
  for (;;) {
    for (const one of page.records) {
      if (BigInt(one.paging_token) > last) return { count, total };
      if (one.type === 'payment' && one.from === marks.wallet && one.to === marks.receiver
        && one.asset_code === code && one.asset_issuer === issuer) {
        count += 1;
        total += stroops(one.amount);
      }
    }
    if (BigInt(page.records.at(-1)?.paging_token ?? last) >= last) return { count, total };
    page = await chain.patiently(() => page.next());
  }
}

export const walletPage = `https://stellar.expert/explorer/public/account/${marks.wallet}`;
