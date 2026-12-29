//! What Drawbridge does when nobody attacks it.
mod common;
use common::*;
use drawbridge::{Change, Drawbridge, Error};
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient, Address};

#[test]
fn both_bridges_mint_through_the_interface_they_already_use() {
    let w = World::new();
    w.axelar(400);
    w.layerzero.credit(&w.holder, &300);
    assert_eq!(w.balance(), 700);
    assert_eq!(w.gate.room(&w.axelar.address).unwrap().room, 600);
    assert_eq!(w.gate.room(&w.layerzero.address).unwrap().room, 700);
}

#[test]
fn an_oversized_transfer_is_held_and_the_bridge_call_succeeds() {
    let w = World::new();
    // Would panic if the call failed, and the message would be stuck.
    w.axelar(1_001);
    assert_eq!(w.balance(), 0);
    let hold = w.gate.held(&1).unwrap();
    assert_eq!((hold.amount, hold.to), (1_001, w.holder.clone()));
    // Holding uses nothing, so the next honest transfer still arrives.
    w.axelar(1_000);
    assert_eq!(w.balance(), 1_000);
}

#[test]
fn a_transfer_that_only_came_at_a_busy_time_needs_nobody() {
    let w = World::new();
    w.axelar(900);
    w.axelar(200);
    assert_eq!(w.balance(), 900);
    assert_eq!(w.gate.try_release(&1), Err(Ok(Error::TooEarly)));
    w.wait(WAIT);
    assert_eq!(w.gate.try_release(&1), Err(Ok(Error::OverLimit)));
    w.wait(DAY + 2 * WAIT);
    w.gate.release(&1);
    assert_eq!(w.balance(), 1_100);
    assert_eq!(w.gate.room(&w.axelar.address).unwrap().used, 200);
    assert_eq!(w.gate.try_release(&1), Err(Ok(Error::NoSuchHold)));
}

#[test]
fn the_owner_can_let_a_large_honest_transfer_pass() {
    let w = World::new();
    w.axelar(50_000);
    w.gate.approve(&1);
    assert_eq!(w.gate.try_release(&1), Err(Ok(Error::TooEarly)));
    w.wait(WAIT);
    w.gate.release(&1);
    assert_eq!(w.balance(), 50_000);
    // It had its own approval, so it did not use up the daily limit.
    w.axelar(1_000);
    assert_eq!(w.balance(), 51_000);
}

#[test]
fn a_wrong_cancel_can_be_undone() {
    let w = World::new();
    w.axelar(50_000);
    w.gate.cancel(&w.guardian, &1);
    assert_eq!(w.gate.try_approve(&1), Err(Ok(Error::Cancelled)));
    w.gate.reopen(&1);
    w.gate.approve(&1);
    w.wait(WAIT);
    w.gate.release(&1);
    assert_eq!(w.balance(), 50_000);
}

#[test]
fn cutting_is_instant_and_raising_waits() {
    let w = World::new();
    let bridge = &w.axelar.address;
    assert_eq!(w.gate.set_limit(bridge, &100), None);
    assert_eq!(w.gate.room(bridge).unwrap().limit, 100);
    let id = w.gate.set_limit(bridge, &5_000).unwrap();
    assert_eq!(w.gate.room(bridge).unwrap().limit, 100);
    assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::TooEarly)));
    w.wait(WAIT);
    w.gate.apply(&id);
    assert_eq!(w.gate.room(bridge).unwrap().limit, 5_000);
}

#[test]
fn a_new_bridge_waits_too() {
    let w = World::new();
    let bridge = Address::generate(&w.env);
    let id = w.gate.set_limit(&bridge, &100).unwrap();
    assert_eq!(
        w.gate.try_mint_from(&bridge, &w.holder, &1),
        Err(Ok(Error::NotABridge))
    );
    w.wait(WAIT);
    w.gate.apply(&id);
    w.gate.mint_from(&bridge, &w.holder, &1);
    assert_eq!(w.balance(), 1);
}

#[test]
fn a_bridge_can_burn_what_a_holder_sends_away() {
    let w = World::new();
    w.axelar(500);
    w.gate.burn(&w.holder, &200);
    assert_eq!(w.balance(), 300);
}

#[test]
fn freeze_and_clawback_survive_the_locked_issuer_key() {
    use soroban_sdk::testutils::IssuerFlags;
    let w = World::new();
    w.asset.issuer().set_flag(IssuerFlags::RevocableFlag);
    w.asset.issuer().set_flag(IssuerFlags::ClawbackEnabledFlag);
    w.axelar(500);
    let admin = StellarAssetClient::new(&w.env, &w.token.address);
    w.gate.set_authorized(&w.holder, &false);
    assert!(!admin.authorized(&w.holder));
    w.gate.set_authorized(&w.holder, &true);
    assert!(admin.authorized(&w.holder));
    w.gate.clawback(&w.holder, &200);
    assert_eq!(w.balance(), 300);
}

#[test]
fn the_asset_can_move_to_another_contract_after_a_wait() {
    let w = World::new();
    let next = Address::generate(&w.env);
    let id = w.gate.propose(&Change::HandOver(next.clone()));
    w.wait(WAIT);
    w.gate.apply(&id);
    assert_eq!(
        StellarAssetClient::new(&w.env, &w.token.address).admin(),
        next
    );
    assert!(!w.gate.in_control());
}

#[test]
fn unsafe_setups_are_refused() {
    let w = World::new();
    let deploy = |token: &Address, guardian: &Address, window: u64, wait: u64| {
        let args = (
            token.clone(),
            w.owner.clone(),
            guardian.clone(),
            window,
            wait,
        );
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            w.env.register(Drawbridge, args)
        }))
        .is_ok()
    };
    let token = &w.token.address;
    assert!(deploy(token, &w.guardian, DAY, WAIT));
    assert!(
        !deploy(&w.gate.address, &w.guardian, DAY, WAIT),
        "not an asset"
    );
    assert!(!deploy(token, &w.owner, DAY, WAIT), "owner is guardian");
    assert!(!deploy(token, &w.guardian, 0, WAIT), "no window");
    assert!(!deploy(token, &w.guardian, 25, WAIT), "uneven window");
    assert!(!deploy(token, &w.guardian, DAY, 0), "no wait");
    assert!(!deploy(token, &w.guardian, DAY, 31 * DAY), "endless wait");
}
