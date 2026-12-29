//! Drawbridge is the safety lock between a bridge and a Stellar token.
//!
//! It holds the admin role of a Stellar asset, so every bridge has to mint
//! through it. Axelar and LayerZero already know how to call it: see
//! `mint_from` and `mint`.
//!
//! 1. **Each bridge has its own limit** in any rolling window.
//! 2. **A mint over the limit is held, not refused.** The bridge's message
//!    completes, so nothing is stuck on the bridge, and no units exist yet.
//! 3. **A held mint can never beat the limit by waiting.** Without the owner's
//!    approval it is released only when it fits. If everybody sleeps, a hacked
//!    bridge gets its limit per window and no more.
//! 4. **Stopping is instant, allowing waits.** Each guardian can stop anything
//!    that waits, and can create nothing. The one exception is replacing the
//!    guardians: one can slow it down, most of them can stop it.
//! 5. **Cancelling a mint pauses its bridge.** Nobody forges just one message.
//!    What still arrives is held, so no honest transfer is lost.
//!
//! The issuer's classic account can mint without asking any contract, so it has
//! to be locked. A contract cannot check that. `npm run close` does.
#![no_std]

mod meter;
mod types;

pub use meter::Meter;
pub use types::*;

use soroban_sdk::{
    contract, contractimpl, contracttype,
    token::{StellarAssetClient, TokenClient},
    Address, Env, Executable, String, Vec,
};

const DAY: u64 = 86_400;
/// Shorter waits would give guardians no real chance to react.
const MIN_WAIT: u64 = 3_600;
const MAX_WAIT: u64 = 30 * DAY;
/// Replacing the guardians takes this many waits if one of them objects.
const DISPUTED: u64 = 7;
/// How long a proposal can be applied once it is ready.
const GRACE: u64 = 7 * DAY;
/// About 30 days of ledgers. Entries that expire are archived, not lost.
const KEEP: u32 = 518_400;
/// A bridge may use its limit this many times in any seven windows. A thief who
/// stays just under the limit runs into holds within days, and holds are loud.
const WEEK: i128 = 3;
const MAX_GUARDIANS: u32 = 9;
/// Every bridge can be listed in one call.
const MAX_BRIDGES: u32 = 20;

#[contracttype]
enum Key {
    Config,
    Bridges,
    /// Proposals up to this one are dead, because the owner withdrew them or the
    /// guardians changed.
    Void,
    /// Goes up when the owner or the admin of the asset changes. That voids every
    /// approval before, also for bridges that are not listed any more.
    Era,
    /// The last proposal that this guardian is against, and all before it.
    Objected(Address),
    Holds,
    Proposals,
    Lane(Address),
    Hold(u32),
    Proposal(u32),
}

#[contract]
pub struct Drawbridge;

#[contractimpl]
impl Drawbridge {
    /// `bridges` lists each bridge with its limit per window.
    pub fn __constructor(
        env: Env,
        token: Address,
        owner: Address,
        guardians: Vec<Address>,
        window: u64,
        wait: u64,
        bridges: Vec<(Address, i128)>,
    ) -> Result<(), Error> {
        // Only the network's own asset code is accepted, so the token cannot
        // call back or lie. The native asset has that code but no admin.
        if token.executable() != Some(Executable::StellarAsset)
            || !matches!(StellarAssetClient::new(&env, &token).try_admin(), Ok(Ok(_)))
        {
            return Err(Error::NotAnAsset);
        }
        if window < MIN_WAIT
            || !window.is_multiple_of(meter::BUCKETS)
            || window > MAX_WAIT
            || !(MIN_WAIT..=MAX_WAIT).contains(&wait)
        {
            return Err(Error::BadConfig);
        }
        let mut config = Config {
            token,
            owner,
            guardians: Vec::new(&env),
            window,
            wait,
        };
        appoint(&env, &mut config, guardians)?;
        for (bridge, limit) in bridges {
            if limit < 0 {
                return Err(Error::BadAmount);
            }
            raise(&env, &config, bridge, limit)?;
        }
        Ok(())
    }

    // ---- What bridges call --------------------------------------------------

    /// Called by an Axelar token manager of type `MintBurnFrom`.
    pub fn mint_from(env: Env, spender: Address, to: Address, amount: i128) -> Result<(), Error> {
        bridge_mint(&env, spender, to, amount)
    }

    /// The `Mintable` interface that a LayerZero OFT calls on Stellar.
    pub fn mint(env: Env, to: Address, amount: i128, operator: Address) -> Result<(), Error> {
        bridge_mint(&env, operator, to, amount)
    }

    /// Called by Axelar when a holder sends units away.
    pub fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        TokenClient::new(&env, &config(&env).token).burn(&from, &amount);
    }

    // ---- Held mints ---------------------------------------------------------

    /// Creates a held mint once it may pass. Anyone may call it. If the bridge
    /// has room for a part only, that part is created and the rest stays held, so
    /// a trickle of tiny mints cannot keep a large one waiting for ever. A mint
    /// that is larger than the whole limit gets no parts.
    pub fn release(env: Env, id: u32) -> Result<(), Error> {
        let mut hold = hold(&env, id)?;
        match hold.state {
            State::Cancelled => return Err(Error::Cancelled),
            State::Released => return Err(Error::Released),
            _ => {}
        }
        let now = env.ledger().timestamp();
        if now < hold.ready_at {
            return Err(Error::TooEarly);
        }
        let config = config(&env);
        let mut lane = lane(&env, &hold.bridge).ok_or(Error::NotABridge)?;
        let amount = if hold.approved(&env, &lane) {
            hold.amount
        } else if lane.meter.limit == 0 {
            return Err(Error::BridgeClosed);
        } else if hold.amount > lane.meter.limit {
            return Err(Error::OverLimit);
        } else {
            let part = hold.amount.min(lane.room(now, config.window));
            if part == 0 {
                return Err(Error::OverLimit);
            }
            lane.charge(now, config.window, part);
            write(&env, &Key::Lane(hold.bridge.clone()), &lane);
            part
        };
        if amount == hold.amount {
            hold.state = State::Released;
        }
        hold.amount -= amount;
        write(&env, &Key::Hold(id), &hold);
        Released {
            id,
            amount,
            left: hold.amount,
        }
        .publish(&env);
        create(&env, &config, hold.bridge, hold.to, amount);
        Ok(())
    }

    /// Lets one held mint pass the limit, after a full wait from now, so that
    /// the guardians always have time to object. Also works while the bridge is
    /// paused, so honest transfers need not wait for it.
    pub fn approve(env: Env, id: u32) -> Result<u64, Error> {
        let mut hold = owned(&env, id)?;
        // Otherwise the wait could be over before anybody relies on Drawbridge.
        if !in_control(&env, &config(&env)) {
            return Err(Error::NotInControl);
        }
        if hold.state == State::Cancelled {
            return Err(Error::Cancelled);
        }
        let lane = lane(&env, &hold.bridge).ok_or(Error::NotABridge)?;
        hold.state = State::Approved(lane.stamp(&env));
        let ready_at = wait_again(&env, id, hold);
        Approved { id, ready_at }.publish(&env);
        Ok(ready_at)
    }

    /// Stops one held mint for good and pauses its bridge. The owner or any
    /// guardian can do it.
    pub fn cancel(env: Env, by: Address, id: u32) -> Result<(), Error> {
        require_in_charge(&env, &by)?;
        let mut hold = hold(&env, id)?;
        match hold.state {
            State::Released => return Err(Error::Released),
            State::Cancelled => return Err(Error::Cancelled),
            _ => {}
        }
        let mut lane = lane(&env, &hold.bridge).ok_or(Error::NotABridge)?;
        // A bridge that is paused already keeps its approvals, so that forged
        // mints can be cancelled one by one next to approved honest ones.
        if lane.meter.limit > 0 {
            cut(&env, hold.bridge.clone(), lane, 0);
        } else {
            // Proposals to open it again are void all the same.
            lane.changes += 1;
            write(&env, &Key::Lane(hold.bridge.clone()), &lane);
        }
        hold.state = State::Cancelled;
        write(&env, &Key::Hold(id), &hold);
        HoldCancelled { id, by }.publish(&env);
        Ok(())
    }

    /// Undoes a cancel that hit an honest transfer. The wait starts again.
    pub fn reopen(env: Env, id: u32) -> Result<(), Error> {
        let mut hold = owned(&env, id)?;
        if !in_control(&env, &config(&env)) {
            return Err(Error::NotInControl);
        }
        if hold.state != State::Cancelled {
            return Err(Error::NotCancelled);
        }
        hold.state = State::Waiting;
        let ready_at = wait_again(&env, id, hold);
        Reopened { id, ready_at }.publish(&env);
        Ok(())
    }

    // ---- Settings -----------------------------------------------------------

    /// Pauses one bridge at once. New mints are held, held ones stay held, and
    /// approvals and proposals for it that wait are void.
    pub fn close(env: Env, by: Address, bridge: Address) -> Result<(), Error> {
        require_in_charge(&env, &by)?;
        let lane = lane(&env, &bridge).ok_or(Error::NotABridge)?;
        cut(&env, bridge, lane, 0);
        Ok(())
    }

    /// Cuts a limit at once and returns `None`. Adding a bridge or raising a
    /// limit becomes a proposal, except while Drawbridge does not control the
    /// asset yet and nothing can be minted through it.
    pub fn set_limit(env: Env, bridge: Address, limit: i128) -> Result<Option<u32>, Error> {
        let config = config(&env);
        config.owner.require_auth();
        if limit < 0 {
            return Err(Error::BadAmount);
        }
        let lane = lane(&env, &bridge);
        if let Some(lane) = lane {
            if limit <= lane.meter.limit {
                cut(&env, bridge, lane, limit);
                return Ok(None);
            }
        }
        if !in_control(&env, &config) {
            raise(&env, &config, bridge, limit)?;
            return Ok(None);
        }
        propose(&env, &config, Change::Limit(bridge, limit)).map(Some)
    }

    /// Queues a change of owner or guardians, or handing the asset over.
    pub fn propose(env: Env, change: Change) -> Result<u32, Error> {
        let config = config(&env);
        config.owner.require_auth();
        propose(&env, &config, change)
    }

    /// Applies a proposal that has waited. Anyone may call it, but a new owner
    /// has to sign, so the asset cannot be sent to an address nobody holds.
    pub fn apply(env: Env, id: u32) -> Result<(), Error> {
        let key = Key::Proposal(id);
        let proposal: Proposal = read(&env, &key).ok_or(Error::NoSuchProposal)?;
        let now = env.ledger().timestamp();
        let mut config = config(&env);
        if stopped(&env, &config, id, &proposal.change) {
            return Err(Error::Stopped);
        }
        let delay = delay(&env, &config, id, &proposal.change);
        if now < proposal.ready_at + delay {
            return Err(Error::TooEarly);
        }
        if now > proposal.expires_at {
            return Err(Error::Expired);
        }
        match proposal.change {
            Change::Limit(bridge, limit) => {
                if changes(&env, &bridge) != proposal.changes {
                    return Err(Error::Outdated);
                }
                raise(&env, &config, bridge, limit)?;
            }
            Change::Owner(address) => {
                require_free(&env, &config, &address)?;
                address.require_auth();
                config.owner = address;
                // Nothing that the owner before asked for or approved goes on.
                next(&env, &Key::Era);
                void(&env, count(&env, &Key::Proposals));
                env.storage().instance().set(&Key::Config, &config);
            }
            Change::Guardians(guardians) => {
                appoint(&env, &mut config, guardians)?;
                // The new guardians get a full wait to look at every proposal.
                // Approved mints go on. The guardians before saw those.
                void(&env, count(&env, &Key::Proposals));
            }
            Change::HandOver(address) => {
                // An account has to sign, so a wrong address cannot take it. Most
                // contracts could not, so for them this is up to the owner.
                if !is_contract(&address) {
                    address.require_auth();
                }
                // If the asset ever comes back, approvals start anew.
                next(&env, &Key::Era);
                void(&env, count(&env, &Key::Proposals));
                asset(&env, &config).set_admin(&address);
            }
        }
        env.storage().persistent().remove(&key);
        Applied { id }.publish(&env);
        Ok(())
    }

    /// Says no to a proposal and to all proposals before it, so a flood of them
    /// needs one answer. The owner's no and any guardian's no are enough, with
    /// one exception: replacing the guardians is stopped only by most of them.
    /// Otherwise a stolen guardian key could keep its place for ever. One no
    /// makes it take seven waits, which is time to wake the others.
    pub fn object(env: Env, by: Address, up_to: u32) -> Result<(), Error> {
        require_in_charge(&env, &by)?;
        if up_to == 0 || up_to > count(&env, &Key::Proposals) {
            return Err(Error::NoSuchProposal);
        }
        if by == config(&env).owner {
            void(&env, up_to);
        } else {
            let key = Key::Objected(by.clone());
            write(&env, &key, &read(&env, &key).unwrap_or(0).max(up_to));
        }
        Objected { by, up_to }.publish(&env);
        Ok(())
    }

    // ---- Issuer powers that the locked key used to have ---------------------

    /// Freezes or unfreezes a holder.
    pub fn set_authorized(env: Env, holder: Address, authorized: bool) {
        let config = config(&env);
        config.owner.require_auth();
        asset(&env, &config).set_authorized(&holder, &authorized);
    }

    pub fn clawback(env: Env, from: Address, amount: i128) {
        let config = config(&env);
        config.owner.require_auth();
        asset(&env, &config).clawback(&from, &amount);
    }

    // ---- Views --------------------------------------------------------------

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    /// False until the asset's admin role has been given to this contract.
    pub fn in_control(env: Env) -> bool {
        in_control(&env, &config(&env))
    }

    /// Every bridge that can mint new units, and paused ones until their place is
    /// needed. A mint that was held and approved before can outlive that.
    pub fn bridges(env: Env) -> Vec<Address> {
        bridges(&env)
    }

    pub fn room(env: Env, bridge: Address) -> Option<Room> {
        let lane = lane(&env, &bridge)?;
        let window = config(&env).window;
        let now = env.ledger().timestamp();
        Some(Room {
            limit: lane.meter.limit,
            used: lane.meter.used(now, window),
            room: lane.room(now, window),
        })
    }

    /// When a held mint can arrive, or what it is waiting for.
    pub fn outlook(env: Env, id: u32) -> Option<Outlook> {
        let hold: Hold = read(&env, &Key::Hold(id))?;
        let config = config(&env);
        let lane = lane(&env, &hold.bridge)?;
        let now = env.ledger().timestamp();
        Some(match hold.state {
            State::Cancelled => Outlook::Cancelled,
            State::Released => Outlook::Released,
            _ if !in_control(&env, &config) => Outlook::NotInControl,
            _ if hold.approved(&env, &lane) => Outlook::From(hold.ready_at),
            _ if lane.meter.limit == 0 => Outlook::Paused,
            _ => match lane.fits_at(now.max(hold.ready_at), config.window, hold.amount) {
                Some(at) => Outlook::From(at),
                None => Outlook::NeedsOwner,
            },
        })
    }

    pub fn held(env: Env, id: u32) -> Option<Hold> {
        read(&env, &Key::Hold(id))
    }

    /// How many mints were ever held. Ids run from 1 to this.
    pub fn held_count(env: Env) -> u32 {
        count(&env, &Key::Holds)
    }

    /// `None` if it was applied or stopped, or if the limit changed since.
    pub fn proposal(env: Env, id: u32) -> Option<Proposal> {
        let mut proposal: Proposal = read(&env, &Key::Proposal(id))?;
        let config = config(&env);
        if stopped(&env, &config, id, &proposal.change) {
            return None;
        }
        if let Change::Limit(bridge, _) = &proposal.change {
            if changes(&env, bridge) != proposal.changes {
                return None;
            }
        }
        let delay = delay(&env, &config, id, &proposal.change);
        proposal.ready_at += delay;
        Some(proposal)
    }

    /// How many proposals were ever made. Ids run from 1 to this.
    pub fn proposal_count(env: Env) -> u32 {
        count(&env, &Key::Proposals)
    }

    // Bridges read these from the token address they are given.
    pub fn decimals(env: Env) -> u32 {
        TokenClient::new(&env, &config(&env).token).decimals()
    }
    pub fn name(env: Env) -> String {
        TokenClient::new(&env, &config(&env).token).name()
    }
    pub fn symbol(env: Env) -> String {
        TokenClient::new(&env, &config(&env).token).symbol()
    }
    pub fn balance(env: Env, id: Address) -> i128 {
        TokenClient::new(&env, &config(&env).token).balance(&id)
    }
}

// ---- Minting ----------------------------------------------------------------

fn bridge_mint(env: &Env, bridge: Address, to: Address, amount: i128) -> Result<(), Error> {
    bridge.require_auth();
    if amount <= 0 {
        return Err(Error::BadAmount);
    }
    let mut lane = lane(env, &bridge).ok_or(Error::NotABridge)?;
    let config = config(env);
    let now = env.ledger().timestamp();
    if lane.charge(now, config.window, amount) {
        write(env, &Key::Lane(bridge.clone()), &lane);
        create(env, &config, bridge, to, amount);
        return Ok(());
    }
    // A mint within the limit fails by itself then, and the bridge can retry it.
    // A held one must not be accepted either.
    if !in_control(env, &config) {
        return Err(Error::NotInControl);
    }
    // A bridge may tell a contract that its units are there right after this call,
    // and the contract would believe it. The bridge can try again when there is room.
    if is_contract(&to) {
        return Err(Error::OverLimit);
    }
    // No account can have more than this, so it would be held for ever.
    if amount > i64::MAX as i128 {
        return Err(Error::BadAmount);
    }
    let id = next(env, &Key::Holds);
    let ready_at = now + config.wait;
    let hold = Hold {
        bridge: bridge.clone(),
        to: to.clone(),
        amount,
        ready_at,
        state: State::Waiting,
    };
    write(env, &Key::Hold(id), &hold);
    Held {
        bridge,
        to,
        id,
        amount,
        ready_at,
    }
    .publish(env);
    Ok(())
}

/// The only place where units are created.
fn create(env: &Env, config: &Config, bridge: Address, to: Address, amount: i128) {
    asset(env, config).mint(&to, &amount);
    Minted { bridge, to, amount }.publish(env);
}

/// A held mint, for the owner. A mint that was created cannot change any more.
fn owned(env: &Env, id: u32) -> Result<Hold, Error> {
    config(env).owner.require_auth();
    let hold = hold(env, id)?;
    if hold.state == State::Released {
        return Err(Error::Released);
    }
    Ok(hold)
}

fn wait_again(env: &Env, id: u32, mut hold: Hold) -> u64 {
    hold.ready_at = env.ledger().timestamp() + config(env).wait;
    write(env, &Key::Hold(id), &hold);
    hold.ready_at
}

// ---- Limits -----------------------------------------------------------------

impl Hold {
    fn approved(&self, env: &Env, lane: &Lane) -> bool {
        self.state == State::Approved(lane.stamp(env))
    }
}

impl Lane {
    /// Both numbers only go up, so their sum changes whenever one of them does.
    fn stamp(&self, env: &Env) -> u32 {
        self.pauses + count(env, &Key::Era)
    }

    fn new(env: &Env) -> Self {
        Self {
            meter: Meter::new(env, 0),
            week: Meter::new(env, 0),
            pauses: 0,
            changes: 0,
        }
    }

    fn set(&mut self, limit: i128) {
        self.changes += 1;
        if limit == 0 {
            self.pauses += 1;
        }
        self.meter.limit = limit;
        self.week.limit = limit.saturating_mul(WEEK);
    }

    fn room(&self, now: u64, window: u64) -> i128 {
        let week = self.week.room(now, 7 * window);
        self.meter.room(now, window).min(week)
    }

    fn charge(&mut self, now: u64, window: u64, amount: i128) -> bool {
        amount <= self.room(now, window)
            && self.meter.charge(now, window, amount)
            && self.week.charge(now, 7 * window, amount)
    }

    /// Room only grows while nothing is charged, so both limits allow it from
    /// the later of the two moments on.
    fn fits_at(&self, now: u64, window: u64, amount: i128) -> Option<u64> {
        let day = self.meter.fits_at(now, window, amount)?;
        let week = self.week.fits_at(now, 7 * window, amount)?;
        Some(day.max(week))
    }
}

fn cut(env: &Env, bridge: Address, mut lane: Lane, limit: i128) {
    lane.set(limit);
    write(env, &Key::Lane(bridge.clone()), &lane);
    LimitSet { bridge, limit }.publish(env);
}

/// Keeps what was already used, so a raise never refills the limit.
fn raise(env: &Env, config: &Config, bridge: Address, limit: i128) -> Result<(), Error> {
    if bridge == config.owner || config.guardians.contains(&bridge) {
        return Err(Error::RoleConflict);
    }
    let mut bridges = bridges(env);
    if !bridges.contains(&bridge) {
        if bridges.len() == MAX_BRIDGES {
            let paused = |b: &Address| lane(env, b).is_some_and(|l| l.meter.limit == 0);
            let free = bridges.iter().position(|b| paused(&b));
            bridges.remove(free.ok_or(Error::TooManyBridges)? as u32);
        }
        bridges.push_back(bridge.clone());
        env.storage().instance().set(&Key::Bridges, &bridges);
    }
    let mut lane = lane(env, &bridge).unwrap_or_else(|| Lane::new(env));
    lane.set(limit);
    write(env, &Key::Lane(bridge.clone()), &lane);
    LimitSet { bridge, limit }.publish(env);
    Ok(())
}

fn propose(env: &Env, config: &Config, change: Change) -> Result<u32, Error> {
    // Otherwise the wait could be over before anybody relies on Drawbridge.
    if !in_control(env, config) {
        return Err(Error::NotInControl);
    }
    let changes = match &change {
        Change::Limit(_, limit) if *limit < 0 => return Err(Error::BadAmount),
        Change::Limit(bridge, _) => changes(env, bridge),
        _ => 0,
    };
    let id = next(env, &Key::Proposals);
    let ready_at = env.ledger().timestamp() + config.wait;
    // A dispute moves the start and never the end, or it could bring back a
    // proposal that had expired.
    let dispute = match &change {
        Change::Guardians(_) => (DISPUTED - 1) * config.wait,
        _ => 0,
    };
    let proposal = Proposal {
        change: change.clone(),
        ready_at,
        expires_at: ready_at + dispute + GRACE,
        changes,
    };
    write(env, &Key::Proposal(id), &proposal);
    Proposed {
        id,
        change,
        ready_at,
    }
    .publish(env);
    Ok(id)
}

// ---- Checks -----------------------------------------------------------------

fn require_in_charge(env: &Env, by: &Address) -> Result<(), Error> {
    by.require_auth();
    let config = config(env);
    if *by == config.owner || config.guardians.contains(by) {
        Ok(())
    } else {
        Err(Error::NotInCharge)
    }
}

/// Roles only limit each other while different addresses hold them.
fn require_free(env: &Env, config: &Config, address: &Address) -> Result<(), Error> {
    if *address == config.owner
        || config.guardians.contains(address)
        || lane(env, address).is_some()
    {
        Err(Error::RoleConflict)
    } else {
        Ok(())
    }
}

/// At least two, so that one stolen or lost key is never the only one.
fn appoint(env: &Env, config: &mut Config, guardians: Vec<Address>) -> Result<(), Error> {
    if guardians.len() < 2 || guardians.len() > MAX_GUARDIANS {
        return Err(Error::BadConfig);
    }
    config.guardians = Vec::new(env);
    for guardian in guardians {
        require_free(env, config, &guardian)?;
        config.guardians.push_back(guardian);
    }
    env.storage().instance().set(&Key::Config, config);
    Ok(())
}

fn is_contract(address: &Address) -> bool {
    matches!(
        address.executable(),
        Some(Executable::Wasm(_) | Executable::StellarAsset)
    )
}

/// How many guardians are against a proposal.
fn against(env: &Env, config: &Config, id: u32) -> u32 {
    config
        .guardians
        .iter()
        .filter(|g| read::<u32>(env, &Key::Objected(g.clone())).is_some_and(|up_to| up_to >= id))
        .count() as u32
}

/// Extra time that an objection buys.
fn delay(env: &Env, config: &Config, id: u32, change: &Change) -> u64 {
    match change {
        Change::Guardians(_) if against(env, config, id) > 0 => (DISPUTED - 1) * config.wait,
        _ => 0,
    }
}

fn stopped(env: &Env, config: &Config, id: u32, change: &Change) -> bool {
    let enough = match change {
        Change::Guardians(_) => config.guardians.len() / 2 + 1,
        _ => 1,
    };
    id <= count(env, &Key::Void) || against(env, config, id) >= enough
}

fn void(env: &Env, up_to: u32) {
    let up_to = up_to.max(count(env, &Key::Void));
    env.storage().instance().set(&Key::Void, &up_to);
}

fn in_control(env: &Env, config: &Config) -> bool {
    asset(env, config).admin() == env.current_contract_address()
}

// ---- Storage ----------------------------------------------------------------

fn config(env: &Env) -> Config {
    env.storage().instance().extend_ttl(KEEP / 2, KEEP);
    env.storage().instance().get(&Key::Config).unwrap()
}

fn asset<'a>(env: &Env, config: &Config) -> StellarAssetClient<'a> {
    StellarAssetClient::new(env, &config.token)
}

fn lane(env: &Env, bridge: &Address) -> Option<Lane> {
    read(env, &Key::Lane(bridge.clone()))
}

fn changes(env: &Env, bridge: &Address) -> u32 {
    lane(env, bridge).map_or(0, |l| l.changes)
}

fn hold(env: &Env, id: u32) -> Result<Hold, Error> {
    read(env, &Key::Hold(id)).ok_or(Error::NoSuchHold)
}

fn bridges(env: &Env) -> Vec<Address> {
    let stored = env.storage().instance().get(&Key::Bridges);
    stored.unwrap_or_else(|| Vec::new(env))
}

fn count(env: &Env, key: &Key) -> u32 {
    env.storage().instance().get(key).unwrap_or(0)
}

fn next(env: &Env, key: &Key) -> u32 {
    let id = count(env, key) + 1;
    env.storage().instance().set(key, &id);
    id
}

fn read<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key) -> Option<T> {
    env.storage().persistent().get(key)
}

fn write<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &T) {
    env.storage().persistent().set(key, value);
    env.storage().persistent().extend_ttl(key, KEEP / 2, KEEP);
}
