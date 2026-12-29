//! Creates Drawbridges and remembers which ones it created.
//!
//! The code of a contract proves nothing about its past. Somebody can write
//! settings into a contract of their own, for example a bridge that no list
//! shows, and then give it the code of Drawbridge. Afterwards it looks genuine.
//! One that was created here had this code from the start, and Drawbridge cannot
//! change its code. So everything it stores was written by its own rules.
#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Address, BytesN, Env, IntoVal, Val, Vec};

#[contracttype]
enum Key {
    Code,
    Made(Address),
}

#[contract]
pub struct Foundry;

#[contractimpl]
impl Foundry {
    /// `code` is the hash of the only code that this contract ever uses.
    pub fn __constructor(env: Env, code: BytesN<32>) {
        env.storage().instance().set(&Key::Code, &code);
    }

    /// Creates a Drawbridge. Anybody can, for any asset, because it has no power
    /// before the admin of the asset hands over. The arguments after `salt` are
    /// those of Drawbridge.
    #[allow(clippy::too_many_arguments)]
    pub fn make(
        env: Env,
        salt: BytesN<32>,
        token: Address,
        owner: Address,
        guardians: Vec<Address>,
        window: u64,
        wait: u64,
        bridges: Vec<(Address, i128)>,
    ) -> Address {
        let settings: Vec<Val> = (token, owner, guardians, window, wait, bridges).into_val(&env);
        let id = env
            .deployer()
            .with_current_contract(salt)
            .deploy_v2(Self::code(env.clone()), settings);
        let key = Key::Made(id.clone());
        env.storage().persistent().set(&key, &());
        let longest = env.storage().max_ttl();
        env.storage()
            .persistent()
            .extend_ttl(&key, longest, longest);
        env.storage().instance().extend_ttl(longest / 2, longest);
        id
    }

    /// Whether this contract created `id`.
    pub fn made(env: Env, id: Address) -> bool {
        env.storage().persistent().has(&Key::Made(id))
    }

    pub fn code(env: Env) -> BytesN<32> {
        env.storage().instance().get(&Key::Code).unwrap()
    }
}
