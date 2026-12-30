mod common;
use common::*;
use payouts::{Error, State};
use soroban_sdk::{testutils::Address as _, Address, IntoVal};

fn state(w: &World, n: u32) -> State {
    w.gate.payout(&w.deposit(n)).unwrap().state
}

fn sign(w: &World, n: u32) -> Result<(), Error> {
    match w
        .gate
        .try_record(&w.deposit(n), &w.deposit(n + 1_000), &(w.now() + 60))
    {
        Ok(_) => Ok(()),
        Err(error) => Err(error.unwrap()),
    }
}

#[test]
fn the_owner_can_approve_a_large_payout() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &5_000);
    w.gate.approve(&w.deposit(1));
    assert_eq!(state(&w, 1), State::Cleared);
    assert_eq!(sign(&w, 1), Ok(()));
    // An approval is an exception. It leaves the room for everybody else alone.
    assert_eq!(w.gate.room().room, LIMIT);
}

#[test]
fn nobody_but_the_owner_can_approve_or_resume() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &5_000);
    let guardian = w.config.guardians.get(0).unwrap();
    for (name, args) in [
        ("approve", (w.deposit(1),).into_val(&w.env)),
        ("resume", ().into_val(&w.env)),
    ] {
        w.env.mock_auths(&[soroban_sdk::testutils::MockAuth {
            address: &guardian,
            invoke: &soroban_sdk::testutils::MockAuthInvoke {
                contract: &w.gate.address,
                fn_name: name,
                args,
                sub_invokes: &[],
            },
        }]);
        if name == "approve" {
            assert!(w.gate.try_approve(&w.deposit(1)).is_err());
        } else {
            assert!(w.gate.try_resume().is_err());
        }
    }
    assert_eq!(state(&w, 1), State::Held);
}

#[test]
fn a_held_payout_passes_by_itself_once_it_fits() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &700);
    w.gate.request(&w.deposit(2), &w.alice, &700);
    assert_eq!(state(&w, 2), State::Held);
    assert_eq!(w.gate.try_release(&w.deposit(2)), Err(Ok(Error::OverLimit)));
    w.wait(DAY + DAY / 24);
    w.gate.release(&w.deposit(2));
    assert_eq!((state(&w, 2), w.gate.room().used), (State::Cleared, 700));
    // Releasing it twice must not count or clear it twice.
    assert_eq!(w.gate.try_release(&w.deposit(2)), Err(Ok(Error::NotHeld)));
}

#[test]
fn a_guardian_cancels_and_everything_stops() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &5_000);
    w.gate.request(&w.deposit(2), &w.alice, &10);
    w.gate
        .cancel(&w.config.guardians.get(1).unwrap(), &w.deposit(1));
    assert_eq!(state(&w, 1), State::Cancelled);
    assert!(w.gate.paused());
    // Cleared before the pause, and still not signed.
    assert_eq!(sign(&w, 2), Err(Error::Paused));
    // New ones are kept, not lost.
    assert_eq!(w.gate.request(&w.deposit(3), &w.alice, &10), State::Held);
    assert_eq!(w.gate.try_release(&w.deposit(3)), Err(Ok(Error::Paused)));
    w.gate.resume();
    assert_eq!(sign(&w, 2), Ok(()));
    w.gate.release(&w.deposit(3));
    assert_eq!(sign(&w, 3), Ok(()));
}

#[test]
fn a_cancelled_payout_never_comes_back() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &10);
    w.gate.cancel(&w.config.owner, &w.deposit(1));
    w.gate.resume();
    assert_eq!(
        w.gate.request(&w.deposit(1), &w.alice, &10),
        State::Cancelled
    );
    assert_eq!(w.gate.try_approve(&w.deposit(1)), Err(Ok(Error::NotHeld)));
    assert_eq!(w.gate.try_release(&w.deposit(1)), Err(Ok(Error::NotHeld)));
    assert_eq!(sign(&w, 1), Err(Error::NotCleared));
}

#[test]
fn a_signed_payout_cannot_be_called_cancelled() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &10);
    sign(&w, 1).unwrap();
    assert_eq!(
        w.gate.try_cancel(&w.config.owner, &w.deposit(1)),
        Err(Ok(Error::StillValid))
    );
    // Pausing stops the next signature, also a second one for this payout.
    w.gate.pause(&w.config.owner);
    w.wait(61);
    assert_eq!(sign(&w, 1), Err(Error::Paused));
}

#[test]
fn strangers_and_the_cosigner_cannot_stop_anything() {
    let w = World::new();
    w.gate.request(&w.deposit(1), &w.alice, &10);
    for caller in [
        Address::generate(&w.env),
        w.config.cosigner.clone(),
        w.config.wallet.clone(),
    ] {
        assert_eq!(w.gate.try_pause(&caller), Err(Ok(Error::NotInCharge)));
        assert_eq!(
            w.gate.try_cancel(&caller, &w.deposit(1)),
            Err(Ok(Error::NotInCharge))
        );
    }
}
