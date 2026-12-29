//! A strict rolling limit: no window of `secs` seconds, wherever it starts, can
//! see more than `limit` charged.
//!
//! Time is cut into buckets of `secs / BUCKETS`. The running bucket and the
//! `BUCKETS` before it all count, so a charge is forgotten slightly late and
//! never early.
use soroban_sdk::{contracttype, Env, Vec};

pub const BUCKETS: u64 = 24;
const SLOTS: u64 = BUCKETS + 1;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Meter {
    pub limit: i128,
    pub head: u64,
    pub slots: Vec<i128>,
}

impl Meter {
    pub fn new(env: &Env, limit: i128) -> Self {
        let mut slots = Vec::new(env);
        for _ in 0..SLOTS {
            slots.push_back(0);
        }
        Self {
            limit,
            head: 0,
            slots,
        }
    }

    fn roll(&mut self, now: u64, secs: u64) {
        let index = (now / (secs / BUCKETS)).max(self.head);
        for step in 0..(index - self.head).min(SLOTS) {
            self.slots.set(((index - step) % SLOTS) as u32, 0);
        }
        self.head = index;
    }

    /// What still fits now. Zero if a lowered limit is already exceeded.
    pub fn room(&self, now: u64, secs: u64) -> i128 {
        (self.limit - self.used(now, secs)).max(0)
    }

    pub fn used(&self, now: u64, secs: u64) -> i128 {
        let mut rolled = self.clone();
        rolled.roll(now, secs);
        rolled.slots.iter().sum()
    }

    /// The first moment from `now` on when `amount` fits, if nothing else is
    /// charged until then. `None` if it is more than the limit.
    pub fn fits_at(&self, now: u64, secs: u64, amount: i128) -> Option<u64> {
        if amount > self.limit {
            return None;
        }
        let bucket = secs / BUCKETS;
        (0..=SLOTS)
            .map(|step| {
                if step == 0 {
                    now
                } else {
                    (now / bucket + step) * bucket
                }
            })
            .find(|at| self.room(*at, secs) >= amount)
    }

    /// Counts `amount` and returns true, or changes nothing and returns false.
    pub fn charge(&mut self, now: u64, secs: u64, amount: i128) -> bool {
        if amount > self.room(now, secs) {
            return false;
        }
        self.roll(now, secs);
        let at = (self.head % SLOTS) as u32;
        self.slots.set(at, self.slots.get_unchecked(at) + amount);
        true
    }
}
