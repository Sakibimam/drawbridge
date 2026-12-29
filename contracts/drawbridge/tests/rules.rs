//! What Drawbridge does when nobody attacks it.
mod common;
use common::*;
use drawbridge::{Change, Drawbridge, Error, Outlook, State};
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient, vec, Address, Vec};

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
    // Half of it fits today, the other half tomorrow.
    w.gate.release(&1);
    assert_eq!(w.balance(), 1_000);
    assert_eq!(w.gate.held(&1).unwrap().amount, 100);
    assert_eq!(w.gate.try_release(&1), Err(Ok(Error::OverLimit)));
    w.wait(DAY + 2 * WAIT);
    w.gate.release(&1);
    assert_eq!(w.balance(), 1_100);
    assert_eq!(w.gate.room(&w.axelar.address).unwrap().used, 100);
    assert_eq!(w.gate.try_release(&1), Err(Ok(Error::Released)));
    assert_eq!(w.gate.try_release(&2), Err(Ok(Error::NoSuchHold)));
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
    // The bridge is still paused. The owner looked at this one transfer.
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
fn cancelling_a_mint_pauses_its_bridge_and_only_that_one() {
    let w = World::new();
    w.axelar(50_000);
    w.gate.cancel(&w.guardian, &1);
    assert_eq!(w.gate.room(&w.axelar.address).unwrap().limit, 0);
    // The bridge's message still completes, and its transfer is held.
    w.axelar(5);
    assert_eq!(w.gate.outlook(&2), Some(Outlook::Paused));
    w.layerzero.credit(&w.holder, &300);
    assert_eq!(w.balance(), 300);
    // The owner opens the bridge again, and the honest transfer needs nobody.
    let id = w.gate.set_limit(&w.axelar.address, &LIMIT).unwrap();
    w.wait(WAIT);
    w.gate.apply(&id);
    w.gate.release(&2);
    assert_eq!(w.balance(), 305);
}

#[test]
fn a_held_transfer_says_when_it_arrives() {
    let w = World::new();
    let now = || w.env.ledger().timestamp();
    let from = |id| match w.gate.outlook(&id) {
        Some(Outlook::From(at)) => at,
        other => panic!("{other:?}"),
    };
    w.axelar(900);
    w.axelar(200);
    w.axelar(1_001);
    assert_eq!(w.gate.outlook(&2), Some(Outlook::NeedsOwner));
    // The promise is exact: not all of it one second before, and all on time.
    let at = from(1);
    w.wait(at - now() - 1);
    assert_eq!(w.gate.room(&w.axelar.address).unwrap().room, 100);
    w.wait(1);
    w.gate.release(&1);
    assert_eq!(w.gate.outlook(&1), Some(Outlook::Released));
    assert_eq!(w.gate.held(&1).unwrap().state, State::Released);

    let ready = w.gate.approve(&2);
    assert_eq!(from(2), ready);
    w.wait(ready - now());
    w.gate.release(&2);
    w.axelar(2_000);
    w.gate.cancel(&w.guardian, &3);
    assert_eq!(w.gate.outlook(&3), Some(Outlook::Cancelled));
    assert_eq!(w.gate.outlook(&4), None);
}

#[test]
fn every_bridge_is_listed_even_when_it_is_paused() {
    let w = World::new();
    w.gate.close(&w.guardian, &w.axelar.address);
    let both = vec![
        &w.env,
        w.axelar.address.clone(),
        w.layerzero.address.clone(),
    ];
    assert_eq!(w.gate.bridges(), both);
}

#[test]
fn a_paused_bridge_gives_its_place_to_a_new_one() {
    let w = World::before_control();
    for _ in 0..18 {
        w.gate.set_limit(&Address::generate(&w.env), &LIMIT);
    }
    let new = Address::generate(&w.env);
    assert_eq!(
        w.gate.try_set_limit(&new, &LIMIT),
        Err(Ok(Error::TooManyBridges))
    );
    w.gate.close(&w.guardian, &w.axelar.address);
    w.gate.set_limit(&new, &LIMIT);
    let listed = w.gate.bridges();
    assert!(listed.len() == 20 && listed.contains(&new));
    assert!(!listed.contains(&w.axelar.address));
    // If it comes back, it is listed again.
    w.gate.close(&w.guardian, &new);
    w.gate.set_limit(&w.axelar.address, &LIMIT);
    assert!(w.gate.bridges().contains(&w.axelar.address));
}

#[test]
fn guardians_can_be_replaced_after_a_wait() {
    let w = World::new();
    let new = vec![&w.env, w.others[0].clone(), Address::generate(&w.env)];
    let id = w.gate.propose(&Change::Guardians(new.clone()));
    w.wait(WAIT);
    w.gate.apply(&id);
    assert_eq!(w.gate.config().guardians, new);
    assert_eq!(
        w.gate.try_close(&w.guardian, &w.axelar.address),
        Err(Ok(Error::NotInCharge))
    );
}

#[test]
fn unsafe_setups_are_refused() {
    let w = World::new();
    let someone = || Address::generate(&w.env);
    let three = vec![&w.env, someone(), someone(), someone()];
    let deploy =
        |token: &Address, guardians: &Vec<Address>, window: u64, wait: u64, limit: i128| {
            let args = (
                token.clone(),
                w.owner.clone(),
                guardians.clone(),
                window,
                wait,
                vec![&w.env, (w.axelar.address.clone(), limit)],
            );
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                w.env.register(Drawbridge, args)
            }))
            .is_ok()
        };
    let token = &w.token.address;
    assert!(deploy(token, &three, DAY, WAIT, 1));
    assert!(
        !deploy(&w.gate.address, &three, DAY, WAIT, 1),
        "not an asset"
    );
    assert!(!deploy(token, &three, 0, WAIT, 1), "no window");
    assert!(!deploy(token, &three, 25, WAIT, 1), "uneven window");
    assert!(!deploy(token, &three, DAY, WAIT - 1, 1), "no real wait");
    assert!(!deploy(token, &three, 24, WAIT, 1), "no real window");
    assert!(!deploy(token, &three, DAY, 31 * DAY, 1), "endless wait");
    assert!(!deploy(token, &three, DAY, WAIT, -1), "negative limit");
    let with = |last: &Address| vec![&w.env, someone(), last.clone()];
    let one = someone();
    for (guardians, why) in [
        (vec![&w.env, one.clone()], "only one guardian"),
        (vec![&w.env, one.clone(), one], "the same guardian twice"),
        (with(&w.owner), "the owner is a guardian"),
        (with(&w.axelar.address), "a bridge is a guardian"),
    ] {
        assert!(!deploy(token, &guardians, DAY, WAIT, 1), "{why}");
    }
}
