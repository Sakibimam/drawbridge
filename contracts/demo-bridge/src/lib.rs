//! DEMO ONLY. A bridge that is already hacked: anybody can make it mint.
//!
//! `forge` is one call, with the same arguments before and after an asset moves
//! behind Drawbridge. Only the answer changes.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype,
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, Env,
};

#[contractclient(name = "DrawbridgeClient")]
pub trait Drawbridge {
    fn mint_from(env: Env, spender: Address, to: Address, amount: i128);
    fn held_count(env: Env) -> u32;
}

#[contracttype]
enum Key {
    Issuer(Address),
}

#[contract]
pub struct DemoBridge;

#[contractimpl]
impl DemoBridge {
    /// Connects a new test asset in the way that is easy and unsafe: the bridge
    /// becomes the admin, and a spending permission from the test phase stays.
    pub fn connect(
        env: Env,
        issuer: Address,
        asset: Bytes,
        tester: Address,
        allowance: i128,
        until: u32,
    ) -> Address {
        issuer.require_auth();
        let token = env.deployer().with_stellar_asset(asset).deploy();
        TokenClient::new(&env, &token).approve(&issuer, &tester, &allowance, &until);
        StellarAssetClient::new(&env, &token).set_admin(&env.current_contract_address());
        env.storage()
            .persistent()
            .set(&Key::Issuer(token.clone()), &issuer);
        token
    }

    /// The issuer moves its asset to another admin, such as Drawbridge.
    pub fn hand_over(env: Env, token: Address, admin: Address) {
        let issuer: Address = env
            .storage()
            .persistent()
            .get(&Key::Issuer(token.clone()))
            .unwrap();
        issuer.require_auth();
        StellarAssetClient::new(&env, &token).set_admin(&admin);
    }

    /// A message that nobody sent on any other chain. Returns the id of the held
    /// mint if the asset is behind Drawbridge, whether this one was held or not.
    pub fn forge(env: Env, token: Address, to: Address, amount: i128) -> Option<u32> {
        let me = env.current_contract_address();
        let asset = StellarAssetClient::new(&env, &token);
        let admin = asset.admin();
        if admin == me {
            asset.mint(&to, &amount);
            return None;
        }
        let drawbridge = DrawbridgeClient::new(&env, &admin);
        drawbridge.mint_from(&me, &to, &amount);
        Some(drawbridge.held_count())
    }
}
