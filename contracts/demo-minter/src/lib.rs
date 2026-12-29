//! DEMO ONLY. An asset admin that mints whatever anybody asks for. It plays a
//! hacked bridge, and the code that a thief installs in `demo-upgradable`.
#![no_std]

use soroban_sdk::{contract, contractimpl, token::StellarAssetClient, Address, Env};

#[contract]
pub struct DemoMinter;

#[contractimpl]
impl DemoMinter {
    pub fn print(env: Env, token: Address, to: Address, amount: i128) {
        StellarAssetClient::new(&env, &token).mint(&to, &amount);
    }
}
