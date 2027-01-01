# Security notes

Drawbridge has not been audited by a third party. It runs on testnet only, and the tools refuse to send transactions to mainnet.

## The co-signer

### What holds, and against whom

| Who is hacked | What the thief gets |
| --- | --- |
| The bridge's key | Nothing without a real deposit. A deposit pays once, its own amount, to its own receiver |
| The bridge's servers, also those that check deposits | The same. Drawbridge reads the other chain itself |
| The co-signer's server | Nothing alone. The network wants a second key, and the co-signer has one |
| The server that the co-signer reads the other chain from | With the bridge's key as well: up to one daily limit, and three in a week. The rest waits for the owner |
| Two of the three keys | Everything. No limit applies, because the network counts signatures and nothing else |

The limits are enforced by the co-signer, which follows the contract. The contract cannot stop a payment that two keys signed. It makes sure that everybody can see it: `npm run audit` finds payments that the rulebook did not allow, money that somebody took with a spending permission, and changes to the keys.

### How it fails

- **It cannot reach a chain.** Nothing is signed, and the bridge can ask again.
- **An answer gets lost.** The same transaction can be signed again. Another one for the same deposit is signed only after the first ended, and only if two servers say that it is not on the ledger. After a day a person has to look, because servers forget.
- **It is down for good.** The bridge's key and the backup key pay, and can remove the co-signer's key.

### Known limitations

- The reader for deposits trusts one server for each chain: Horizon for Stellar, one RPC server for Base. A bridge that runs this for real should use its own.
- On Base a deposit counts after three confirmations. That is quick, and it is not the finality of Ethereum.
- The co-signer writes refusals on Stellar as notes, one at a time. Some are left out, so the notes are no complete list.
- An approval by the owner lets a payout pass the limit at once. The deposit still has to be real.
- The audit starts at the last time that the keys were set to two of three. Somebody with two keys could set them again and hide what was before. The ledger still shows it.
- The rulebook's code is recognised by its hash. A contract could have been given false entries before it got that code. For your own wallet, create the rulebook with `npm run protect`.
- Somebody who had the wallet's key before could have allowed himself to spend from it. The setup, the server and the audit look for that, but public servers remember only about a week. For an older wallet they say so. A new wallet is safest.
- One deposit in one transaction. Receivers have to be plain accounts, so an exchange that needs a memo cannot be paid directly.
- The page in the browser makes its own test keys. It is a demo and no place for real ones.

## Tokens that bridges print

The rest of this page is about [the other half of Drawbridge](tokens.md).

## Guarantees

- No bridge can mint more than its limit in any window, or three limits in any seven windows, without an approval by the owner.
- An approval, a new bridge, a higher limit and a change of roles take effect only after a public wait.
- Any guardian can cancel a held mint, pause a bridge or stop a proposal. No guardian can mint.
- A change of the owner or the admin voids every earlier approval and proposal.

## How the setup locks an issuer

Locking an issuer cannot be undone, so [`tools/lock.mjs`](../tools/lock.mjs) works in this order:

1. It refuses any configuration that would leave nobody, or the wrong party, in charge.
2. One transaction replaces all keys of the issuer with one that is derived from the given keys. A key that was added in that moment is removed as well.
3. It reads all sales, spending permissions and other assets of the issuer again. If something must not be locked, it restores the original keys and explains why.
4. It revokes the permissions, hands the asset to Drawbridge and verifies the new admin.
5. It cancels all sales, removes the last key and runs the checker again.

After an interruption, running it again with the same keys continues. `--give-back` returns control to the given keys.

## Trust model of the checker

The checker says "closed" only when that is proven. In every other case it says "we cannot tell".

- Limits only count when the contract's code is listed in [`tools/known.mjs`](../tools/known.mjs).
- A code hash does not prove a contract's past, because settings can be stored before the code is replaced. A Drawbridge therefore has to come from the [foundry](../contracts/foundry/src/lib.rs).
- For a contract that somebody else controls, finding only locked accounts never counts as "closed".

## Testing

- **Unit and property tests.** 65 contract tests for this half and 37 for the rulebook. [`random.rs`](../contracts/drawbridge/tests/random.rs) plays months of random mints and changes, and checks the limits by their plain definition.
- **Testnet suites.** 29 assets that are built to fool the checker, 28 setups, and a setup that is interrupted after every step.
- **Adversarial review.** The contracts, the setup, the checker and the app went through several rounds of AI-assisted attacks. Reproduced findings were fixed, and the regressions are part of the suites above.

## Known limitations

- A compromised bridge can still mint up to its limit. Drawbridge caps the loss.
- Filling a limit makes honest transfers wait.
- If the owner's key is stolen and most guardians do not react during the wait, the attacker wins. If they do react, nothing is minted, but the owner cannot be replaced. The same applies to a lost key. The owner should be an account with several keys.
- A majority of the guardian keys can block every change for ever.
- The owner can freeze and claw back, if the issuer enabled those powers before the lock.
- A mint over the limit to a contract, including a contract wallet, is refused instead of held. The bridge can send it again when there is room.
- Bridge transfers that also call a contract are untested.
- The checker cannot see limits on other chains, agreements off the ledger, or several people behind one key. Spending permissions older than about seven days are reported as "we cannot tell", unless the issuer has been silent for half a year.
- The setup finds other assets of the same issuer in a public list. One that nobody holds, and whose contract is archived, could be missing there. This is untested.

## Reporting a vulnerability

Please do not put the details in a public issue. Open an issue that only asks for a private contact, and the maintainer will get back to you.
