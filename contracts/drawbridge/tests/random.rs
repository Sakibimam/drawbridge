//! Months of random mints, releases, cuts and raises. A fresh attacker wrote this
//! to break the limits. It checks them by their plain definition, without using
//! any code of the contract.
mod common;
use common::*;
use drawbridge::{Outlook, State};

struct R(u64);
impl R {
    fn n(&mut self, below: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % below
    }
}

/// Writes down what was created since the last look.
fn note(log: &mut std::vec::Vec<(u64, i128)>, w: &World, before: &mut i128) -> bool {
    let got = w.balance() - *before;
    *before += got;
    log.push((w.env.ledger().timestamp(), got));
    got > 0
}

/// Mints, releases, cuts, raises, jumps to bucket edges, over months; no approvals.
/// Checks the day and the week, and that everything has arrived at the promised time.
#[test]
fn limits_and_promises_hold_under_random_play() {
    let (mut promises, mut week_binds) = (0, 0);
    for seed in 1..=60u64 {
        let w = World::new();
        w.env.cost_estimate().disable_resource_limits();
        let mut r = R(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let b = w.axelar.address.clone();
        let mut log: std::vec::Vec<(u64, i128)> = std::vec![];
        for _ in 0..150 {
            let now = w.env.ledger().timestamp();
            match r.n(4) {
                0 => w.wait(3600 - now % 3600 - r.n(2)),
                1 => w.wait(25_200 - now % 25_200 - r.n(2)),
                2 => w.wait(r.n(2 * DAY)),
                _ => {}
            }
            let mut before = w.balance();
            match r.n(8) {
                0 => {
                    w.gate.set_limit(&b, &(r.n(1000) as i128));
                }
                1 | 2 => {
                    if let Some(id) = w.gate.set_limit(&b, &(1 + r.n(3000) as i128)) {
                        w.wait(WAIT);
                        w.gate.apply(&id);
                    }
                }
                3 | 4 => {
                    let n = w.gate.held_count();
                    if n > 0 {
                        let id = 1 + r.n(n as u64) as u32;
                        if let Some(Outlook::From(at)) = w.gate.outlook(&id) {
                            let now = w.env.ledger().timestamp();
                            assert!(at >= now);
                            if at > now {
                                w.wait(at - now - 1);
                                // A part may pass before, but never all of it.
                                let _ = w.gate.try_release(&id);
                                assert_ne!(w.gate.held(&id).unwrap().state, State::Released);
                                note(&mut log, &w, &mut before);
                                w.wait(1);
                            }
                            w.gate.release(&id);
                            assert_eq!(w.gate.held(&id).unwrap().state, State::Released);
                            promises += 1;
                        }
                    }
                }
                _ => {
                    let l = w.gate.room(&b).unwrap().limit.max(1);
                    w.axelar(1 + r.n(l as u64) as i128)
                }
            }
            if note(&mut log, &w, &mut before) {
                let now = w.env.ledger().timestamp();
                let limit = w.gate.room(&b).unwrap().limit;
                let sum =
                    |s: u64| -> i128 { log.iter().filter(|(t, _)| t + s > now).map(|x| x.1).sum() };
                assert!(sum(DAY) <= limit, "seed {seed} day {} > {limit}", sum(DAY));
                assert!(sum(7 * DAY) <= 3 * limit, "seed {seed} week");
                if sum(7 * DAY) > 2 * limit {
                    week_binds += 1
                }
            }
        }
    }
    println!("promises kept {promises}, busy weeks {week_binds}");
    assert!(promises > 200 && week_binds > 50);
}
