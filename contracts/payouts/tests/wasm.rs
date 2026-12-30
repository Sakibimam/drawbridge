//! The other tests run the Rust code directly. These run the built contract.
mod common;
use common::*;
use payouts::{PayoutsClient, State};
use soroban_sdk::Env;

#[test]
fn the_built_contract_does_the_same() {
    let native = World::new();
    let env: Env = native.env.clone();
    let wasm: &[u8] = include_bytes!("../../../artifacts/payouts.wasm");
    let id = env.register(wasm, (native.config.clone(), LIMIT));
    let w = World {
        gate: PayoutsClient::new(&env, &id),
        ..native
    };
    assert_eq!(w.gate.request(&w.deposit(5), &w.alice, &1), State::Cleared);
    let until = w.now() + 60;
    let admit = |n: u32, amount: i128| {
        w.gate
            .admit(&w.deposit(n), &w.alice, &amount, &w.deposit(77), &until)
    };
    assert_eq!(admit(1, 400), State::Cleared);
    assert!(matches!(admit(1, 400), State::Signed(_)));
    assert_eq!(admit(2, 5_000), State::Held);
    w.gate.approve(&w.deposit(2));
    assert_eq!(admit(2, 5_000), State::Cleared);
    assert_eq!(w.gate.latest(&0).len(), 3);
}
