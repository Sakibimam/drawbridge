//! The public rulebook for a wallet that pays out on behalf of a bridge.
//!
//! The wallet belongs to the bridge and needs two signatures. One is the
//! bridge's, the other the co-signer's. Before the co-signer signs anything it
//! has to ask here, so everybody can see what was allowed and why.
//!
//! 1. **One deposit pays once**, to one receiver and in one amount.
//! 2. **All payouts together have a limit** in any rolling window.
//! 3. **A payout over the limit is held, not refused.** The deposit behind it is
//!    real, so its owner should get the money after a person looked at it.
//! 4. **Stopping is instant.** The owner and each guardian can cancel a payout
//!    or pause all of them. Only the owner can approve or resume.
//! 5. **Allowing more waits in public.** A higher limit or another co-signer
//!    takes effect only after a wait, and each guardian can stop it.
//!
//! This contract never holds money and has no key to the wallet.
#![no_std]

#[path = "../../drawbridge/src/meter.rs"]
mod meter;
mod types;

pub use meter::Meter;
pub use types::*;

use soroban_sdk::{contract, contractimpl, contracttype, Address, BytesN, Env, Vec};

const DAY: u64 = 86_400;
const MIN_WAIT: u64 = 3_600;
const MAX_WAIT: u64 = 30 * DAY;
/// About 30 days of ledgers. Entries that expire are archived, not lost, so an
/// old deposit can never be used again.
const KEEP: u32 = 518_400;
/// The limit can be used this many times in any seven windows, so that a thief
/// who stays just under it is noticed.
const WEEK: i128 = 3;
const MAX_GUARDIANS: u32 = 9;
/// How long a change can be applied once it is ready.
const GRACE: u64 = 7 * DAY;
/// The longest life of a signed transaction in seconds.
const MAX_LIFE: u64 = 300;

#[contracttype]
enum Key {
    Config,
    Meter,
    Week,
    Count,
    Paused,
    Proposal,
    Payout(Deposit),
    /// The deposits in the order in which they were presented.
    Nth(u32),
}

#[contract]
pub struct Payouts;

#[contractimpl]
impl Payouts {
    pub fn __constructor(env: Env, config: Config, limit: i128) -> Result<(), Error> {
        if config.window < MIN_WAIT
            || !config.window.is_multiple_of(meter::BUCKETS)
            || config.window > MAX_WAIT
            || !(MIN_WAIT..=MAX_WAIT).contains(&config.wait)
            || config.guardians.is_empty()
            || config.guardians.len() > MAX_GUARDIANS
        {
            return Err(Error::BadConfig);
        }
        if limit < 0 {
            return Err(Error::BadAmount);
        }
        let mut roles = config.guardians.clone();
        roles.push_back(config.owner.clone());
        roles.push_back(config.cosigner.clone());
        roles.push_back(config.wallet.clone());
        for (i, role) in roles.iter().enumerate() {
            if roles.first_index_of(&role) != Some(i as u32) {
                return Err(Error::RoleConflict);
            }
        }
        let store = env.storage().instance();
        store.set(&Key::Config, &config);
        store.set(&Key::Meter, &Meter::new(&env, limit));
        store.set(&Key::Week, &Meter::new(&env, weekly(limit)?));
        store.set(&Key::Count, &0u32);
        Ok(())
    }

    /// The co-signer found this deposit and asks whether it may be paid out.
    /// Asking again about the same payout changes nothing.
    pub fn request(env: Env, deposit: Deposit, to: Address, amount: i128) -> Result<State, Error> {
        let config = Self::config(env.clone());
        config.cosigner.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        if to == config.wallet {
            return Err(Error::RoleConflict);
        }
        if let Some(known) = Self::payout(env.clone(), deposit.clone()) {
            return if known.to == to && known.amount == amount {
                Ok(known.state)
            } else {
                Err(Error::DepositUsed)
            };
        }
        let state = if !Self::paused(env.clone()) && charge(&env, &config, amount) {
            State::Cleared
        } else {
            State::Held
        };
        let payout = Payout {
            to,
            amount,
            asked_at: env.ledger().timestamp(),
            state: state.clone(),
        };
        let count = Self::count(env.clone());
        save(&env, &Key::Nth(count), &deposit);
        put(&env, deposit, &payout);
        let store = env.storage().instance();
        store.set(&Key::Count, &(count + 1));
        store.extend_ttl(KEEP / 2, KEEP);
        Ok(state)
    }

    /// The co-signer writes down which transaction it is about to sign. Only one
    /// signature per payout can be usable at a time.
    pub fn record(env: Env, deposit: Deposit, tx: BytesN<32>, until: u64) -> Result<(), Error> {
        Self::config(env.clone()).cosigner.require_auth();
        write_down(&env, deposit, tx, until)
    }

    /// `request` and, if the payout is cleared, `record` in one transaction.
    /// The answer is the state before signing, so `Cleared` means "sign it now".
    pub fn admit(
        env: Env,
        deposit: Deposit,
        to: Address,
        amount: i128,
        tx: BytesN<32>,
        until: u64,
    ) -> Result<State, Error> {
        let state = Self::request(env.clone(), deposit.clone(), to, amount)?;
        if state == State::Cleared {
            if Self::paused(env.clone()) {
                return Ok(State::Held);
            }
            write_down(&env, deposit, tx, until)?;
        }
        Ok(state)
    }

    // ---- What people decide --------------------------------------------------

    /// The owner lets a held payout pass the limit.
    pub fn approve(env: Env, deposit: Deposit) -> Result<(), Error> {
        Self::config(env.clone()).owner.require_auth();
        clear(&env, deposit)
    }

    /// A held payout passes without approval once it fits the limit. Anybody can
    /// call this, for example the person who waits for the money.
    pub fn release(env: Env, deposit: Deposit) -> Result<(), Error> {
        if Self::paused(env.clone()) {
            return Err(Error::Paused);
        }
        let payout = find(&env, &deposit)?;
        if payout.state != State::Held {
            return Err(Error::NotHeld);
        }
        if !charge(&env, &Self::config(env.clone()), payout.amount) {
            return Err(Error::OverLimit);
        }
        clear(&env, deposit)
    }

    /// Stops one payout for good and pauses all others, because a forged payout
    /// rarely comes alone. A signature that can still be used cannot be taken back.
    pub fn cancel(env: Env, caller: Address, deposit: Deposit) -> Result<(), Error> {
        in_charge(&env, &caller)?;
        let mut payout = find(&env, &deposit)?;
        match payout.state {
            State::Held | State::Cleared => (),
            State::Signed(_) => return Err(Error::StillValid),
            State::Cancelled => return Ok(()),
        }
        payout.state = State::Cancelled;
        put(&env, deposit, &payout);
        set_paused(&env, true);
        Ok(())
    }

    /// From now on every new payout is held and none can be signed.
    pub fn pause(env: Env, caller: Address) -> Result<(), Error> {
        in_charge(&env, &caller)?;
        set_paused(&env, true);
        Ok(())
    }

    pub fn resume(env: Env) {
        Self::config(env.clone()).owner.require_auth();
        set_paused(&env, false);
    }

    /// A lower limit applies at once and ends any waiting change. A higher one
    /// has to wait.
    pub fn set_limit(env: Env, limit: i128) -> Result<(), Error> {
        Self::config(env.clone()).owner.require_auth();
        if limit < 0 {
            return Err(Error::BadAmount);
        }
        weekly(limit)?;
        if limit > meters(&env).0.limit {
            propose(&env, Change::Limit(limit));
            return Ok(());
        }
        env.storage().instance().remove(&Key::Proposal);
        put_limit(&env, limit)
    }

    pub fn set_cosigner(env: Env, cosigner: Address) -> Result<(), Error> {
        let config = Self::config(env.clone());
        config.owner.require_auth();
        if [&config.owner, &config.wallet].contains(&&cosigner)
            || config.guardians.contains(&cosigner)
        {
            return Err(Error::RoleConflict);
        }
        propose(&env, Change::Cosigner(cosigner));
        Ok(())
    }

    /// Anybody can apply a change that has waited long enough.
    pub fn apply(env: Env) -> Result<(), Error> {
        let proposal = Self::proposal(env.clone()).ok_or(Error::NoChange)?;
        let now = env.ledger().timestamp();
        if now < proposal.ready_at {
            return Err(Error::TooEarly);
        }
        if now >= proposal.expires_at {
            return Err(Error::Expired);
        }
        env.storage().instance().remove(&Key::Proposal);
        match proposal.change {
            Change::Limit(limit) => put_limit(&env, limit)?,
            Change::Cosigner(cosigner) => {
                let mut config = Self::config(env.clone());
                config.cosigner = cosigner;
                env.storage().instance().set(&Key::Config, &config);
            }
        }
        Ok(())
    }

    /// Each guardian and the owner can stop a waiting change.
    pub fn stop(env: Env, caller: Address) -> Result<(), Error> {
        in_charge(&env, &caller)?;
        env.storage().instance().remove(&Key::Proposal);
        Ok(())
    }

    // ---- What everybody can read ---------------------------------------------

    pub fn config(env: Env) -> Config {
        env.storage().instance().get(&Key::Config).unwrap()
    }

    pub fn paused(env: Env) -> bool {
        env.storage().instance().get(&Key::Paused).unwrap_or(false)
    }

    pub fn proposal(env: Env) -> Option<Proposal> {
        env.storage().instance().get(&Key::Proposal)
    }

    pub fn room(env: Env) -> Room {
        let config = Self::config(env.clone());
        let now = env.ledger().timestamp();
        let (day, week) = meters(&env);
        Room {
            limit: day.limit,
            used: day.used(now, config.window),
            room: day
                .room(now, config.window)
                .min(week.room(now, 7 * config.window)),
        }
    }

    pub fn payout(env: Env, deposit: Deposit) -> Option<Payout> {
        env.storage().persistent().get(&Key::Payout(deposit))
    }

    pub fn count(env: Env) -> u32 {
        env.storage().instance().get(&Key::Count).unwrap_or(0)
    }

    /// Up to 20 payouts, the newest first, after skipping `skip` of them.
    pub fn latest(env: Env, skip: u32) -> Vec<(Deposit, Payout)> {
        let mut list = Vec::new(&env);
        let end = Self::count(env.clone()).saturating_sub(skip);
        for n in (end.saturating_sub(20)..end).rev() {
            let deposit: Deposit = env.storage().persistent().get(&Key::Nth(n)).unwrap();
            let payout = Self::payout(env.clone(), deposit.clone()).unwrap();
            list.push_back((deposit, payout));
        }
        list
    }
}

fn find(env: &Env, deposit: &Deposit) -> Result<Payout, Error> {
    Payouts::payout(env.clone(), deposit.clone()).ok_or(Error::NoSuchPayout)
}

fn write_down(env: &Env, deposit: Deposit, tx: BytesN<32>, until: u64) -> Result<(), Error> {
    if Payouts::paused(env.clone()) {
        return Err(Error::Paused);
    }
    let now = env.ledger().timestamp();
    if until <= now || until > now + MAX_LIFE {
        return Err(Error::BadExpiry);
    }
    let mut payout = find(env, &deposit)?;
    match payout.state {
        State::Cleared => (),
        State::Signed(ref last) if now > last.until => (),
        State::Signed(_) => return Err(Error::StillValid),
        _ => return Err(Error::NotCleared),
    }
    payout.state = State::Signed(Signature { tx, until });
    put(env, deposit, &payout);
    Ok(())
}

fn put(env: &Env, deposit: Deposit, payout: &Payout) {
    save(env, &Key::Payout(deposit.clone()), payout);
    Moved {
        deposit,
        to: payout.to.clone(),
        amount: payout.amount,
        state: payout.state.clone(),
    }
    .publish(env);
}

fn clear(env: &Env, deposit: Deposit) -> Result<(), Error> {
    let mut payout = find(env, &deposit)?;
    if payout.state != State::Held {
        return Err(Error::NotHeld);
    }
    payout.state = State::Cleared;
    put(env, deposit, &payout);
    Ok(())
}

fn in_charge(env: &Env, caller: &Address) -> Result<(), Error> {
    caller.require_auth();
    let config = Payouts::config(env.clone());
    if *caller != config.owner && !config.guardians.contains(caller) {
        return Err(Error::NotInCharge);
    }
    Ok(())
}

fn set_paused(env: &Env, paused: bool) {
    env.storage().instance().set(&Key::Paused, &paused);
    Switched { paused }.publish(env);
}

fn propose(env: &Env, change: Change) {
    let ready_at = env.ledger().timestamp() + Payouts::config(env.clone()).wait;
    let proposal = Proposal {
        change,
        ready_at,
        expires_at: ready_at + GRACE,
    };
    env.storage().instance().set(&Key::Proposal, &proposal);
    Proposed {
        change: proposal.change,
        ready_at,
    }
    .publish(env);
}

/// Keeps what was used already, so changing the limit never makes room by itself.
fn put_limit(env: &Env, limit: i128) -> Result<(), Error> {
    let (mut day, mut week) = meters(env);
    (day.limit, week.limit) = (limit, weekly(limit)?);
    env.storage().instance().set(&Key::Meter, &day);
    env.storage().instance().set(&Key::Week, &week);
    LimitSet { limit }.publish(env);
    Ok(())
}

fn weekly(limit: i128) -> Result<i128, Error> {
    limit.checked_mul(WEEK).ok_or(Error::BadAmount)
}

fn meters(env: &Env) -> (Meter, Meter) {
    let store = env.storage().instance();
    (
        store.get(&Key::Meter).unwrap(),
        store.get(&Key::Week).unwrap(),
    )
}

/// Counts the amount in both windows, or in neither.
fn charge(env: &Env, config: &Config, amount: i128) -> bool {
    let now = env.ledger().timestamp();
    let (mut day, mut week) = meters(env);
    let fits =
        day.charge(now, config.window, amount) && week.charge(now, 7 * config.window, amount);
    if fits {
        env.storage().instance().set(&Key::Meter, &day);
        env.storage().instance().set(&Key::Week, &week);
    }
    fits
}

fn save<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &T) {
    let store = env.storage().persistent();
    store.set(key, value);
    store.extend_ttl(key, KEEP / 2, KEEP);
}
