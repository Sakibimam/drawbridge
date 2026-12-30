//! Months of random days. The limits are checked by their plain definition and
//! not with the contract's own counting.
mod common;
use common::*;
use payouts::State;
use std::collections::HashMap;

struct Dice(u64);
impl Dice {
    fn roll(&mut self, sides: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % sides
    }
}

fn play(seed: u64) {
    let w = World::new();
    let mut dice = Dice(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1);
    // What passed without the owner: (time, amount).
    let mut passed: Vec<(u64, i128)> = Vec::new();
    // The last usable signature of every payout.
    let mut signed: HashMap<u32, u64> = HashMap::new();
    let mut cancelled: Vec<u32> = Vec::new();
    for step in 0..250u32 {
        w.env.cost_estimate().budget().reset_unlimited();
        w.wait(dice.roll(4 * 3_600));
        let known = w.gate.count();
        let old = dice.roll(known.max(1) as u64) as u32;
        let amount_of = |n: u32| w.gate.payout(&w.deposit(n)).unwrap().amount;
        match dice.roll(12) {
            0..=5 => {
                let amount = 1 + dice.roll(600) as i128;
                if w.gate.request(&w.deposit(known), &w.alice, &amount) == State::Cleared {
                    passed.push((w.now(), amount));
                }
            }
            6..=7 if known > 0 => {
                if let Ok(Ok(())) = w.gate.try_release(&w.deposit(old)) {
                    passed.push((w.now(), amount_of(old)));
                }
            }
            8..=9 if known > 0 => {
                let until = w.now() + 1 + dice.roll(300);
                let tx = w.deposit(1_000_000 + step);
                if let Ok(Ok(())) = w.gate.try_record(&w.deposit(old), &tx, &until) {
                    assert!(signed.get(&old).is_none_or(|last| *last < w.now()));
                    assert!(!cancelled.contains(&old) && !w.gate.paused());
                    signed.insert(old, until);
                }
            }
            10 if known > 0 && dice.roll(4) == 0 => {
                if let Ok(Ok(())) = w.gate.try_cancel(&w.config.owner, &w.deposit(old)) {
                    cancelled.push(old);
                }
            }
            _ => w.gate.resume(),
        }
        for (window, limit) in [(DAY, LIMIT), (7 * DAY, 3 * LIMIT)] {
            let sum: i128 = passed
                .iter()
                .filter(|(time, _)| time + window > w.now())
                .map(|(_, amount)| amount)
                .sum();
            assert!(sum <= limit, "seed {seed}: {sum} in {window} seconds");
        }
    }
    assert!(
        passed.len() > 10 && signed.len() > 5,
        "seed {seed} was idle"
    );
}

#[test]
fn limits_hold_on_random_days_1() {
    (1..=8).for_each(play);
}

#[test]
fn limits_hold_on_random_days_2() {
    (101..=108).for_each(play);
}

#[test]
fn limits_hold_on_random_days_3() {
    (201..=208).for_each(play);
}
