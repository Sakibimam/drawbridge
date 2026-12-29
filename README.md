# Drawbridge

The safety lock between a bridge and a Stellar token.

When a bridge is hacked, the thief makes it mint tokens that nobody paid for. Drawbridge sits between the bridge and the token. It gives each bridge its own limit. A mint over the limit is **held, not failed**, and the issuer can cancel it.

It is for anyone who issues a Stellar asset that a bridge can mint.

## Run the demo

You need Node 22.12 or newer. You do not need a wallet, Rust or test money.

```
npm ci
npm start
```

The page opens at http://localhost:5173. `npm run phone` also prints an address for a phone on the same Wi-Fi.

1. Press **Hack the bridge**. One transaction sends the same forged mint of 1,000,000 to two tokens. OPEN has no protection and prints it. SAFE is behind Drawbridge, which holds it.
2. Press **Cancel the forged mint**. You act as the issuer. The units were never created.
3. Press **Send 1 SAFE through Axelar**. This goes through the real Axelar testnet and takes about a minute.

## Check our claims

```
npm run prove
```

This only reads testnet. It compares the deployed code with `artifacts/`, checks that the old key is locked, and checks these transactions:

| What happened on testnet | Transaction |
|---|---|
| The issuer's own key mints 1 SAFE by itself, before the lock | [c8ef094c…](https://stellar.expert/explorer/testnet/tx/c8ef094c183f783b10ea848aaea8fb53d7cb811e1147d69585deeaeed9365617) |
| The issuer is locked | [374b35af…](https://stellar.expert/explorer/testnet/tx/374b35af8c69427c30b19d2641cacce37d6023fe4d99c4cffb0a425cdb150594) |
| 5 SAFE [sent over Axelar](https://stellar.expert/explorer/testnet/tx/6815ea12974e0ecdaddd18bcf801f1bd0a493843833074a2ca4139c90e9b2e02), under the limit: minted | [2feb13ca…](https://stellar.expert/explorer/testnet/tx/2feb13ca166a69f6b18182b32c474cc2113c2fd0b8c8eae1b8a243e08608bc70) |
| 150 SAFE [sent over Axelar](https://stellar.expert/explorer/testnet/tx/d69700104dfc312115364e204a0a0d1e3b16c0c3c6ea0f4d7728a41538124732), over the limit of 100: held, and Axelar's transaction still succeeds | [27a26cbd…](https://stellar.expert/explorer/testnet/tx/27a26cbd2e578070707b6a85517e88373107e8070b71d15bbd697d6f22b30218) |

Drawbridge on testnet: [`CD7SELTHPZLTKDAOQYQX7EEQZDG7QI4DQTTHUYE3KOHZS7PZFIHY3XM2`](https://stellar.expert/explorer/testnet/contract/CD7SELTHPZLTKDAOQYQX7EEQZDG7QI4DQTTHUYE3KOHZS7PZFIHY3XM2). All other addresses are in [`deployments/testnet.json`](deployments/testnet.json).

## How it works

```
Axelar     -- mint_from(bridge, to, amount) --+
                                              +--> Drawbridge --> Stellar asset
LayerZero  -- mint(to, amount, bridge) -------+        |
                                                       +--> held, if over the limit
```

Drawbridge holds the admin role of the asset, so a bridge can only mint through it. Axelar calls it as if it were the token. No bridge code changes.

- **Limit.** Each bridge has a limit for any rolling window, such as 1,000 a day. One hacked bridge does not touch the limit of another.
- **Hold.** A mint over the limit creates no units. The bridge's message completes, so an honest transfer is not stuck on the bridge.
- **If everybody sleeps.** A held mint is released only when it fits the limit, and then it uses the limit. A mint larger than the limit never passes without the owner.
- **Large honest transfers.** The owner approves them. They still wait, one hour in the demo, so the guardian can object.
- **Stopping is instant, allowing waits.** Cutting a limit, closing a bridge and cancelling happen at once. Adding a bridge, raising a limit, changing a role and leaving Drawbridge all wait in public first.
- **Two roles.** The owner runs the asset, including freeze and clawback. The guardian can only stop things.

The contract is in [`contracts/drawbridge/src`](contracts/drawbridge/src). The attacks we tried are in [`attacks.rs`](contracts/drawbridge/tests/attacks.rs).

## The old key

A Stellar issuer is a classic account. It can still mint after a contract becomes the asset's admin, and so can its extra signers, its open sell offers and its allowances. A contract cannot see this, so a tool does.

```
npm run scan -- CODE:ISSUER              # reads only, add --mainnet for a real asset
npm run lock -- CODE:ISSUER --drawbridge C... --key issuer.key
```

`lock` shows what it would do. With `--confirm` it closes every way in, locks the account for good, and scans again. It sends to testnet only. `npm run test:lock` sets five traps on testnet: with only the master key locked by hand, four still mint. After `lock`, none does.

## Who did this before us

- **[Ceiling](https://github.com/mikemoulder/ceiling)** is the closest project and does more than we do for people who mint by hand. It has rolling limits per minter, several guardians, a queue with a veto, and a switch-over tool that closes the issuer's leftovers. It described those leftovers before us.
- **[MintGate](https://github.com/SURUJ404/stellarcontracts)** is an asset admin with a cap per minter, pause, freeze and seize.
- **[xERC20 (ERC-7281)](https://github.com/defi-wonderland/xERC20)** brought a separate limit for each bridge to Ethereum tokens.
- **[OpenZeppelin](https://github.com/OpenZeppelin/stellar-contracts/tree/main/examples/sac-admin-generic)** has an example of a Stellar asset admin with a cap per operator.
- **[Wormhole NTT](https://wormhole.com/docs/products/token-transfers/native-token-transfers/concepts/security/)** queues transfers over its limit, for its own bridge.

**Our difference.** In Ceiling, MintGate and xERC20 a mint over the limit fails. In Ceiling the queue is a separate call that a bridge does not make, and its `mint` takes other arguments than Axelar and LayerZero send. Drawbridge speaks the calls that these bridges already make and turns an oversized one into a held mint.

## What is real, mocked and untested

- **Real:** both tokens, Drawbridge, every transaction in the demo, and the Axelar testnet with Axelar's own contracts.
- **Mocked:** the hacked bridge is our contract that anybody can make mint. A second demo contract is the guardian, so each visitor can cancel their own forged mint.
- **LayerZero is untested live.** Our unit tests make the same call as its `Mintable` interface. No LayerZero contract has minted through Drawbridge.
- **The Axelar transfer goes from Stellar to Axelar's hub and back to Stellar.** Axelar needs the token to be linked to one on another chain first. We linked it to a public Sepolia test token that we did not make. Nothing was sent there.
- **No outside audit.** Testnet only.

## What it does not stop

- A hacked bridge can still mint up to its limit. Drawbridge caps the loss.
- A thief who fills the limit makes honest transfers wait.
- If the owner's key is stolen and the guardian does not react during the wait, the thief wins.
- The owner can freeze and claw back at once, if the issuer turned those powers on before the lock. A stolen owner key can too.
- A stolen guardian key creates nothing, but it can block everything, including its own replacement. Use a multisig account or contract for both roles.
- It does not protect tokens that a bridge keeps locked in its own vault.

## Work on it

```
npm test                 # 30 contract tests and 5 tool tests, needs Rust 1.97
npm run test:lock        # the lock against real traps on testnet, about a minute
npm run build:contracts  # needs the target wasm32v1-none
npm run deploy:demo      # your own copy of the demo, about 4 minutes
```

License: [Apache-2.0](LICENSE)
