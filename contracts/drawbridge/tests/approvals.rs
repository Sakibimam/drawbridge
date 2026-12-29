//! Approvals and proposals across changes of the owner, the admin and the bridges.
mod common;
use common::*;
use drawbridge::{Change, Error};
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    token::StellarAssetClient,
    vec, Address,
};

const FORGED: i128 = 1_000_000;

fn full_list(w: &World) {
    // 2 exist already, 18 more make 20.
    for _ in 0..18 {
        let id = w.gate.set_limit(&Address::generate(&w.env), &10).unwrap();
        w.wait(WAIT);
        w.gate.apply(&id);
    }
}

/// "If the asset ever comes back, approvals start anew."
#[test]
fn hand_over_voids_approvals_of_a_bridge_that_lost_its_place() {
    let w = World::new();
    full_list(&w);
    w.axelar(FORGED);
    w.gate.close(&w.guardian, &w.axelar.address);
    let id = w.gate.set_limit(&Address::generate(&w.env), &10).unwrap();
    w.wait(WAIT);
    w.gate.apply(&id);
    assert!(!w.gate.bridges().contains(&w.axelar.address));
    let away = w.gate.propose(&Change::HandOver(w.holder.clone()));
    w.wait(WAIT - 1);
    // Not ripe yet when the asset leaves.
    w.gate.approve(&1);
    w.wait(1);
    w.gate.apply(&away);
    w.wait(WAIT);
    StellarAssetClient::new(&w.env, &w.token.address).set_admin(&w.gate.address);
    let _ = w.gate.try_release(&1);
    assert_eq!(
        w.balance(),
        0,
        "over-limit mint with an approval from before"
    );
}

/// "Nothing that the owner before asked for goes on."
#[test]
fn a_new_owner_starts_without_old_approvals() {
    let w = World::new();
    w.axelar(FORGED);
    let id = w.gate.propose(&Change::Owner(Address::generate(&w.env)));
    w.wait(WAIT);
    w.gate.approve(&1); // the thief with the old key, one moment before
    w.gate.apply(&id);
    w.wait(WAIT);
    let _ = w.gate.try_release(&1);
    assert_eq!(w.balance(), 0, "the approval of the owner before went on");
}

/// Same rule as `approve`: no wait may run while Drawbridge is not in control.
#[test]
fn reopen_does_not_ripen_without_control() {
    let w = World::new();
    w.axelar(900);
    w.axelar(500);
    w.gate.cancel(&w.guardian, &1);
    let away = w.gate.propose(&Change::HandOver(w.holder.clone()));
    w.wait(WAIT);
    w.gate.apply(&away);
    assert_eq!(w.gate.try_reopen(&1), Err(Ok(Error::NotInControl)));
    w.gate.set_limit(&w.axelar.address, &LIMIT);
    w.wait(2 * DAY);
    StellarAssetClient::new(&w.env, &w.token.address).set_admin(&w.gate.address);
    let _ = w.gate.try_release(&1);
    assert_eq!(
        w.balance(),
        900,
        "cancelled mint passed without a wait under control"
    );
}

/// `proposal` must not show a time for something that can never be applied.
#[test]
fn a_dead_proposal_is_not_shown_as_alive() {
    let w = World::new();
    let id = w.gate.set_limit(&w.axelar.address, &FORGED).unwrap();
    w.gate.close(&w.guardian, &w.axelar.address);
    w.wait(WAIT);
    assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::Outdated)));
    assert_eq!(w.gate.proposal(&id), None);
}

#[test]
fn reopened_is_only_said_about_a_cancelled_mint() {
    let w = World::new();
    w.axelar(FORGED);
    assert_eq!(w.gate.try_reopen(&1), Err(Ok(Error::NotCancelled)));
    assert_eq!(w.env.events().all().events().len(), 0);
}

#[test]
fn cancelled_is_said_once() {
    let w = World::new();
    w.axelar(FORGED);
    w.gate.cancel(&w.guardian, &1);
    let _ = w.gate.try_cancel(&w.guardian, &1);
    assert_eq!(w.env.events().all().events().len(), 0);
}

/// Everything expires (90 days of ledgers) and still counts.
#[test]
fn archived_entries_still_count() {
    let w = World::new();
    w.axelar(LIMIT);
    w.axelar(FORGED);
    w.axelar(400);
    w.gate.approve(&1);
    let g = vec![&w.env, Address::generate(&w.env), Address::generate(&w.env)];
    let id = w.gate.propose(&Change::Guardians(g));
    w.gate.object(&w.guardian, &id);
    w.gate.object(&w.others[0], &id);
    let seq = w.env.ledger().sequence();
    w.env.ledger().set_sequence_number(seq + 600_000);
    w.wait(WAIT);
    assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::Stopped)));
    assert_eq!(w.gate.room(&w.axelar.address).unwrap().room, 0);
    w.gate.release(&1);
    w.wait(2 * DAY);
    w.gate.release(&2);
    assert_eq!(w.balance(), LIMIT + FORGED + 400);
}

/// Same, but the approval sleeps for 300 days first. Proposals expire after 7.
#[test]
fn an_old_approval_does_not_wake_up_under_a_new_owner() {
    let w = World::new();
    w.axelar(FORGED);
    let id = w.gate.propose(&Change::Owner(Address::generate(&w.env)));
    w.wait(WAIT);
    w.gate.approve(&1);
    w.gate.apply(&id);
    w.wait(300 * DAY);
    let _ = w.gate.try_release(&1);
    assert_eq!(w.balance(), 0, "300 day old approval of a former owner");
}

/// A classic account cannot have more than this, so it could never arrive.
#[test]
fn an_impossible_amount_is_refused_and_not_held() {
    let w = World::new();
    let bridge = &w.axelar.address;
    let refused = Err(Ok(Error::BadAmount));
    assert_eq!(w.gate.try_mint_from(bridge, &w.holder, &(1 << 63)), refused);
    assert_eq!(w.gate.held_count(), 0);
}
