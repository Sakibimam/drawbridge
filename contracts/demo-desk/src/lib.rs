//! DEMO ONLY. The guardian of the demo token. It lets every visitor press the
//! issuer's Cancel button, but only for the mint that the visitor forged.
#![no_std]

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env};

mod drawbridge {
    use super::*;
    use soroban_sdk::contractclient;

    #[contracttype]
    #[derive(Clone)]
    pub struct Hold {
        pub bridge: Address,
        pub to: Address,
        pub amount: i128,
        pub ready_at: u64,
        pub approved: bool,
        pub cancelled: bool,
    }

    #[allow(dead_code)]
    #[contractclient(name = "Client")]
    pub trait Drawbridge {
        fn held(env: Env, id: u32) -> Option<Hold>;
        fn cancel(env: Env, by: Address, id: u32);
    }
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    NotYours = 1,
}

#[contracttype]
enum Key {
    Drawbridge,
}

#[contract]
pub struct DemoDesk;

#[contractimpl]
impl DemoDesk {
    /// Drawbridge needs its guardian first, so it is linked afterwards, once.
    pub fn link(env: Env, drawbridge: Address) {
        let storage = env.storage().instance();
        if !storage.has(&Key::Drawbridge) {
            storage.set(&Key::Drawbridge, &drawbridge);
        }
    }

    pub fn cancel(env: Env, visitor: Address, id: u32) -> Result<(), Error> {
        visitor.require_auth();
        let address: Address = env.storage().instance().get(&Key::Drawbridge).unwrap();
        let drawbridge = drawbridge::Client::new(&env, &address);
        if drawbridge.held(&id).is_none_or(|hold| hold.to != visitor) {
            return Err(Error::NotYours);
        }
        drawbridge.cancel(&env.current_contract_address(), &id);
        Ok(())
    }
}
