# Drawbridge

[![CI](https://github.com/Sakibimam/drawbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/Sakibimam/drawbridge/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
![Network](https://img.shields.io/badge/network-Stellar%20testnet-0f414b)

**A second lock for crypto bridges, so one stolen key can't empty them.**

A crypto bridge moves money from one blockchain to another. All that money sits in one wallet, and one stolen key can empty it.

Drawbridge adds a second key. It only turns when a customer really paid in, the same amount for the same person. The money stays in the bridge's own wallet.

![The first page. A bag of 250 coins crosses a bridge, and a guard checks that somebody paid it in before the barrier opens.](docs/demo.png)

## Try it

**In your browser: [drawbridge-zeta-three.vercel.app](https://drawbridge-zeta-three.vercel.app).** No wallet, no sign-up.

**Watch the demo: [92 seconds on YouTube](https://www.youtube.com/watch?v=xEdrKY0zV6c).**

Or on your computer. Requires Node.js 22.12 or newer. No wallet, no Rust and no real money are needed.

```sh
git clone https://github.com/Sakibimam/drawbridge.git
cd drawbridge
npm ci
npm start
```

The app opens at `http://localhost:5173`. Press the button and watch the bridge. Every payment that goes through is a real transaction on a test network:

1. **The thief tries.** One stolen key takes 500,000 coins. Nobody checked if anyone had paid in.
2. **Drawbridge comes.** The wallet gets a second key in one transaction. The coins do not move.
3. **The thief tries again**, and claims that a customer paid. Drawbridge finds no such payment and refuses.
4. **Ana pays in 250.** Drawbridge finds her payment, and Leo gets 250 on the other network.

Then there is more to try: a thief who really pays in 0.001, a thief who uses only the key, and a payment over the daily limit that waits for your yes or no.

Balances and answers on the page are read from the networks. The amounts of the demo are set in [`cosigner/demo.mjs`](cosigner/demo.mjs) and [`web/story.js`](web/story.js). The browser makes test keys and plays all sides.

Further down, pick a coin and see who can make more of it. That part reads Stellar's main network.

### Put it online

Import the repository [on Vercel](https://vercel.com/new) and press Deploy. [`vercel.json`](vercel.json) holds all settings, and there is nothing to fill in. The page needs no server and no secrets.

## Why

On 17 December 2026 a bridge wallet on Stellar [sent out 829,213,668 VELO in 95 payments](https://stellar.expert/explorer/public/account/GDC6UKBNH5KOYYYDYEJV5NASIS5SFW7LCAOQSC4RLBUMQ7PSKOYKTR3Q). Its account has a single key. The Velo team [called the transfers unauthorized](https://cryptonews.net/news/security/33923834/). Its first findings point to the bridge's off-chain system for verifying transactions. That is the part that Drawbridge checks a second time.

We tried the same 95 amounts again with a test token:

| | Taken |
| --- | ---: |
| One key, as it was | [829,213,668](https://stellar.expert/explorer/testnet/tx/53e3c8914101fd28041d0e5f6ec1bb58c17221530f674f5c899d5b718e776aaf) |
| Only a daily limit, if every deposit check were fooled | 22,971,000 |
| Drawbridge | [0](https://stellar.expert/explorer/testnet/account/GBWBLFGC3ZSU3URUJSOTLG2SDSLO2I24DZ6SITHF24CDM4ERPN7ESUJU), 95 of 95 refused |

- The first and the last row ran on testnet. `npm run replay` runs them again.
- The middle row is a [test](contracts/payouts/tests/velo.rs) that plays the real history through the contract. Its limit of 23 million a day comes from the busiest day of the 90 days before, and holds none of the normal payouts in that time.
- We do not know which deposits existed on the other chain in December. The ledger shows 100 tiny payments on Stellar to the same wallet. In our replay we assume that the thief can make the bridge sign anything, and has one tiny real deposit on the other chain. The payouts are in [`data/velo-payouts.csv`](data/velo-payouts.csv).

## How it works

```mermaid
flowchart LR
  P[Person] -- deposit --> V[Vault on the other chain]
  B[Bridge] -- signed payout --> C[Co-signer]
  C -- looks for the deposit --> V
  C -- asks and records --> R[Rulebook contract on Stellar]
  C -- second signature --> W[Bridge's wallet]
  W -- payout --> P
  O[Owner] -. approves large ones .-> R
  G[Guardians] -. cancel and pause .-> R
```

**Three keys, two needed.** The bridge's key, Drawbridge's key, and a backup key that stays offline with the bridge. Drawbridge can do nothing alone. If it is down or gone, the bridge and its backup key still pay.

**What has to be true before Drawbridge signs**

| Check | What it stops |
| --- | --- |
| The bridge signed exactly this transaction | Strangers |
| It is one plain payment, in the right asset, ending within three minutes | New keys, merges, offers, contract calls, signatures kept for later |
| The deposit exists on the other chain, and Drawbridge reads it itself | A fooled or hacked bridge |
| Receiver and amount are the same as in the deposit | A tiny deposit that opens the door for a large payout |
| The deposit was never used before | Paying twice |
| All payouts together fit the limit of the day and of the week | Everything that the checks above miss |

**A public rulebook.** The [payouts contract](contracts/payouts/src/lib.rs) keeps the limit, every decision and the hash of every transaction before it is signed. It holds no money. Each payout names its deposit in the memo. So anybody can check that nothing went around it:

```sh
npm run audit -- CDYN2RPTPYQ4MNQUXM2DLKYXNCYQKCH7UFYWQH5RL3YNIXZTG7MKAOP5
```

**Stopping is instant, allowing more waits.** Each guardian can cancel a payout or pause all of them. A higher limit or another co-signer waits in public first, and each guardian can stop it.

## Protect a wallet

On testnet, with your own accounts:

```sh
# 1. Copy cosigner/plan.example.json to plan.json and fill it in.
npm run protect -- plan.json wallet-key-file
# 2. Start the co-signer. It refuses to start if the wallet has a weak spot.
npm run cosigner -- plan.settings.json cosigner-key-file
# 3. Decide about large payouts.
npm run decide -- <rulebook> owner-key-file approve <deposit>
```

The bridge signs a payout as before, with the hash of the deposit as its memo, and sends it to the co-signer instead of the network:

```
POST /payouts  {"envelope": "<signed transaction>"}
200  signed, the answer holds the transaction with both signatures
202  held. After the owner approved it, sign and send it again
403  refused, with the reason
503  a check could not be finished, so nothing was signed
```

A deposit is a payment to the bridge's vault with the receiver's public key as its memo. To read deposits from a chain of another kind, write a class with the same `find` as in [`cosigner/deposits.mjs`](cosigner/deposits.mjs). [`cosigner/evm.mjs`](cosigner/evm.mjs) does that for Base.

## Bridges that print tokens

Axelar and LayerZero can mint tokens on Stellar instead of paying them out. For those, Drawbridge is the admin of the token and holds every mint over a limit. The same page tells how many ways there are to print any token on mainnet. See [docs/tokens.md](docs/tokens.md).

## Status and scope

| Component | Status |
| --- | --- |
| Co-signer, rulebook, setup and audit | Live on testnet, with deposits on Futurenet |
| Deposits on Base | Live on Base Sepolia, [one real deposit](https://sepolia.basescan.org/tx/0x5716cf61eabb9d04c543d571af4a49b5d54226e7a67f24b67bb5821f3e5ca9a9) [paid out on testnet](https://stellar.expert/explorer/testnet/tx/6e9ffa89eef23d89d76a1e1a4ec4f8b24a3de6cb4e7739ca5d1c95cb961bf5ca) at a fixed test rate |
| Deposits on other chains | **Not built.** Each needs its own reader |
| Limits for tokens that bridges print | Live on testnet, also with Axelar's testnet. LayerZero is **not tested live** |
| Token checker | Live on mainnet, read-only |
| External audit | **None.** The tools refuse to send to mainnet |

What it cannot protect against is in [docs/security.md](docs/security.md).

## Repository

```
contracts/payouts      The rulebook: limits, decisions and signatures
cosigner/              The second key: rules, deposits, server and audit
contracts/drawbridge   Limits for tokens that bridges print
contracts/foundry      Creates and vouches for those
contracts/demo-*       Deliberately unsafe contracts for the demo
tools/                 Setup, tests on live test networks, token checker
web/                   The app. Its drawings are code, in web/art.js
data/                  The payouts of the VELO bridge, from the public ledger
deployments/           Addresses and recorded results
```

## Development

Contract work needs Rust 1.97 with the target `wasm32v1-none`.

| Command | Purpose |
| --- | --- |
| `npm test` | 102 contract tests and 82 tests of the tools, the website and the co-signer |
| `npm run test:cosigner` | Robs and protects a bridge between two test networks, about two minutes |
| `npm run test:lost`, `npm run test:permission` | A payout that got lost, and a theft with an old spending permission |
| `npm run test:server` | The commands above, with real files and a running server |
| `npm run replay` | The VELO drain again, without and with Drawbridge |
| `npm run build:contracts` | Builds the contracts into `artifacts/` |

The commands for tokens are in [docs/tokens.md](docs/tokens.md) and `package.json`.

## Prior work

- [LOBSTR Vault](https://vault.lobstr.co) gives a Stellar wallet a second signature that a person approves on a phone.
- [Sluice](https://github.com/n0rv-TvT/sluice) limits how fast money can leave a contract and holds the rest.
- [Countersign](https://github.com/DiegoPoveda01/countersign) keeps the funds of an exchange in a vault with an allowlist and a daily limit.

Drawbridge differs in one thing: it asks whether a payout has a deposit behind it, and the money stays in the wallet where it is. The prior work for tokens is in [docs/tokens.md](docs/tokens.md#prior-work).

## License

[Apache-2.0](LICENSE)
