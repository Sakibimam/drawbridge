# How others limit minting, and what we took from them

We read the code or the documentation of five systems on 29 December 2026.

- **VERIFIED** means that we read it in the linked code or on the ledger.
- **INFERRED** means that it follows from what we read, but we did not test it.
- **REPORTED** means that the press wrote it. We did not check the chain.

| | Limit counts | A mint over the limit | Better than Drawbridge | What still fails |
|---|---|---|---|---|
| [xERC20](https://github.com/defi-wonderland/xERC20/blob/main/solidity/contracts/XERC20.sol) | per bridge, refills over one day | reverts | Simple, known and already used. Limits burning too | The bucket can be emptied and refill, so almost two limits fit in one day |
| [Wormhole NTT](https://github.com/wormhole-foundation/native-token-transfers/blob/main/evm/src/NttManager/NttManager.sol) | per source chain | waits in a queue | Separate limit for each source chain. Transfers out make room for transfers in | After the wait, anybody can release the full amount, however large. To stop one, the whole manager has to be paused |
| [LayerZero OFT on Stellar](https://docs.layerzero.network/v2/developers/stellar/oft/overview) | per chain and direction | fails, can be retried | Works on Stellar today, inside the bridge. Net or gross counting | Optional. Without a limit there is none |
| [Axelar token service on Stellar](https://github.com/axelarnetwork/axelar-amplifier-stellar/blob/main/contracts/stellar-interchain-token-service/src/flow_limit.rs) | per token, net, in fixed periods of 6 hours | fails, can be retried | Built in, a separate operator can set it | Optional. Around the change of a period two limits fit. A single transfer above the limit never fits |
| [Chainlink CCIP](https://github.com/smartcontractkit/chainlink-ccip/blob/main/chains/evm/contracts/libraries/RateLimiter.sol) | token bucket per lane and direction | reverts and says how long to wait | A separate role for limits, and a [written emergency routine](https://docs.chain.link/ccip/concepts/rate-limit-management/emergency-actions) | A bucket allows almost two limits in one refill time. We found no live Stellar lane |

The table is VERIFIED, except for "almost two limits", which is INFERRED from
the refill formulas.

## What all of them share

1. **The limit lives inside one bridge.** An issuer with two bridges has two
   admin panels, and the issuer's own keys pass by both. xERC20 is the exception,
   because the token itself counts. Drawbridge does that for Stellar assets.
2. **A limit is optional.** On Stellar mainnet we found bridged tokens without
   one. See [the survey](mainnet-survey.md).
3. **A quiet theft fits under the limit.** Someone who controls a bridge can take
   one limit each period until a person notices.

## What we copied

| Idea | From | In Drawbridge |
|---|---|---|
| Each bridge has its own limit, kept by the token | xERC20 | `set_limit`, `room` |
| A mint over the limit waits, and the message completes | Wormhole NTT | `held`, `release` |
| Tell people when it arrives | CCIP, Wormhole NTT | `outlook` |
| Roles that can only stop things | CCIP, Ceiling | guardians |
| Slam one bridge shut in an emergency | CCIP | `close`, and `cancel` pauses the bridge |

## What we do differently

- Waiting never beats the limit. A held mint that is larger than the limit needs
  the owner, and then waits again so that a guardian can object.
- No window of 24 hours sees more than one limit, wherever it starts. We count in
  25 slots instead of a bucket that refills.
- Seven windows see at most three limits. A quiet theft runs into holds on the
  fourth day, and a hold is an event that somebody can watch.

## What we could not copy

- **Limits per source chain.** Neither Axelar nor LayerZero tells the token which
  chain a mint came from.
- **Room from transfers out.** It lets a thief print, send away and print again.
  We left it out on purpose.

## Forged mints that happened

All REPORTED. We found no official report that credits a rate limit for a small
loss, so we do not claim that either.

- February 2022, Wormhole: [120,000 wETH](https://www.halborn.com/blog/post/explained-the-wormhole-hack-february-2022) without backing on Solana.
- April 2026, Hyperbridge: [one billion bridged DOT](https://www.coindesk.com/tech/2026/04/13/attacker-mints-usd1-billion-polkadot-tokens-on-ethereum-ends-up-stealing-just-usd250-000) on Ethereum.
- August 2026, The Sandbox: [unbacked SAND](https://thedefiant.io/news/hacks/the-sandbox-says-it-contained-bridge-exploit-that-minted-unbacked-sand-on-base-and-bsc) on Base and BSC. Reports disagree about the amount.
- October 2026, Cysic: [ten million CYS](https://www.coingabbar.com/en/cysic-bridge-exploit-10m-forged-tokens-post-mortem) on BSC.

A lower limit would not have repaired any of these bridges. It would have decided
how much could be printed before somebody noticed.
