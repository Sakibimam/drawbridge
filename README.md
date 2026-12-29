# Drawbridge

[![CI](https://github.com/Sakibimam/drawbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/Sakibimam/drawbridge/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
![Network](https://img.shields.io/badge/network-Stellar%20testnet-0f414b)

**How many ways can someone print your token, and how much before anything stops them?**

Drawbridge answers that for any asset on Stellar, closes the ways that should not be open, and puts every bridge behind a limit that the asset itself enforces.

| | |
| --- | --- |
| **Check** | Paste an asset and see every way to mint it, in plain words, with the amount each one allows. No wallet needed. |
| **Close** | One setup closes the unsafe ways, puts each bridge under a limit, locks the issuer and checks again. |
| **Hold** | A mint over the limit is held instead of created. Any guardian can cancel it, which also pauses that bridge. Guardians can never mint. |

It is built for teams that issue an asset on Stellar, above all when a bridge can mint it, and for anyone who wants to know what they hold.

![Drawbridge checking USDC on mainnet](docs/screenshot.png)

## Quick start

Requires Node.js 22.12 or newer. No wallet, Rust toolchain or test funds are needed.

```sh
git clone https://github.com/Sakibimam/drawbridge.git
cd drawbridge
npm ci
npm start
```

The app opens at `http://localhost:5173`. The demo takes about two minutes:

1. **Check an asset.** Select USDC or search by name. This reads Stellar mainnet and sends nothing.
2. **Attack one.** *Make my test token* creates an asset on testnet whose main key is locked. Four different attacks still print 4,000,000 units.
3. **Close the doors.** One button deploys a Drawbridge for that asset, closes the other ways and checks again.
4. **Repeat the attack.** The same four attempts print nothing. The forged bridge mint is held, and a guardian cancels it.

The checker also runs from the command line:

```sh
npm run check -- USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN
npm run check -- CODE:ISSUER --testnet
```

## How it works

```mermaid
flowchart LR
  A[Axelar] -- mint_from --> D[Drawbridge]
  L[LayerZero] -- mint --> D
  D -- within the limit --> S[Stellar asset]
  D -- over the limit --> H[Held mint]
  H -- approved, after a wait --> S
  G[Guardians] -. cancel .-> H
```

Drawbridge holds the admin role of the asset, so a bridge can only mint through it. It answers the calls that bridges already make, so their code does not change.

- **Limits per bridge.** Each bridge has a limit for any 24 hours and three times that for any seven days. One compromised bridge does not affect another.
- **Held, not lost.** The bridge's message completes and the transfer waits. The app shows when it can arrive, or who has to act.
- **Stopping is instant, allowing waits.** Cutting a limit, pausing a bridge and cancelling a mint take effect at once. Approving a large mint, adding a bridge, raising a limit or changing a role waits in public first.
- **Separated roles.** The owner runs the asset. Two to nine guardians can each stop things alone. Replacing them takes seven waits if one objects, and a majority can stop it.
- **Verified origin.** A [foundry contract](contracts/foundry/src/lib.rs) deploys every Drawbridge. The checker only trusts instances that the foundry vouches for.

## What the checker finds

A locked main key is not enough. Each row was reproduced on testnet with an asset whose main key was locked or gone:

| Way to print after the lock | Proof on testnet |
| --- | --- |
| A second key that was added to the issuer | [printed](https://stellar.expert/explorer/testnet/tx/c43237a5eccb728439385beb8d198dcbe51c51ca84eb10873a2b16630a748905) |
| Two weak keys that are strong enough together | [printed](https://stellar.expert/explorer/testnet/tx/05f38c51463f72392730a6196ee3bf10d488347d865f137341b24854a2ee96e0) |
| A key that can only change the rules, and then pays | [printed](https://stellar.expert/explorer/testnet/tx/bf3e80c39fbce311d55f5c0544dd9f34e109e1c252507d4becc4d9adf9d30263) |
| A secret word that counts as a signature | [printed](https://stellar.expert/explorer/testnet/tx/beb884ec2029d646093c6f6fd3756efae16e2793b3d13c2ea0e32a6322575b75) |
| A transaction that was approved before the lock | [printed](https://stellar.expert/explorer/testnet/tx/93250e4bbd7775c5168c62c3663f3145302f83a4ded5716d9c04407b7fbb0be7) |
| A message that was signed before | [printed](https://stellar.expert/explorer/testnet/tx/69560592505cb3dd563b2053cbedeac05c307a0d306d5c7fe65f416ace02fbaf) |
| An open sale by the issuer | [printed](https://stellar.expert/explorer/testnet/tx/ae0bfcaa2abe874eda14a80318b85a7f0dfbd17e85d311c8ac8f96a72b6f4590) |
| A spending permission from the issuer | [printed](https://stellar.expert/explorer/testnet/tx/eb482efb270ea45624eb4dc8b5e7c412ac9300b6d1c681eeb0c60b02edbda3cd) |
| Another account is the admin of the token contract | [printed](https://stellar.expert/explorer/testnet/tx/f10c5c6987af058d88236ccb5a21e39a7dda7a989b23a0a44e2792b3d4211c82) |
| A contract is the admin and prints by its own rules | [printed](https://stellar.expert/explorer/testnet/tx/0d51371eaf7b8587f74899df99b48e8a627a9918e9e348ee5cea6f31bbb7488a) |
| The code of that contract is replaced | [printed](https://stellar.expert/explorer/testnet/tx/cb06041ca67338b7c2c31d1edec6c9b3cb899245a8ee6a7943acc2b067b2bf71) |
| The issuer was deleted, and its first key brings it back | [printed](https://stellar.expert/explorer/testnet/tx/07ca792ac646dbc6e4bf5cbd712e35608727eb2226e6d2b926d6a079085883c8) |

For contracts, the checker reports who can mint, each bridge's limit, and who can raise it, add a minter, change the admin or replace the code. Limits only count when the contract's code is known. Otherwise the answer is "we cannot tell".

## Mainnet survey

Read-only, 2026-12-29, covering the 994 classic assets among the 1000 best rated on StellarExpert:

| Finding | Assets |
| --- | --- |
| The issuer's own keys can still mint any amount | 543 of 994 |
| The issuer is locked | 444 of 994 |
| Locked, and no way to mint remains that the checker knows | 434 of 444 |

A bridge that may mint was recognised for 11 assets. For six of them no limit is set on Stellar, and for two more the limit is larger than the whole supply.

These are facts from the ledger, not judgements. Issuers of stablecoins are expected to be able to mint, and limits on other chains are not visible from Stellar. See the [full results and method](docs/mainnet-survey.md).

## Testnet deployment

| Contract | Address |
| --- | --- |
| Drawbridge | [`CA3L…HU3F`](https://stellar.expert/explorer/testnet/contract/CA3LLUIOV2C3FWAN3NIUV4FCU2CIYJ5FCF6PSEV3Z4HWEP7MBWSUHU3F) |
| Foundry | [`CDEO…W7V6`](https://stellar.expert/explorer/testnet/contract/CDEOP6TZJQU25LSEITJCM2GVUMHUZUIK6ULM6KBREETOKEWJLLOLW7V6) |
| SAFE, the demo asset | [`CBWY…CNVB`](https://stellar.expert/explorer/testnet/contract/CBWYDG5YIBGBBHORXWU5RGQULO6IPKNGFPTBA4ALKLTRUJIYFLBJCNVB) |
| Demo bridge | [`CA24…HRGI`](https://stellar.expert/explorer/testnet/contract/CA24XOUJD4AQ4ISBPYJCQHNDR5G3QYCKKMNUU7S5SQ23UC4DKRYCHRGI) |
| Axelar token manager | [`CC2Q…DXAF`](https://stellar.expert/explorer/testnet/contract/CC2QJWUAMTGV2JU4V4KKHEZOC5RN2W2DNIXV4E3LHDMTKL63TUWBDXAF) |

| What happened | Transaction |
| --- | --- |
| Issuer key can mint before the lock | [see it](https://stellar.expert/explorer/testnet/tx/c56c71df02cdde366a1134fe46569355a91a8620a46d723ec2ff773efa10a30c) |
| Issuer locked | [see it](https://stellar.expert/explorer/testnet/tx/dd1905840b499bcfb2213a19b2ebbf9822a835a763a216ee22873c20b7db7030) |
| Linked on Axelar | [see it](https://stellar.expert/explorer/testnet/tx/0222be5e7cca5de6025e541456e3daf4e9472573bca8b30a508d80d3310eed2f) |
| 5 SAFE sent over Axelar | [see it](https://stellar.expert/explorer/testnet/tx/1de84245a6d24ad7705206f8e06293e1532307c91e9f001055a746ab3a17b01a) |
| 150 SAFE sent over Axelar | [see it](https://stellar.expert/explorer/testnet/tx/97c9d51c9330f83f63492bd8438e335f107e50364a0b2d291d8aee5e0b0291dd) |
| 5 SAFE minted | [see it](https://stellar.expert/explorer/testnet/tx/0e1540530d61befc89f57997b4c687ed997838028d5b6176ca292c981fb0330d) |
| 150 SAFE held | [see it](https://stellar.expert/explorer/testnet/tx/2fdb33c0453ccb7775bbf208956c3a3ee74af0df2b6851437140d1b0a56f6e0e) |

`npm run prove` verifies these claims against the live network. It only reads.

## Status and scope

| Component | Status |
| --- | --- |
| Checker | Live on mainnet, read-only |
| Drawbridge, setup and demo | Live on testnet. The tools refuse to send to mainnet |
| Axelar | Live on Axelar's testnet. Transfers go from Stellar to Axelar's hub and back |
| LayerZero | Interface covered by unit tests, **not tested live** |
| Compromised bridge in the demo | **Mocked** by a contract that accepts any message |
| External audit | **None.** Not ready for production use |

Design limits, known trade-offs and the testing approach are documented in [docs/security.md](docs/security.md).

## Repository

```
contracts/drawbridge   Limits, held mints, guardians and delayed changes
contracts/foundry      Deploys Drawbridge instances and vouches for them
contracts/demo-*       Deliberately unsafe contracts for the demo
tools/                 Checker, setup, survey and testnet suites
web/                   The app
docs/                  Security notes, survey, comparison with other bridges
deployments/           Testnet addresses and recorded results
```

## Development

Contract work needs Rust 1.97 with the target `wasm32v1-none`.

| Command | Purpose |
| --- | --- |
| `npm test` | 65 contract tests and 19 tool tests |
| `npm run test:check` | The checker against 29 testnet assets that are built to fool it |
| `npm run test:setup` | 28 setups on testnet: 15 to refuse, 3 to undo, 10 to complete |
| `npm run test:lock` | The whole demo without the app |
| `npm run test:resume` | The setup with failing requests and an interruption after each step |
| `npm run close -- CODE:ISSUER …` | The setup for your own testnet asset. Options are in [`tools/close.mjs`](tools/close.mjs) |
| `npm run ways` | Reproduces every way to mint on testnet |
| `npm run survey` | Repeats the mainnet survey |
| `npm run build:contracts` | Builds the contracts into `artifacts/` |
| `npm run deploy:demo` | Deploys your own copy of the demo |

## Prior work

Drawbridge builds on ideas from these projects:

- [Ceiling](https://github.com/mikemoulder/ceiling) first described an issuer's leftover ways to mint and scans mainnet for them. It has rolling limits per minter and a queue with a veto.
- [xERC20](https://github.com/defi-wonderland/xERC20) introduced a separate limit for each bridge, enforced by the token.
- [Lever](https://github.com/leverwatch/lever) showed how to read from a contract's code whether it can be replaced, and by whom.
- [Weakest Signer](https://github.com/RaceeyXo/weakest-signer) counts how many keys it takes to mint an asset.
- [MintGate](https://github.com/SURUJ404/stellarcontracts), [OpenZeppelin](https://github.com/OpenZeppelin/stellar-contracts/tree/main/examples/sac-admin-generic) and [Wormhole NTT](https://github.com/wormhole-foundation/native-token-transfers) have caps per minter or operator, or a queue for transfers over a limit.

Drawbridge adds two things. The checker states how much each way can mint before something stops it. And an oversized bridge mint is held through the calls that Axelar and LayerZero already make, where Ceiling, MintGate and xERC20 let it fail. See the [comparison with five bridge systems](docs/other-bridges.md).

## License

[Apache-2.0](LICENSE)
