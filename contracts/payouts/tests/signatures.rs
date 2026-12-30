mod common;
use common::*;
use payouts::{Error, Signature, State};

#[test]
fn a_cleared_payout_is_signed_once() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &400);
    let until = w.now() + 60;
    w.gate.record(&w.deposit(1), &w.deposit(77), &until);
    let tx = w.deposit(77);
    assert_eq!(
        w.gate.payout(&w.deposit(1)).unwrap().state,
        State::Signed(Signature { tx, until })
    );
    assert_eq!(
        w.gate.try_record(&w.deposit(1), &w.deposit(78), &until),
        Err(Ok(Error::StillValid))
    );
}

#[test]
fn it_can_be_signed_again_only_after_the_first_one_ended() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &400);
    w.gate
        .record(&w.deposit(1), &w.deposit(77), &(w.now() + 60));
    // In its last second the first transaction can still get in.
    w.wait(60);
    let again = |w: &World| {
        w.gate
            .try_record(&w.deposit(1), &w.deposit(78), &(w.now() + 60))
    };
    assert_eq!(again(&w), Err(Ok(Error::StillValid)));
    w.wait(1);
    assert_eq!(again(&w), Ok(Ok(())));
    assert_eq!(w.gate.room().used, 400);
}

#[test]
fn a_held_or_unknown_payout_cannot_be_signed() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &(LIMIT + 1));
    let until = w.now() + 60;
    assert_eq!(
        w.gate.try_record(&w.deposit(1), &w.deposit(77), &until),
        Err(Ok(Error::NotCleared))
    );
    assert_eq!(
        w.gate.try_record(&w.deposit(2), &w.deposit(77), &until),
        Err(Ok(Error::NoSuchPayout))
    );
}

#[test]
fn signatures_cannot_be_collected_for_later() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &400);
    for until in [0, w.now(), w.now() + 301, u64::MAX] {
        assert_eq!(
            w.gate.try_record(&w.deposit(1), &w.deposit(77), &until),
            Err(Ok(Error::BadExpiry))
        );
    }
}

#[test]
fn only_the_cosigner_can_record() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &400);
    w.env.set_auths(&[]);
    assert!(w
        .gate
        .try_record(&w.deposit(1), &w.deposit(77), &(w.now() + 60))
        .is_err());
}

#[test]
fn asking_and_recording_can_be_one_step() {
    let w = World::new();
    let admit = |n: u32, amount: i128| {
        w.gate.try_admit(
            &w.deposit(n),
            &w.alice,
            &amount,
            &w.deposit(77),
            &(w.now() + 60),
        )
    };
    assert_eq!(admit(1, 400), Ok(Ok(State::Cleared)));
    let signed = w.gate.payout(&w.deposit(1)).unwrap().state;
    assert!(matches!(signed, State::Signed(_)));
    // The second time it says that a signature exists, and changes nothing.
    assert_eq!(admit(1, 400), Ok(Ok(signed)));
    assert_eq!(admit(2, 5_000), Ok(Ok(State::Held)));
    assert_eq!(w.gate.payout(&w.deposit(2)).unwrap().state, State::Held);
}

#[test]
fn nothing_is_signed_in_one_step_during_a_pause() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &400);
    w.gate.pause(&w.config.owner);
    let until = w.now() + 60;
    for n in [1, 2] {
        assert_eq!(
            w.gate
                .admit(&w.deposit(n), &w.alice, &400, &w.deposit(77), &until),
            State::Held
        );
    }
    assert_eq!(w.gate.payout(&w.deposit(1)).unwrap().state, State::Cleared);
}
