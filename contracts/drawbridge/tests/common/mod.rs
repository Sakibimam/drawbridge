#![allow(dead_code)]
use drawbridge::{Drawbridge, DrawbridgeClient};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype,
    testutils::{Address as _, Ledger, StellarAssetContract},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env,
};

pub const DAY: u64 = 86_400;
pub const WAIT: u64 = 3_600;
pub const LIMIT: i128 = 1_000;

/// A bridge written like the real ones: it knows only the token interface it
/// was built for, and signs as itself.
#[contract]
pub struct FakeAxelarManager;

/// What Axelar's token manager calls on a `MintBurnFrom` token.
#[contractclient(name = "AxelarTokenClient")]
pub trait AxelarToken {
    fn mint_from(env: Env, spender: Address, to: Address, amount: i128);
}

#[contractimpl]
impl FakeAxelarManager {
    pub fn give(env: Env, token: Address, to: Address, amount: i128) {
        let me = env.current_contract_address();
        AxelarTokenClient::new(&env, &token).mint_from(&me, &to, &amount);
    }
}

#[contract]
pub struct FakeOft;

#[contracttype]
enum OftKey {
    Minter,
}

/// Copied from LayerZero's `mintable.rs`: recipient, amount, operator.
#[contractclient(name = "MintableClient")]
pub trait Mintable {
    fn mint(env: Env, to: Address, amount: i128, operator: Address);
}

#[contractimpl]
impl FakeOft {
    pub fn __constructor(env: Env, minter: Address) {
        env.storage().instance().set(&OftKey::Minter, &minter);
    }
    pub fn credit(env: Env, to: Address, amount: i128) {
        let minter: Address = env.storage().instance().get(&OftKey::Minter).unwrap();
        let me = env.current_contract_address();
        MintableClient::new(&env, &minter).mint(&to, &amount, &me);
    }
}

pub struct World {
    pub env: Env,
    pub asset: StellarAssetContract,
    pub token: TokenClient<'static>,
    pub gate: DrawbridgeClient<'static>,
    pub owner: Address,
    pub guardian: Address,
    /// Two more guardians, who sleep unless a test wakes them.
    pub others: [Address; 2],
    pub axelar: FakeAxelarManagerClient<'static>,
    pub layerzero: FakeOftClient<'static>,
    pub holder: Address,
}

impl World {
    /// Two bridges with a limit of 1,000 a day each, and Drawbridge in control.
    pub fn new() -> Self {
        let w = Self::before_control();
        StellarAssetClient::new(&w.env, &w.token.address).set_admin(&w.gate.address);
        w
    }

    pub fn before_control() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_800_000_000);
        let asset = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let token = asset.address();
        let (owner, guardian) = (Address::generate(&env), Address::generate(&env));
        let others = [Address::generate(&env), Address::generate(&env)];
        let axelar = env.register(FakeAxelarManager, ());
        let gate = env.register(
            Drawbridge,
            (
                token.clone(),
                owner.clone(),
                vec![&env, guardian.clone(), others[0].clone(), others[1].clone()],
                DAY,
                WAIT,
                vec![&env, (axelar.clone(), LIMIT)],
            ),
        );
        let layerzero = env.register(FakeOft, (gate.clone(),));
        let w = Self {
            token: TokenClient::new(&env, &token),
            gate: DrawbridgeClient::new(&env, &gate),
            axelar: FakeAxelarManagerClient::new(&env, &axelar),
            layerzero: FakeOftClient::new(&env, &layerzero),
            holder: Address::generate(&env),
            asset,
            owner,
            guardian,
            others,
            env,
        };
        assert_eq!(w.gate.set_limit(&layerzero, &LIMIT), None);
        w
    }

    /// A message arrives over Axelar for the usual holder.
    pub fn axelar(&self, amount: i128) {
        self.axelar.give(&self.gate.address, &self.holder, &amount);
    }

    pub fn balance(&self) -> i128 {
        self.token.balance(&self.holder)
    }

    pub fn wait(&self, secs: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + secs);
    }
}
