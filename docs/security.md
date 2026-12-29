# Security notes

Drawbridge has not been audited by a third party. It runs on testnet only, and the tools refuse to send transactions to mainnet.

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

- **Unit and property tests.** 65 contract tests. [`random.rs`](../contracts/drawbridge/tests/random.rs) plays months of random mints and changes, and checks the limits by their plain definition.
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
- Assets that a bridge keeps in its own vault are not protected.
- The checker cannot see limits on other chains, agreements off the ledger, or several people behind one key. Spending permissions older than about seven days are reported as "we cannot tell", unless the issuer has been silent for half a year.
- The setup finds other assets of the same issuer in a public list. One that nobody holds, and whose contract is archived, could be missing there. This is untested.

## Reporting a vulnerability

Please do not put the details in a public issue. Open an issue that only asks for a private contact, and the maintainer will get back to you.
