mod common;
use common::*;
use payouts::{Change, Error, Payouts, State};
use soroban_sdk::{testutils::Address as _, vec, Address, Env};

#[test]
fn a_lower_limit_applies_at_once() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &400);
    w.gate.set_limit(&300);
    let room = w.gate.room();
    assert_eq!((room.limit, room.used, room.room), (300, 400, 0));
    assert_eq!(w.gate.request(&w.deposit(2), &w.alice, &1), State::Held);
}

#[test]
fn a_higher_limit_waits_in_public() {
    let w = World::new();
    w.gate.set_limit(&5_000);
    assert_eq!(w.gate.room().limit, LIMIT);
    assert_eq!(w.gate.proposal().unwrap().change, Change::Limit(5_000));
    w.wait(WAIT - 1);
    assert_eq!(w.gate.try_apply(), Err(Ok(Error::TooEarly)));
    w.wait(1);
    w.gate.apply();
    assert_eq!(w.gate.room().limit, 5_000);
    assert_eq!(w.gate.try_apply(), Err(Ok(Error::NoChange)));
}

#[test]
fn a_guardian_can_stop_a_change() {
    let w = World::new();
    w.gate.set_limit(&5_000);
    w.gate.stop(&w.config.guardians.get(0).unwrap());
    w.wait(WAIT);
    assert_eq!(w.gate.try_apply(), Err(Ok(Error::NoChange)));
    assert_eq!(
        w.gate.try_stop(&Address::generate(&w.env)),
        Err(Ok(Error::NotInCharge))
    );
}

#[test]
fn a_forgotten_change_ends() {
    let w = World::new();
    w.gate.set_limit(&5_000);
    w.wait(WAIT + 7 * DAY);
    assert_eq!(w.gate.try_apply(), Err(Ok(Error::Expired)));
}

#[test]
fn lowering_the_limit_ends_a_waiting_raise() {
    let w = World::new();
    w.gate.set_limit(&5_000);
    w.gate.set_limit(&10);
    w.wait(WAIT);
    assert_eq!(w.gate.try_apply(), Err(Ok(Error::NoChange)));
    assert_eq!(w.gate.room().limit, 10);
}

#[test]
fn another_cosigner_takes_over_after_the_wait() {
    let w = World::new();
    let next = Address::generate(&w.env);
    w.gate.set_cosigner(&next);
    assert_eq!(w.gate.config().cosigner, w.config.cosigner);
    w.wait(WAIT);
    w.gate.apply();
    assert_eq!(w.gate.config().cosigner, next);
    for taken in [&w.config.owner, &w.config.wallet] {
        assert_eq!(w.gate.try_set_cosigner(taken), Err(Ok(Error::RoleConflict)));
    }
}

#[test]
fn limits_that_cannot_be_counted_are_refused() {
    let w = World::new();
    for limit in [-1, i128::MAX, i128::MAX / 2] {
        assert_eq!(w.gate.try_set_limit(&limit), Err(Ok(Error::BadAmount)));
    }
}

#[test]
#[should_panic]
fn one_key_cannot_hold_two_roles() {
    let env = Env::default();
    let mut config = config(&env);
    config.guardians = vec![&env, config.cosigner.clone()];
    env.register(Payouts, (config, LIMIT));
}

#[test]
#[should_panic]
fn somebody_has_to_be_able_to_stop_it() {
    let env = Env::default();
    let mut config = config(&env);
    config.guardians = vec![&env];
    env.register(Payouts, (config, LIMIT));
}
