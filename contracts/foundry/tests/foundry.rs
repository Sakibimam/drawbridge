use foundry::{Foundry, FoundryClient};
use soroban_sdk::{testutils::Address as _, vec, Address, BytesN, Env};

const DRAWBRIDGE: &[u8] = include_bytes!("../../../artifacts/drawbridge.wasm");

#[test]
fn it_only_vouches_for_what_it_created() {
    let env = Env::default();
    let code = env.deployer().upload_contract_wasm(DRAWBRIDGE);
    let foundry = FoundryClient::new(&env, &env.register(Foundry, (code.clone(),)));
    let somebody = || Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(somebody()).address();
    let (owner, bridge) = (somebody(), somebody());
    let guardians = vec![&env, somebody(), somebody()];
    let bridges = vec![&env, (bridge, 1_000i128)];
    let salt = BytesN::from_array(&env, &[7; 32]);
    let made = foundry.make(&salt, &token, &owner, &guardians, &86_400, &3_600, &bridges);
    assert!(foundry.made(&made));

    // The same code and the same settings, but created by somebody else.
    let copy = env.register(
        DRAWBRIDGE,
        (
            token.clone(),
            owner.clone(),
            guardians.clone(),
            86_400u64,
            3_600u64,
            bridges.clone(),
        ),
    );
    assert!(!foundry.made(&copy));

    // The same salt cannot be used again.
    assert!(foundry
        .try_make(&salt, &token, &owner, &guardians, &86_400, &3_600, &bridges)
        .is_err());
}
