//! Plays the real payouts of the VELO bridge through the limits. The list is in
//! data/velo-payouts.csv and was read from the public ledger.
//!
//! This is the worst case: the deposit check is fooled every time, so only the
//! limit is left. We do not know which deposits existed on the other chain.
mod common;
use common::*;
use payouts::State;
use soroban_sdk::testutils::Ledger;

const VELO: i128 = 10_000_000;
/// 17 December 2026, 20:30 UTC.
const DRAIN: u64 = 1_797_539_400;

struct Row {
    time: u64,
    amount: i128,
    drain: bool,
}

fn rows() -> Vec<Row> {
    include_str!("../../../data/velo-payouts.csv")
        .lines()
        .skip(1)
        .map(|line| {
            let cell: Vec<&str> = line.split(',').collect();
            Row {
                time: cell[0].parse().unwrap(),
                amount: cell[1].parse().unwrap(),
                drain: cell[2] == "drain",
            }
        })
        .collect()
}

/// The busiest day of the 90 days before, rounded up to a full million. Nothing
/// from the day of the drain is used to choose it.
fn limit(rows: &[Row]) -> i128 {
    let before: Vec<&Row> = rows
        .iter()
        .filter(|row| row.time < DRAIN && row.time >= DRAIN - 90 * DAY)
        .collect();
    let busiest = before
        .iter()
        .map(|last| {
            before
                .iter()
                .filter(|row| row.time <= last.time && row.time + DAY > last.time)
                .map(|row| row.amount)
                .sum::<i128>()
        })
        .max()
        .unwrap();
    (busiest / VELO / 1_000_000 + 1) * 1_000_000 * VELO
}

#[test]
fn the_limit_alone_keeps_most_of_the_money() {
    let rows = rows();
    let limit = limit(&rows);
    let w = World::with_limit(limit);
    let (mut lost, mut asked, mut honest_held, mut honest) = (0, 0, 0, 0);
    for (n, row) in rows.iter().enumerate() {
        if row.time < DRAIN - 90 * DAY {
            continue;
        }
        w.env.ledger().set_timestamp(row.time);
        w.env.cost_estimate().budget().reset_unlimited();
        let state = w.gate.request(&w.deposit(n as u32), &w.alice, &row.amount);
        if row.drain {
            asked += row.amount;
            lost += if state == State::Cleared {
                row.amount
            } else {
                0
            };
        } else if row.time < DRAIN {
            honest += 1;
            honest_held += (state == State::Held) as i32;
        }
    }
    println!(
        "limit {} asked {} lost {} honest {honest} held {honest_held}",
        limit / VELO,
        asked / VELO,
        lost / VELO
    );
    assert_eq!(asked / VELO, 829_213_668);
    assert!(lost <= limit);
    assert!(lost * 30 < asked);
}
