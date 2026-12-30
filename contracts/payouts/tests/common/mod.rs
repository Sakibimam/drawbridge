#![allow(dead_code)]
use payouts::{Config, Payouts, PayoutsClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    vec, Address, BytesN, Env,
};

pub const DAY: u64 = 86_400;
pub const WAIT: u64 = 3_600;
pub const LIMIT: i128 = 1_000;

pub struct World {
    pub env: Env,
    pub gate: PayoutsClient<'static>,
    pub config: Config,
    pub alice: Address,
}

impl World {
    pub fn new() -> Self {
        Self::with_limit(LIMIT)
    }

    pub fn with_limit(limit: i128) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_800_000_000);
        let config = config(&env);
        let gate = env.register(Payouts, (config.clone(), limit));
        Self {
            gate: PayoutsClient::new(&env, &gate),
            alice: Address::generate(&env),
            config,
            env,
        }
    }

    /// A different deposit for every number.
    pub fn deposit(&self, n: u32) -> BytesN<32> {
        let mut bytes = [0; 32];
        bytes[..4].copy_from_slice(&n.to_be_bytes());
        BytesN::from_array(&self.env, &bytes)
    }

    pub fn wait(&self, secs: u64) {
        let now = self.now();
        self.env.ledger().set_timestamp(now + secs);
    }

    pub fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }
}

pub fn config(env: &Env) -> Config {
    Config {
        wallet: Address::generate(env),
        token: Address::generate(env),
        owner: Address::generate(env),
        guardians: vec![env, Address::generate(env), Address::generate(env)],
        cosigner: Address::generate(env),
        window: DAY,
        wait: WAIT,
    }
}
