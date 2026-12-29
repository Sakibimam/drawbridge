//! DEMO ONLY. An asset admin that cannot mint, until its owner replaces its code.
#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Address, BytesN, Env};

#[contracttype]
enum Key {
    Owner,
}

#[contract]
pub struct DemoUpgradable;

#[contractimpl]
impl DemoUpgradable {
    pub fn __constructor(env: Env, owner: Address) {
        env.storage().instance().set(&Key::Owner, &owner);
    }

    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        let owner: Address = env.storage().instance().get(&Key::Owner).unwrap();
        owner.require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash);
    }
}
