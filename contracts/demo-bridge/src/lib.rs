//! DEMO ONLY. A bridge that is already hacked: anybody can make it mint.
//!
//! It sends the same forged message to two tokens in one transaction. One token
//! trusts the bridge directly, the other sits behind Drawbridge.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, token::StellarAssetClient, Address, Env,
};

/// Seven decimals, like every classic Stellar asset.
const UNIT: i128 = 10_000_000;
pub const HONEST: i128 = UNIT;
pub const FORGED: i128 = 1_000_000 * UNIT;

#[contractclient(name = "DrawbridgeClient")]
pub trait Drawbridge {
    fn mint_from(env: Env, spender: Address, to: Address, amount: i128);
    fn held_count(env: Env) -> u32;
}

#[contracttype]
enum Key {
    Plain,
    Drawbridge,
}

#[contract]
pub struct DemoBridge;

#[contractimpl]
impl DemoBridge {
    /// `plain` is a token that has this bridge as its admin.
    pub fn __constructor(env: Env, plain: Address, drawbridge: Address) {
        env.storage().instance().set(&Key::Plain, &plain);
        env.storage().instance().set(&Key::Drawbridge, &drawbridge);
    }

    /// An ordinary transfer of one unit. Both tokens arrive.
    pub fn send(env: Env, visitor: Address) {
        deliver(&env, visitor, HONEST);
    }

    /// The forged message. Returns the id of the held mint.
    pub fn hack(env: Env, visitor: Address) -> u32 {
        deliver(&env, visitor, FORGED).held_count()
    }
}

fn deliver(env: &Env, visitor: Address, amount: i128) -> DrawbridgeClient<'_> {
    visitor.require_auth();
    let plain: Address = env.storage().instance().get(&Key::Plain).unwrap();
    let drawbridge: Address = env.storage().instance().get(&Key::Drawbridge).unwrap();
    let drawbridge = DrawbridgeClient::new(env, &drawbridge);
    StellarAssetClient::new(env, &plain).mint(&visitor, &amount);
    drawbridge.mint_from(&env.current_contract_address(), &visitor, &amount);
    drawbridge
}
