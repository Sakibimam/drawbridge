mod common;
use common::*;
use payouts::{Error, State};
use soroban_sdk::{testutils::Address as _, Address};

#[test]
fn a_payout_within_the_limit_is_cleared() {
    let w = World::new();
    assert_eq!(
        w.gate.request(&w.deposit(1), &w.alice, &400),
        State::Cleared
    );
    assert_eq!(w.gate.room().room, 600);
    assert_eq!(w.gate.payout(&w.deposit(1)).unwrap().amount, 400);
}

#[test]
fn a_payout_over_the_limit_is_held_and_uses_no_room() {
    let w = World::new();
    assert_eq!(w.gate.request(&w.deposit(1), &w.alice, &1_001), State::Held);
    assert_eq!(w.gate.room().room, LIMIT);
}

#[test]
fn asking_twice_pays_and_counts_once() {
    let w = World::new();
    for _ in 0..3 {
        assert_eq!(
            w.gate.request(&w.deposit(1), &w.alice, &400),
            State::Cleared
        );
    }
    assert_eq!((w.gate.room().used, w.gate.count()), (400, 1));
}

#[test]
fn a_used_deposit_cannot_pay_somebody_else_or_more() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &400);
    let thief = Address::generate(&w.env);
    for (to, amount) in [(&thief, 400), (&w.alice, 401), (&w.alice, 1)] {
        assert_eq!(
            w.gate.try_request(&w.deposit(1), to, &amount),
            Err(Ok(Error::DepositUsed))
        );
    }
}

#[test]
fn many_small_payouts_share_one_limit() {
    let w = World::new();
    for n in 0..10 {
        assert_eq!(
            w.gate.request(&w.deposit(n), &w.alice, &100),
            State::Cleared
        );
    }
    assert_eq!(w.gate.request(&w.deposit(10), &w.alice, &1), State::Held);
}

#[test]
fn a_thief_who_uses_the_limit_every_day_is_held_on_the_fourth() {
    let w = World::new();
    for day in 0..3 {
        assert_eq!(
            w.gate.request(&w.deposit(day), &w.alice, &LIMIT),
            State::Cleared
        );
        w.wait(DAY + DAY / 24);
    }
    assert_eq!(w.gate.request(&w.deposit(9), &w.alice, &1), State::Held);
    assert_eq!(w.gate.room().room, 0);
}

#[test]
fn nonsense_amounts_and_payments_to_the_wallet_itself_are_refused() {
    let w = World::new();
    for amount in [0, -5, i128::MIN] {
        assert_eq!(
            w.gate.try_request(&w.deposit(1), &w.alice, &amount),
            Err(Ok(Error::BadAmount))
        );
    }
    assert_eq!(
        w.gate.try_request(&w.deposit(1), &w.config.wallet, &5),
        Err(Ok(Error::RoleConflict))
    );
}

#[test]
fn only_the_cosigner_can_ask() {
    let w = World::new();
    w.env.set_auths(&[]);
    assert!(w.gate.try_request(&w.deposit(1), &w.alice, &1).is_err());
    assert_eq!(w.gate.count(), 0);
}

#[test]
fn the_newest_payouts_come_first() {
    let w = World::new();
    for n in 0..25 {
        w.gate.request(&w.deposit(n), &w.alice, &1);
    }
    let page = w.gate.latest(&0);
    assert_eq!((page.len(), page.get(0).unwrap().0), (20, w.deposit(24)));
    let rest = w.gate.latest(&20);
    assert_eq!((rest.len(), rest.get(4).unwrap().0), (5, w.deposit(0)));
    assert!(w.gate.latest(&99).is_empty());
}
