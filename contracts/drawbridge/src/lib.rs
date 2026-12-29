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
//!    bridge gets its limit and no more.
//! 4. **Stopping is instant, allowing waits.** The guardian can stop anything
//!    that waits, and can create nothing.
//!
//! The issuer's classic account can mint without asking any contract, so it has
//! to be locked. A contract cannot check that. `npm run lock` does.
#![no_std]

mod meter;
mod types;

pub use meter::Meter;
pub use types::*;

use soroban_sdk::{
    contract, contractimpl, contracttype,
    token::{StellarAssetClient, TokenClient},
    Address, Env, Executable, String,
};

const DAY: u64 = 86_400;
const MAX_WAIT: u64 = 30 * DAY;
/// How long a proposal can be applied once it is ready.
const GRACE: u64 = 7 * DAY;
/// About 30 days of ledgers. Entries that expire are archived, not lost.
const KEEP: u32 = 518_400;

#[contracttype]
enum Key {
    Config,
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
    pub fn __constructor(
        env: Env,
        token: Address,
        owner: Address,
        guardian: Address,
        window: u64,
        wait: u64,
    ) -> Result<(), Error> {
        // Only the network's own asset code is accepted, so the token cannot
        // call back or lie. The native asset has that code but no admin.
        if token.executable() != Some(Executable::StellarAsset)
            || !matches!(
                StellarAssetClient::new(&env, &token).try_admin(),
                Ok(Ok(_))
            )
        {
            return Err(Error::NotAnAsset);
        }
        if window == 0
            || !window.is_multiple_of(meter::BUCKETS)
            || window > MAX_WAIT
            || wait == 0
            || wait > MAX_WAIT
        {
            return Err(Error::BadConfig);
        }
        if owner == guardian {
            return Err(Error::RoleConflict);
        }
        let config = Config {
            token,
            owner,
            guardian,
            window,
            wait,
        };
        env.storage().instance().set(&Key::Config, &config);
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

    /// Creates a held mint once it may pass. Anyone may call it.
    pub fn release(env: Env, id: u32) -> Result<(), Error> {
        let hold = hold(&env, id)?;
        if hold.cancelled {
            return Err(Error::Cancelled);
        }
        if env.ledger().timestamp() < hold.ready_at {
            return Err(Error::TooEarly);
        }
        let config = config(&env);
        let mut lane = lane(&env, &hold.bridge).ok_or(Error::NotABridge)?;
        if lane.meter.limit == 0 {
            return Err(Error::BridgeClosed);
        }
        if !hold.approved {
            let now = env.ledger().timestamp();
            if !lane.meter.charge(now, config.window, hold.amount) {
                return Err(Error::OverLimit);
            }
            write(&env, &Key::Lane(hold.bridge.clone()), &lane);
        }
        env.storage().persistent().remove(&Key::Hold(id));
        Released { id }.publish(&env);
        create(&env, &config, hold.bridge, hold.to, hold.amount);
        Ok(())
    }

    /// Lets one held mint pass the limit, after a full wait from now, so that
    /// the guardian always has time to object.
    pub fn approve(env: Env, id: u32) -> Result<u64, Error> {
        let config = config(&env);
        config.owner.require_auth();
        let mut hold = hold(&env, id)?;
        if hold.cancelled {
            return Err(Error::Cancelled);
        }
        hold.approved = true;
        hold.ready_at = env.ledger().timestamp() + config.wait;
        write(&env, &Key::Hold(id), &hold);
        Approved {
            id,
            ready_at: hold.ready_at,
        }
        .publish(&env);
        Ok(hold.ready_at)
    }

    /// Stops one held mint. The owner or the guardian can do it.
    pub fn cancel(env: Env, by: Address, id: u32) -> Result<(), Error> {
        require_in_charge(&env, &by)?;
        let mut hold = hold(&env, id)?;
        hold.cancelled = true;
        hold.approved = false;
        write(&env, &Key::Hold(id), &hold);
        HoldCancelled { id, by }.publish(&env);
        Ok(())
    }

    /// Undoes a cancel that hit an honest transfer. The wait starts again.
    pub fn reopen(env: Env, id: u32) -> Result<(), Error> {
        let config = config(&env);
        config.owner.require_auth();
        let mut hold = hold(&env, id)?;
        hold.cancelled = false;
        hold.approved = false;
        hold.ready_at = env.ledger().timestamp() + config.wait;
        write(&env, &Key::Hold(id), &hold);
        Reopened {
            id,
            ready_at: hold.ready_at,
        }
        .publish(&env);
        Ok(())
    }

    // ---- Settings -----------------------------------------------------------

    /// Shuts one bridge at once: new mints are held and held ones stay held.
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

    /// Queues a change of owner or guardian, or handing the asset over.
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
        if now < proposal.ready_at {
            return Err(Error::TooEarly);
        }
        if now > proposal.expires_at {
            return Err(Error::Expired);
        }
        let mut config = config(&env);
        match proposal.change {
            Change::Limit(bridge, limit) => {
                if cuts(&env, &bridge) != proposal.cuts {
                    return Err(Error::Outdated);
                }
                raise(&env, &config, bridge, limit)?;
            }
            Change::Owner(address) => {
                require_free(&env, &config, &address)?;
                address.require_auth();
                config.owner = address;
                env.storage().instance().set(&Key::Config, &config);
            }
            Change::Guardian(address) => {
                require_free(&env, &config, &address)?;
                config.guardian = address;
                env.storage().instance().set(&Key::Config, &config);
            }
            Change::HandOver(address) => asset(&env, &config).set_admin(&address),
        }
        env.storage().persistent().remove(&key);
        Applied { id }.publish(&env);
        Ok(())
    }

    pub fn cancel_proposal(env: Env, by: Address, id: u32) -> Result<(), Error> {
        require_in_charge(&env, &by)?;
        let key = Key::Proposal(id);
        if !env.storage().persistent().has(&key) {
            return Err(Error::NoSuchProposal);
        }
        env.storage().persistent().remove(&key);
        ProposalCancelled { id, by }.publish(&env);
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

    pub fn room(env: Env, bridge: Address) -> Option<Room> {
        let meter = lane(&env, &bridge)?.meter;
        let window = config(&env).window;
        let now = env.ledger().timestamp();
        let mut free = meter.clone();
        // Measured against the largest limit, `room` shows what was used even
        // after a cut below it.
        free.limit = i128::MAX;
        Some(Room {
            limit: meter.limit,
            used: i128::MAX - free.room(now, window),
            room: meter.room(now, window),
        })
    }

    pub fn held(env: Env, id: u32) -> Option<Hold> {
        read(&env, &Key::Hold(id))
    }

    /// How many mints were ever held. Ids run from 1 to this.
    pub fn held_count(env: Env) -> u32 {
        env.storage().instance().get(&Key::Holds).unwrap_or(0)
    }

    pub fn proposal(env: Env, id: u32) -> Option<Proposal> {
        read(&env, &Key::Proposal(id))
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
    if lane.meter.charge(now, config.window, amount) {
        write(env, &Key::Lane(bridge.clone()), &lane);
        create(env, &config, bridge, to, amount);
        return Ok(());
    }
    let id = next(env, &Key::Holds);
    let ready_at = now + config.wait;
    let hold = Hold {
        bridge: bridge.clone(),
        to: to.clone(),
        amount,
        ready_at,
        approved: false,
        cancelled: false,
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

// ---- Limits -----------------------------------------------------------------

fn cut(env: &Env, bridge: Address, mut lane: Lane, limit: i128) {
    lane.meter.limit = limit;
    lane.cuts += 1;
    write(env, &Key::Lane(bridge.clone()), &lane);
    LimitSet { bridge, limit }.publish(env);
}

/// Keeps what was already used, so a raise never refills the limit.
fn raise(env: &Env, config: &Config, bridge: Address, limit: i128) -> Result<(), Error> {
    if bridge == config.owner || bridge == config.guardian {
        return Err(Error::RoleConflict);
    }
    let mut lane = lane(env, &bridge).unwrap_or(Lane {
        meter: Meter::new(env, 0),
        cuts: 0,
    });
    lane.meter.limit = limit;
    write(env, &Key::Lane(bridge.clone()), &lane);
    LimitSet { bridge, limit }.publish(env);
    Ok(())
}

fn propose(env: &Env, config: &Config, change: Change) -> Result<u32, Error> {
    let cuts = match &change {
        Change::Limit(_, limit) if *limit < 0 => return Err(Error::BadAmount),
        Change::Limit(bridge, _) => cuts(env, bridge),
        _ => 0,
    };
    let id = next(env, &Key::Proposals);
    let ready_at = env.ledger().timestamp() + config.wait;
    let proposal = Proposal {
        change: change.clone(),
        ready_at,
        expires_at: ready_at + GRACE,
        cuts,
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
    if *by == config.owner || *by == config.guardian {
        Ok(())
    } else {
        Err(Error::NotInCharge)
    }
}

/// Roles only limit each other while different addresses hold them.
fn require_free(env: &Env, config: &Config, address: &Address) -> Result<(), Error> {
    if *address == config.owner || *address == config.guardian || lane(env, address).is_some() {
        Err(Error::RoleConflict)
    } else {
        Ok(())
    }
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

fn cuts(env: &Env, bridge: &Address) -> u32 {
    lane(env, bridge).map_or(0, |l| l.cuts)
}

fn hold(env: &Env, id: u32) -> Result<Hold, Error> {
    read(env, &Key::Hold(id)).ok_or(Error::NoSuchHold)
}

fn next(env: &Env, key: &Key) -> u32 {
    let id = env.storage().instance().get(key).unwrap_or(0u32) + 1;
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
