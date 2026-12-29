# Drawbridge

**How many ways can someone print your token? And how much before anything stops them?**

Drawbridge answers both questions for any token on Stellar. Then it closes the ways that should not be open.

- **Check.** Paste a token and see every way to print it, in plain words. No wallet.
- **Close.** One setup closes the unsafe ways, puts each bridge under a limit and runs the check again.
- **Hold.** A mint over the limit is held, not lost. Any guardian can cancel it, which also pauses that bridge. No guardian can ever print.

It is for teams that issue a token on Stellar, above all if a bridge can mint it, and for everybody who wants to know what they hold.

## Run the demo

You need Node 22.12 or newer. You do not need a wallet, Rust or test money.

```
npm ci
npm start
```

The page opens at http://localhost:5173. `npm run phone` also prints an address for a phone on the same Wi-Fi.

1. **Check a token.** Press USDC, or type any name. This reads Stellar's mainnet and sends nothing.
2. **Hack one.** Press *Make my test token*. You get your own token on testnet. Its main key is locked, and you still print 4,000,000 in four ways.
3. **Close the doors.** One button creates a Drawbridge for your token, closes the other ways and checks again.
4. **Watch the same hack fail.** The same four thefts print 0. The stolen key and the spending permission are refused, and nobody sells any more. The bridge's forged mint is held, and you cancel it as a guardian.

The whole round takes about two minutes. Everything happens on testnet. The thefts that worked, and each step of the repair, get a link to their transaction.

## What the check finds

`npm run ways` reproduces each of these on testnet with a token whose main key is locked. The links are thefts that worked.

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

It also tried four things that look dangerous and that the network refused: a payment signed by the main key before the lock, a contract call signed by it before the lock, a token contract that somebody creates after the lock, and thresholds of zero without any key.

For contracts, the check reads who can mint, the limit of each bridge, who can lift that limit, who can add a minter, who can name another admin and who can replace the code. A limit that one key can lift is no limit, so both are shown. It knows the contracts of Circle, Paxos, LayerZero, Axelar and Solv, and Drawbridge, by the hash of their code. For Drawbridge that is not enough, because settings could be hidden in a contract before it gets that code. So a small [foundry](contracts/foundry/src/lib.rs) creates each Drawbridge, and the check only believes those. **When it does not know a contract, it says "we cannot tell".**

```
npm run check -- USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN
npm run check -- CODE:ISSUER --testnet
```

## What we found on mainnet

On 2026-12-29 we read the 994 classic assets among the 1000 best rated on StellarExpert.

- **543 of 994** have an issuer whose own keys can still print any amount. For 491, one key is enough.
- **444** issuers are locked. We checked 444 of them in full, and for 434 nobody can print any more by any way that we know. Forgotten leftovers are rare.
- **Bridges are the larger question.** We recognised a bridge that may mint for 11 tokens. For 6, no limit is set on Stellar. For 2 more, the limit is larger than everything that exists.

These are facts from the ledger, not judgements. One key can be shared by several people, an issuer that can print is normal for a stablecoin, and other chains may have limits that we cannot see.

[Counts, method and the bridged tokens](docs/mainnet-survey.md).

## How Drawbridge works

```
Axelar     -- mint_from(bridge, to, amount) --+
                                              +--> Drawbridge --> Stellar asset
LayerZero  -- mint(to, amount, bridge) -------+        |
                                                       +--> held, if over the limit
```

Drawbridge holds the admin role of the asset, so a bridge can only mint through it. Axelar calls it as if it were the token. No bridge code changes.

- **Limit.** Each bridge has a limit for any 24 hours, and three times that for any seven days. One hacked bridge does not touch the limit of another.
- **Quiet thefts get loud.** A thief who stays just under the limit runs into holds on the fourth day.
- **Hold.** The bridge's message completes, so an honest transfer is not stuck on the bridge. The page shows its owner when it can arrive, or who has to act. If only a part fits under the limit, that part can go ahead.
- **If everybody sleeps.** A mint larger than the limit never passes without the owner.
- **Stopping is instant, allowing waits.** Cutting a limit, pausing a bridge and cancelling happen at once. Approving a large mint, adding a bridge, raising a limit and changing a role wait in public first.
- **Owner and guardians.** The owner runs the asset. Two to nine guardians can each stop things alone. Replacing the guardians takes seven waits if one of them objects, and most of them together can stop it. So one stolen guardian key cannot stay, and one stolen owner key cannot get rid of them quickly.
- **A limit that fits.** The check suggests one from the mints of the last 7 days: twice the busiest day.

The contract is in [`contracts/drawbridge/src`](contracts/drawbridge/src). The attacks we tried are in [`attacks.rs`](contracts/drawbridge/tests/attacks.rs).

## How the setup locks an issuer

This cannot be undone, so [`lock.mjs`](tools/lock.mjs) first refuses everything that would leave nobody, or the wrong person, in charge. Then one transaction replaces all keys of the issuer by one that only the setup has, made from the keys you gave. From then on nobody can add a sale or a permission. It takes back what it finds, hands the asset to Drawbridge and removes that last key. If something is there that it must not lock, it gives all keys back and says why. If it breaks off, run it again with the same keys, or take them back with `--give-back`.

## How we tried to break it

We had AI agents that had not seen the code before attack the contract, the setup, the checker and the page. We fixed what they proved and sent new ones. What they broke:

- **The checker said "There is no way to print" about tokens that they then printed.** They used real bridge code with hostile settings: an owner who had offered the contract to somebody else, a chain of roles, an admin account that a secret word can sign for. So the rule changed. For a contract that somebody else controls, finding only locked people now means "we cannot tell", never "closed". 29 tokens that try to fool it are still on testnet, and `npm run test:check` asks about them all.
- **It believed a Drawbridge with a hidden bridge.** Somebody had written that bridge into a contract of their own and then gave it our code. That is why the foundry exists.
- **The setup locked issuers with nobody, or the wrong person, in charge.** `npm run test:setup` tries 15 of these mistakes. All are refused before the issuer is locked.
- **A program that kept selling got past the setup.** The sale was there after the lock, and nobody could end it any more. Now the keys go first.
- **Then it could get stuck with those keys.** If another program changed the asset at the wrong moment, the setup refused to go on and nobody could sign any more. Now it gives the keys back.
- **In the contract, nobody got more than the limit out.** They did find honest transfers that waited for ever, and an expired change that came back to life. Those are tests in [`attacks.rs`](contracts/drawbridge/tests/attacks.rs) now.

[`random.rs`](contracts/drawbridge/tests/random.rs) plays months of random mints and changes against the limits. It checks them by their plain definition, without the contract's own code.

## Check our claims

```
npm run prove
```

This only reads testnet. It compares the deployed code with `artifacts/`, runs the checker on our own token, and checks these transactions:

| What happened | Transaction |
| --- | --- |
| Issuer key can mint before the lock | [see it](https://stellar.expert/explorer/testnet/tx/c56c71df02cdde366a1134fe46569355a91a8620a46d723ec2ff773efa10a30c) |
| Issuer locked | [see it](https://stellar.expert/explorer/testnet/tx/dd1905840b499bcfb2213a19b2ebbf9822a835a763a216ee22873c20b7db7030) |
| Linked on Axelar | [see it](https://stellar.expert/explorer/testnet/tx/0222be5e7cca5de6025e541456e3daf4e9472573bca8b30a508d80d3310eed2f) |
| 5 SAFE sent over Axelar | [see it](https://stellar.expert/explorer/testnet/tx/1de84245a6d24ad7705206f8e06293e1532307c91e9f001055a746ab3a17b01a) |
| 150 SAFE sent over Axelar | [see it](https://stellar.expert/explorer/testnet/tx/97c9d51c9330f83f63492bd8438e335f107e50364a0b2d291d8aee5e0b0291dd) |
| 5 SAFE minted | [see it](https://stellar.expert/explorer/testnet/tx/0e1540530d61befc89f57997b4c687ed997838028d5b6176ca292c981fb0330d) |
| 150 SAFE held | [see it](https://stellar.expert/explorer/testnet/tx/2fdb33c0453ccb7775bbf208956c3a3ee74af0df2b6851437140d1b0a56f6e0e) |

## Who did this before us

- **[Ceiling](https://github.com/mikemoulder/ceiling)** described an issuer's leftover ways to mint before us, and scans mainnet for them. It has rolling limits per minter, several guardians, and a queue with a veto. For people who mint by hand it does more than we do.
- **[xERC20](https://github.com/defi-wonderland/xERC20)** brought a separate limit for each bridge to Ethereum tokens. Our limits are its idea.
- **[Weakest Signer](https://github.com/RaceeyXo/weakest-signer)** counts how many stolen keys it takes to print a token, and traces several of the same contracts.
- **[Lever](https://github.com/leverwatch/lever)** showed that a contract's code tells whether it can be replaced, and that a simulation tells by whom. We use both ideas.
- **[MintGate](https://github.com/SURUJ404/stellarcontracts)**, **[OpenZeppelin](https://github.com/OpenZeppelin/stellar-contracts/tree/main/examples/sac-admin-generic)** and **[Wormhole NTT](https://github.com/wormhole-foundation/native-token-transfers)** have a cap per minter, a cap per operator and a queue for transfers over a limit.

**What is new here.** The check says *how much* each way can print before something stops it, from a sale to a bridge's limit, compared with everything that exists. On the protection side, a bridge's oversized mint becomes a held mint through the calls that Axelar and LayerZero already make. In Ceiling, MintGate and xERC20 it fails. [How we compare with five bridge systems](docs/other-bridges.md).

## What is real, mocked and untested

- **Real:** the checker reads mainnet. The tokens, Drawbridge and all transactions of the demo are on testnet. The Axelar step uses Axelar's own testnet.
- **Mocked:** the hacked bridge is our own contract that anybody can make mint.
- **LayerZero is untested live.** The checker reads its bridges on mainnet. For minting, only our unit tests make its call.
- **The Axelar transfer goes from Stellar to Axelar's hub and back to Stellar.** Axelar needs a link to a token on another chain first. We linked to a public Sepolia test token that somebody else made. Nothing was sent there.
- **No outside audit.** Drawbridge runs on testnet only, and our tools refuse to send to mainnet.

## What it does not do

- A hacked bridge can still print up to its limit. Drawbridge caps the loss.
- A thief who fills the limit makes honest transfers wait. So does somebody who moves enough real money to fill it.
- If the owner's key is stolen and most guardians do not react during the wait, the thief wins. If they do react, the thief prints nothing, but nobody can replace the owner any more. The same is true for a lost key. Use an account with several keys as the owner.
- Most of the guardian keys together can block every change for ever. With two or three guardians, that is two stolen keys.
- The owner can freeze and claw back at once, if the issuer turned those powers on before the lock.
- The check cannot see limits on other chains, agreements off the ledger, or several people behind one key. It cannot see spending permissions that are older than about 7 days, unless the issuer has been silent for half a year. It says so each time.
- A mint over the limit that goes to a contract is refused, not held, because the contract could be told that the units are there. The bridge can send it again when there is room. This also applies to people with a contract wallet.
- A bridge transfer that also calls a contract is untested. Axelar would give that contract the address of Drawbridge as the token, and Drawbridge has no `transfer`.
- The setup finds other assets of the same issuer in a public list. One that nobody holds, and whose contract the network has put to sleep, could be missing there. We did not test that.
- It does not protect tokens that a bridge keeps in its own vault.

## Work on it

```
npm test                 # 65 contract tests and 19 tool tests, needs Rust 1.97
npm run test:check       # the checker against 29 tokens on testnet that try to fool it
npm run test:lock        # the whole demo without the page, about 100 seconds
npm run test:setup       # setups to refuse, to undo, and difficult ones that have to work
npm run test:resume      # the setup with lost requests, broken off after each step
npm run close -- CODE:ISSUER ...   # the setup for your own testnet token, see tools/close.mjs
npm run survey           # the mainnet counts, reads only, about half an hour
npm run build:contracts  # needs the target wasm32v1-none
npm run deploy:demo      # your own copy of the demo, about 3 minutes
node tools/deploy-foundry.mjs   # only after a change to the Drawbridge contract
```

License: [Apache-2.0](LICENSE)
