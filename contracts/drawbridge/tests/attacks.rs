//! Each test is one thing a thief would try.
mod common;
use common::*;
use drawbridge::{Change, Error, Outlook};
use soroban_sdk::{testutils::Address as _, vec, Address, IntoVal};

const FORGED: i128 = 1_000_000;

#[test]
fn if_everybody_sleeps_a_forged_mint_still_does_not_pass() {
    let w = World::new();
    w.axelar(FORGED);
    for _ in 0..60 {
        w.wait(DAY);
        assert_eq!(w.gate.try_release(&1), Err(Ok(Error::OverLimit)));
    }
    assert_eq!(w.balance(), 0);
}

#[test]
fn splitting_the_theft_gets_one_limit() {
    let w = World::new();
    for _ in 0..50 {
        w.axelar(100);
    }
    assert_eq!(w.balance(), LIMIT);
    w.wait(WAIT);
    for id in 1..=w.gate.held_count() {
        assert_eq!(w.gate.try_release(&id), Err(Ok(Error::OverLimit)));
    }
    assert_eq!(w.balance(), LIMIT);
}

/// The rolling limit against its plain definition, with random thefts and
/// releases: no window may contain more than the limit.
#[test]
fn no_window_ever_sees_more_than_the_limit() {
    for seed in 1..=40u64 {
        let w = World::new();
        let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let mut random = |below: u64| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x % below
        };
        let mut minted: std::vec::Vec<(u64, i128)> = std::vec![];
        let mut now = 0;
        for _ in 0..60 {
            let step = random(DAY / 4);
            w.wait(step);
            now += step;
            let before = w.balance();
            match random(3) {
                0 => {
                    let id = random(u64::from(w.gate.held_count()) + 1) as u32;
                    let _ = w.gate.try_release(&id);
                }
                _ => w.axelar(1 + random(700) as i128),
            }
            minted.push((now, w.balance() - before));
            let window: i128 = minted
                .iter()
                .filter(|(at, _)| at + DAY > now)
                .map(|(_, amount)| amount)
                .sum();
            assert!(window <= LIMIT, "seed {seed}: {window} in one day");
        }
        assert!(w.balance() > LIMIT, "seed {seed} never refilled");
    }
}

#[test]
fn one_hacked_bridge_does_not_touch_the_other() {
    let w = World::new();
    w.axelar(LIMIT);
    w.axelar(FORGED);
    w.gate.close(&w.guardian, &w.axelar.address);
    w.layerzero.credit(&w.holder, &LIMIT);
    assert_eq!(w.balance(), 2 * LIMIT);
}

#[test]
fn closing_a_bridge_stops_new_held_and_approved_mints_in_one_call() {
    let w = World::new();
    w.axelar(LIMIT);
    w.axelar(10);
    w.axelar(FORGED);
    w.gate.approve(&2);
    w.gate.close(&w.guardian, &w.axelar.address);
    // Still accepted from the bridge, so an honest message is not stuck.
    w.axelar(1);
    w.wait(10 * DAY);
    for (id, why) in [
        (1, Error::BridgeClosed),
        (2, Error::BridgeClosed),
        (3, Error::BridgeClosed),
    ] {
        assert_eq!(w.gate.try_release(&id), Err(Ok(why)));
    }
    assert_eq!(w.balance(), LIMIT);
}

/// Staying just under the limit is the quiet theft. It gets loud on day four.
#[test]
fn dripping_under_the_limit_runs_into_holds() {
    let w = World::new();
    for _ in 0..28 {
        w.axelar(LIMIT);
        w.wait(DAY + DAY / 24);
    }
    assert!(w.balance() <= 5 * 3 * LIMIT, "{}", w.balance());
    assert!(w.gate.held_count() >= 13, "{}", w.gate.held_count());
    // The first hold came on the fourth day.
    assert_eq!(
        w.gate.held(&1).unwrap().ready_at,
        1_800_000_000 + 3 * (DAY + DAY / 24) + WAIT
    );
}

#[test]
fn a_flood_of_holds_does_not_stop_the_guardian() {
    let w = World::new();
    for _ in 0..200 {
        w.axelar(FORGED);
    }
    w.gate.close(&w.guardian, &w.axelar.address);
    w.gate.cancel(&w.guardian, &200);
    w.layerzero.credit(&w.holder, &1);
    assert_eq!(w.balance(), 1);
}

#[test]
fn a_stolen_owner_key_cannot_pass_a_watching_guardian() {
    let w = World::new();
    w.axelar(FORGED);
    w.gate.approve(&1);
    let raise = w.gate.set_limit(&w.axelar.address, &FORGED).unwrap();
    let mine = vec![&w.env, Address::generate(&w.env), Address::generate(&w.env)];
    let guardian = w.gate.propose(&Change::Guardians(mine));
    let leave = w.gate.propose(&Change::HandOver(Address::generate(&w.env)));
    // Everything the owner can start is visible for a full wait.
    w.wait(WAIT - 1);
    assert_eq!(w.gate.try_release(&1), Err(Ok(Error::TooEarly)));
    for id in [raise, guardian, leave] {
        assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::TooEarly)));
    }
    w.gate.object(&w.guardian, &leave);
    w.gate.object(&w.others[0], &leave);
    w.gate.cancel(&w.guardian, &1);
    w.wait(1);
    assert_eq!(w.gate.try_release(&1), Err(Ok(Error::Cancelled)));
    for id in [raise, guardian, leave] {
        assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::Stopped)));
        assert_eq!(w.gate.proposal(&id), None);
    }
    assert_eq!(w.balance(), 0);
}

#[test]
fn one_no_stops_a_flood_of_proposals() {
    let w = World::new();
    let leave = Change::HandOver(Address::generate(&w.env));
    for _ in 0..100 {
        w.gate.propose(&leave);
    }
    w.gate.object(&w.guardian, &100);
    let later = w.gate.propose(&leave);
    w.wait(WAIT);
    for id in [1, 50, 100] {
        assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::Stopped)));
    }
    // Nobody can object to what was not proposed yet.
    assert_eq!(
        w.gate.try_object(&w.guardian, &(later + 1)),
        Err(Ok(Error::NoSuchProposal))
    );
    w.gate.apply(&later);
}

/// It objects to everything, and still loses its place after one wait.
#[test]
fn a_stolen_guardian_key_cannot_keep_its_place() {
    let w = World::new();
    w.axelar(50_000);
    w.gate.cancel(&w.guardian, &1);
    let fresh = Address::generate(&w.env);
    let new = vec![&w.env, w.others[0].clone(), w.others[1].clone(), fresh];
    let replace = w.gate.propose(&Change::Guardians(new));
    let raise = w.gate.set_limit(&w.axelar.address, &LIMIT).unwrap();
    w.gate.object(&w.guardian, &raise);
    w.wait(WAIT);
    assert_eq!(w.gate.try_apply(&raise), Err(Ok(Error::Stopped)));
    // Its objection makes this take seven waits, and no longer.
    assert_eq!(w.gate.try_apply(&replace), Err(Ok(Error::TooEarly)));
    w.wait(6 * WAIT);
    w.gate.apply(&replace);
    // Nothing from before survives a change of guardians.
    assert_eq!(w.gate.try_apply(&raise), Err(Ok(Error::Stopped)));
    // The honest transfer that it cancelled still arrives.
    w.gate.reopen(&1);
    w.gate.approve(&1);
    w.wait(WAIT);
    w.gate.release(&1);
    assert_eq!(w.balance(), 50_000);
}

#[test]
fn most_guardians_together_keep_their_places() {
    let w = World::new();
    let mine = vec![&w.env, Address::generate(&w.env), Address::generate(&w.env)];
    let id = w.gate.propose(&Change::Guardians(mine));
    w.gate.object(&w.guardian, &id);
    assert!(w.gate.proposal(&id).is_some());
    w.gate.object(&w.others[1], &id);
    w.wait(WAIT);
    assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::Stopped)));
}

/// Cancelling forged mints one by one must not undo the approval of an honest
/// one. Closing the bridge again does undo it.
#[test]
fn an_approval_survives_the_clean_up_after_a_hack() {
    let w = World::new();
    for amount in [50_000, FORGED, FORGED] {
        w.axelar(amount);
    }
    w.gate.cancel(&w.guardian, &2);
    w.gate.approve(&1);
    w.gate.cancel(&w.guardian, &3);
    w.wait(WAIT);
    w.gate.release(&1);
    assert_eq!(w.balance(), 50_000);
    assert_eq!(w.gate.try_cancel(&w.guardian, &1), Err(Ok(Error::Released)));
    assert_eq!(w.gate.try_reopen(&1), Err(Ok(Error::Released)));
    assert_eq!(w.gate.try_approve(&1), Err(Ok(Error::Released)));
}

#[test]
fn a_late_approval_does_not_skip_the_wait() {
    let w = World::new();
    w.axelar(FORGED);
    w.wait(30 * DAY);
    w.gate.approve(&1);
    assert_eq!(w.gate.try_release(&1), Err(Ok(Error::TooEarly)));
}

#[test]
fn a_raise_proposed_before_a_cut_is_dead() {
    let w = World::new();
    let id = w.gate.set_limit(&w.axelar.address, &FORGED).unwrap();
    w.gate.close(&w.guardian, &w.axelar.address);
    w.wait(WAIT);
    assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::Outdated)));
}

#[test]
fn an_old_proposal_cannot_surprise_anybody() {
    let w = World::new();
    let id = w.gate.set_limit(&w.axelar.address, &FORGED).unwrap();
    w.wait(WAIT + 7 * DAY + 1);
    assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::Expired)));
}

#[test]
fn cutting_and_raising_does_not_refill_the_limit() {
    let w = World::new();
    w.axelar(LIMIT);
    w.gate.set_limit(&w.axelar.address, &0);
    let id = w.gate.set_limit(&w.axelar.address, &LIMIT).unwrap();
    w.wait(WAIT);
    w.gate.apply(&id);
    assert_eq!(w.gate.room(&w.axelar.address).unwrap().room, 0);
}

#[test]
fn a_stranger_cannot_mint_or_change_anything() {
    let w = World::new();
    let thief = Address::generate(&w.env);
    w.axelar(FORGED);
    let refused = Err(Ok(Error::NotInCharge));
    assert_eq!(w.gate.try_cancel(&thief, &1), refused);
    assert_eq!(w.gate.try_close(&thief, &w.axelar.address), refused);
    assert_eq!(w.gate.try_object(&thief, &1), refused);
    let refused = Err(Ok(Error::NotABridge));
    assert_eq!(w.gate.try_mint_from(&thief, &thief, &1), refused);
    assert_eq!(w.gate.try_mint(&thief, &1, &thief), refused);
}

/// Without mocked signatures: naming someone else is not enough.
#[test]
fn every_call_needs_the_right_signature() {
    let w = World::new();
    w.axelar(FORGED);
    let proposal = w.gate.set_limit(&w.axelar.address, &FORGED).unwrap();
    w.env.set_auths(&[]);
    let (g, bridge) = (&w.gate, &w.axelar.address);
    assert!(g.try_mint_from(bridge, &w.holder, &1).is_err());
    assert!(g.try_mint(&w.holder, &1, bridge).is_err());
    assert!(g.try_burn(&w.holder, &1).is_err());
    assert!(g.try_approve(&1).is_err());
    assert!(g.try_cancel(&w.guardian, &1).is_err());
    assert!(g.try_cancel(&w.owner, &1).is_err());
    assert!(g.try_reopen(&1).is_err());
    assert!(g.try_close(&w.guardian, bridge).is_err());
    assert!(g.try_set_limit(bridge, &0).is_err());
    assert!(g.try_propose(&Change::HandOver(w.holder.clone())).is_err());
    assert!(g.try_object(&w.guardian, &proposal).is_err());
    assert!(g.try_set_authorized(&w.holder, &false).is_err());
    assert!(g.try_clawback(&w.holder, &1).is_err());
}

/// The guardian signs each of these calls, and it changes nothing.
#[test]
fn a_stolen_guardian_key_creates_nothing() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    let w = World::new();
    w.axelar(FORGED);
    let bridge = w.axelar.address.clone();
    let calls = [
        ("approve", (1u32,).into_val(&w.env)),
        ("reopen", (1u32,).into_val(&w.env)),
        ("set_limit", (bridge, FORGED).into_val(&w.env)),
        (
            "propose",
            (Change::HandOver(w.guardian.clone()),).into_val(&w.env),
        ),
    ];
    for (name, args) in calls {
        let args: soroban_sdk::Vec<soroban_sdk::Val> = args;
        w.env.mock_auths(&[MockAuth {
            address: &w.guardian,
            invoke: &MockAuthInvoke {
                contract: &w.gate.address,
                fn_name: name,
                args: args.clone(),
                sub_invokes: &[],
            },
        }]);
        let result = w
            .env
            .try_invoke_contract::<soroban_sdk::Val, soroban_sdk::Error>(
                &w.gate.address,
                &soroban_sdk::Symbol::new(&w.env, name),
                args,
            );
        assert!(result.is_err(), "{name}");
    }
}

#[test]
fn nonsense_amounts_are_refused() {
    let w = World::new();
    let bridge = &w.axelar.address;
    for amount in [0, -1, i128::MIN] {
        assert_eq!(
            w.gate.try_mint_from(bridge, &w.holder, &amount),
            Err(Ok(Error::BadAmount))
        );
    }
    w.axelar(i128::MAX);
    assert_eq!(w.balance(), 0);
    assert_eq!(w.gate.try_set_limit(bridge, &-1), Err(Ok(Error::BadAmount)));
    assert_eq!(
        w.gate.try_propose(&Change::Limit(bridge.clone(), -1)),
        Err(Ok(Error::BadAmount))
    );
}

#[test]
fn one_address_cannot_hold_two_roles() {
    let w = World::new();
    let conflict = Err(Ok(Error::RoleConflict));
    for change in [
        Change::Limit(w.guardian.clone(), 1),
        Change::Limit(w.owner.clone(), 1),
        Change::Owner(w.guardian.clone()),
        Change::Guardians(vec![
            &w.env,
            Address::generate(&w.env),
            w.axelar.address.clone(),
        ]),
    ] {
        let id = w.gate.propose(&change);
        w.wait(WAIT);
        assert_eq!(w.gate.try_apply(&id), conflict);
    }
}

#[test]
fn the_setup_shortcut_ends_when_drawbridge_takes_control() {
    let w = World::before_control();
    let bridge = &w.axelar.address;
    assert_eq!(w.gate.set_limit(bridge, &5_000), None);
    // Nothing can be minted yet, so the shortcut creates nothing.
    assert!(w.gate.try_mint_from(bridge, &w.holder, &1).is_err());
    let admin = soroban_sdk::token::StellarAssetClient::new(&w.env, &w.token.address);
    admin.set_admin(&w.gate.address);
    assert!(w.gate.set_limit(bridge, &9_000).is_some());
}

/// No mocked signatures here: a bridge contract is recognised because it is the
/// one that calls, exactly as with the real Axelar and LayerZero contracts.
#[test]
fn a_bridge_contract_signs_by_calling() {
    let w = World::new();
    w.env.set_auths(&[]);
    w.axelar(400);
    w.layerzero.credit(&w.holder, &300);
    assert_eq!(w.balance(), 700);
    // A contract that is not a bridge can name one, but not sign for it.
    let stranger = w.env.register(FakeAxelarManager, ());
    let stranger = FakeAxelarManagerClient::new(&w.env, &stranger);
    assert!(stranger.try_give(&w.gate.address, &w.holder, &1).is_err());
}

#[test]
fn a_mint_that_cannot_arrive_uses_up_nothing() {
    let w = World::new();
    // A classic account without a trustline for this asset.
    let nobody = Address::from_str(
        &w.env,
        "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
    );
    let bridge = &w.axelar.address;
    assert!(w.gate.try_mint_from(bridge, &nobody, &LIMIT).is_err());
    assert_eq!(w.gate.room(bridge).unwrap().room, LIMIT);
    w.gate.mint_from(bridge, &nobody, &(LIMIT + 1));
    w.gate.approve(&1);
    w.wait(WAIT);
    assert!(w.gate.try_release(&1).is_err());
    assert!(w.gate.held(&1).is_some(), "still there for a later try");
}

// ---- Found by fresh attackers on 29 Dec 2026 -------------------------------

/// An approval that a pause made void counts as a normal hold, not as a dead one.
#[test]
fn a_void_approval_does_not_strand_an_honest_transfer() {
    let w = World::new();
    w.axelar(900);
    w.axelar(200);
    w.axelar(FORGED);
    w.gate.approve(&1);
    w.gate.cancel(&w.guardian, &2);
    let id = w.gate.set_limit(&w.axelar.address, &LIMIT).unwrap();
    w.wait(WAIT);
    w.gate.apply(&id);
    let Some(Outlook::From(at)) = w.gate.outlook(&1) else {
        panic!("no time");
    };
    w.wait(at - w.env.ledger().timestamp());
    w.gate.release(&1);
    assert_eq!(w.balance(), 1_100);
}

#[test]
fn a_smaller_limit_keeps_approvals() {
    let w = World::new();
    w.axelar(50_000);
    w.gate.approve(&1);
    w.gate.set_limit(&w.axelar.address, &950);
    w.wait(WAIT);
    w.gate.release(&1);
    assert_eq!(w.balance(), 50_000);
}

/// A hold that can never be created would swallow the bridge's message.
#[test]
fn after_a_hand_over_no_message_is_swallowed() {
    let w = World::new();
    w.axelar(900);
    w.axelar(200);
    let id = w.gate.propose(&Change::HandOver(Address::generate(&w.env)));
    w.wait(WAIT);
    w.gate.apply(&id);
    assert_eq!(w.gate.outlook(&1), Some(Outlook::NotInControl));
    let bridge = &w.axelar.address;
    for amount in [1, 5_000] {
        assert!(w.gate.try_mint_from(bridge, &w.holder, &amount).is_err());
    }
    assert_eq!(w.gate.held_count(), 1);
}

/// One unit a day from a stranger must not keep a large transfer waiting.
#[test]
fn dust_does_not_starve_a_large_transfer() {
    let w = World::new();
    w.axelar(1);
    w.axelar(LIMIT);
    for _ in 0..3 {
        w.axelar(1);
        w.wait(DAY);
        let _ = w.gate.try_release(&1);
    }
    assert_eq!(w.gate.outlook(&1), Some(Outlook::Released));
}

/// The owner corrects a typing error with a second proposal.
#[test]
fn a_newer_limit_voids_older_proposals() {
    let w = World::new();
    let bridge = &w.axelar.address;
    let typo = w.gate.set_limit(bridge, &FORGED).unwrap();
    let right = w.gate.set_limit(bridge, &2_000).unwrap();
    w.wait(WAIT);
    w.gate.apply(&right);
    assert_eq!(w.gate.try_apply(&typo), Err(Ok(Error::Outdated)));
}

#[test]
fn a_pause_by_proposal_voids_as_much_as_any_other() {
    let w = World::new();
    let bridge = &w.axelar.address;
    w.axelar(FORGED);
    w.gate.approve(&1);
    let raise = w.gate.set_limit(bridge, &500_000).unwrap();
    let pause = w.gate.propose(&Change::Limit(bridge.clone(), 0));
    w.wait(WAIT);
    w.gate.apply(&pause);
    assert_eq!(w.gate.try_release(&1), Err(Ok(Error::BridgeClosed)));
    assert_eq!(w.gate.try_apply(&raise), Err(Ok(Error::Outdated)));
}

/// The other guardians get seven waits to wake up, not one.
#[test]
fn one_guardian_buys_time_against_a_stolen_owner_key() {
    let w = World::new();
    let mine = vec![&w.env, Address::generate(&w.env), Address::generate(&w.env)];
    let id = w.gate.propose(&Change::Guardians(mine));
    let said = w.gate.proposal(&id).unwrap().ready_at;
    w.gate.object(&w.guardian, &id);
    assert_eq!(w.gate.proposal(&id).unwrap().ready_at, said + 6 * WAIT);
    w.wait(7 * WAIT - 1);
    assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::TooEarly)));
    w.gate.object(&w.others[0], &id);
    w.wait(1);
    assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::Stopped)));
}

/// Nothing may ripen in secret and be used the moment Drawbridge takes over.
#[test]
fn nothing_risky_can_be_prepared_before_control() {
    let w = World::before_control();
    let refused = Err(Ok(Error::NotInControl));
    let bridge = &w.axelar.address;
    assert_eq!(w.gate.try_mint_from(bridge, &w.holder, &FORGED), refused);
    for change in [
        Change::HandOver(w.holder.clone()),
        Change::Limit(bridge.clone(), FORGED),
        Change::Owner(w.holder.clone()),
    ] {
        assert_eq!(w.gate.try_propose(&change), Err(Ok(Error::NotInControl)));
    }
}

#[test]
fn a_cancel_on_a_paused_bridge_voids_proposals_to_open_it() {
    let w = World::new();
    w.axelar(FORGED);
    w.axelar(FORGED);
    w.gate.cancel(&w.guardian, &1);
    let open = w.gate.set_limit(&w.axelar.address, &LIMIT).unwrap();
    w.gate.cancel(&w.guardian, &2);
    w.wait(WAIT);
    assert_eq!(w.gate.try_apply(&open), Err(Ok(Error::Outdated)));
}

#[test]
fn an_account_has_to_accept_the_asset() {
    let w = World::new();
    let account = Address::from_str(
        &w.env,
        "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
    );
    let id = w.gate.propose(&Change::HandOver(account));
    w.wait(WAIT);
    w.env.set_auths(&[]);
    assert!(w.gate.try_apply(&id).is_err());
    assert!(w.gate.in_control());
}

// ---- Second round -----------------------------------------------------------

#[test]
fn an_objection_does_not_revive_an_expired_proposal() {
    let w = World::new();
    let bad = vec![&w.env, w.guardian.clone(), Address::generate(&w.env)];
    let id = w.gate.propose(&Change::Guardians(bad));
    let end = w.gate.proposal(&id).unwrap().expires_at;
    w.wait(end - w.env.ledger().timestamp() + 1);
    assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::Expired)));
    w.gate.object(&w.guardian, &id);
    assert_eq!(w.gate.try_apply(&id), Err(Ok(Error::Expired)));
}

#[test]
fn a_new_owner_starts_without_old_proposals() {
    let w = World::new();
    let raise = w.gate.set_limit(&w.axelar.address, &FORGED).unwrap();
    let new = Address::generate(&w.env);
    let owner = w.gate.propose(&Change::Owner(new));
    w.wait(WAIT);
    w.gate.apply(&owner);
    assert_eq!(w.gate.try_apply(&raise), Err(Ok(Error::Stopped)));
}

/// An approval must not ripen while the asset is somewhere else.
#[test]
fn a_hand_over_voids_approvals() {
    let w = World::new();
    w.axelar(FORGED);
    w.gate.approve(&1);
    let away = w.gate.propose(&Change::HandOver(w.holder.clone()));
    w.wait(WAIT);
    w.gate.apply(&away);
    let admin = soroban_sdk::token::StellarAssetClient::new(&w.env, &w.token.address);
    admin.set_admin(&w.gate.address);
    assert_eq!(w.gate.outlook(&1), Some(Outlook::NeedsOwner));
    assert_eq!(w.gate.try_release(&1), Err(Ok(Error::OverLimit)));
}

/// Axelar tells a receiving contract that its units are there right after the
/// mint. If they were only held, a vault would pay out what others put in.
#[test]
fn a_contract_never_hears_of_units_that_are_only_held() {
    let w = World::new();
    let vault = w.token.address.clone();
    let bridge = &w.axelar.address;
    assert_eq!(
        w.gate.try_mint_from(bridge, &vault, &FORGED),
        Err(Ok(Error::OverLimit))
    );
    assert_eq!(w.gate.held_count(), 0);
    w.gate.mint_from(bridge, &vault, &LIMIT);
    assert_eq!(w.token.balance(&vault), LIMIT);
}
