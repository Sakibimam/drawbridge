# Who can print the best rated tokens on Stellar

Read on 2026-12-29, from ledger 66,249,613 on. Read only. Everything here is VERIFIED
in the sense that the ledger said so at that time. `npm run survey` repeats it
and writes this page.

This is about what the ledger allows. It does not say that anybody did or will do
anything wrong. An issuer that can print is normal for a stablecoin.

## The issuer's own keys

The 994 classic assets among the 1000 best rated assets on StellarExpert:

| Who can sign for the issuer | Assets | Share |
| --- | --- | --- |
| One key | 491 | 49% |
| Several keys together | 52 | 5% |
| Nobody. The issuer is locked | 444 | 45% |
| The issuer account was deleted | 7 | 1% |

One key on the ledger can still be shared by several people or machines.

## Locked issuers

We ran the full check on 444 of the 444 locked issuers.

- 434 of them: nobody can print any more, by any way that we know.
- 2: the issuer still has an open sale, which creates tokens for whoever buys.
- 3: a contract is the admin, so its rules decide.
- 6: the issuer signed something in the last half year, so an old spending permission could exist that public servers no longer show.
- 0: other leftovers.

**So forgotten leftovers are rare.** They matter when a team locks its issuer and
hands its token to a contract, because then everybody believes that only the
contract can print.

## Contracts in charge

- 16 of the 994 assets have a contract as admin.
- Another account is the admin of 1.
- 197 have a live token contract whose admin is still the issuer.
- 780 have no live token contract.

## Tokens that a bridge can mint

Every token in this survey for which we recognised a LayerZero or Axelar bridge
that may mint.

| Token | Exists on Stellar | Limit of the bridge on Stellar | Who can change the bridge's rules | Issuer keys |
| --- | --- | --- | --- | --- |
| CETES | 35,008,533 | LayerZero bridge: no limit | GADM…PROD, signed by 3 of 5 keys together | 3 of 5 keys together |
| DT0 (contract CCIW…IBZG) | not reported | Axelar bridge: no limit | GDTN…KJE6, signed by 2 of 3 keys together, or by one other | no classic issuer |
| PYUSD | 115,506,069 | LayerZero bridge: 200,000,000 per day, 1.7 times everything that exists | GBBT…2LGW, signed by one key | One key |
| SolvBTC (contract CBIJ…M6VN) | 272.9748418 | Axelar bridge: 15 per 6 h, 5% of everything that exists | GDTN…KJE6, signed by 2 of 3 keys together, or by one other | no classic issuer |
| TESOURO | 933,909 | LayerZero bridge: no limit | GADM…PROD, signed by 3 of 5 keys together | 3 of 5 keys together |
| USDC (contract CDPV…QTMW) | not reported | Axelar bridge: no limit | GDTN…KJE6, signed by 2 of 3 keys together, or by one other | no classic issuer |
| USDE | 405,906 | LayerZero bridge: 10,000,000 per 1 h, 25 times everything that exists | the contract CCMQ…OQR6 | 4 of 7 keys together |
| USDT0 | 18,279,539 | LayerZero bridge: no limit | the contract CBCZ…QKR6 | locked |
| USDY | 470,138,879 | LayerZero bridge: 500,000 per day, 0.1% of everything that exists | GDJG…CSE3, signed by one key | One key |
| USTRY | 11,168,950 | LayerZero bridge: no limit | GADM…PROD, signed by 3 of 5 keys together | 3 of 5 keys together |
| xSolvBTC (contract CAUP…772J) | 81.4766435 | Axelar bridge: 15 per 6 h, 18% of everything that exists | GDTN…KJE6, signed by 2 of 3 keys together, or by one other | no classic issuer |

A limit fills up again all the time, so up to twice as much can pass within one
period. "No limit" means that no limit is set in the bridge contract **on Stellar**. The
other chains, the bridge's validators and the project itself can have more
safeguards. We cannot see those from here.

## Method

1. The list is StellarExpert's asset list, sorted by its rating, plus every token
   that Axelar's public list connects to Stellar.
2. Issuer accounts, their signers and thresholds, and token contracts come from
   `getLedgerEntries` on a public server.
3. Bridged tokens, contract admins, locked and deleted issuers get the full check
   of [`tools/check.mjs`](../tools/check.mjs).
4. Limits only count when the bridge runs code that is listed in
   [`tools/known.mjs`](../tools/known.mjs).

1 checks gave no answer: CAS3J7GYLGXM (Lumens have no issuer. Nobody can print them).

Raw results: [`deployments/mainnet-survey.json`](../deployments/mainnet-survey.json).
