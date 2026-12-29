use crate::meter::Meter;
use soroban_sdk::{contracterror, contractevent, contracttype, Address, Vec};

/// Numbered from 201, because errors of the asset contract (1 and up) reach the
/// caller unchanged.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    /// The token is not a Stellar asset with an issuer.
    NotAnAsset = 201,
    BadConfig = 202,
    BadAmount = 203,
    NotABridge = 204,
    /// The caller is neither the owner nor a guardian.
    NotInCharge = 205,
    /// One address may hold only one role.
    RoleConflict = 206,
    NoSuchHold = 207,
    NoSuchProposal = 208,
    TooEarly = 209,
    Cancelled = 210,
    /// A held mint that is still too big for the bridge's limit. It needs the
    /// owner's approval, or room under the limit.
    OverLimit = 211,
    /// Limit 0. Nothing held for this bridge can be released.
    BridgeClosed = 212,
    Expired = 213,
    /// The limit of the bridge changed after this was proposed.
    Outdated = 214,
    /// The owner or enough guardians objected to it.
    Stopped = 215,
    /// This mint was created already.
    Released = 216,
    TooManyBridges = 217,
    /// Another contract or account is the admin of the asset, so a held mint
    /// could never be created. The bridge has to try again later.
    NotInControl = 218,
    /// Only a cancelled mint can be reopened.
    NotCancelled = 219,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub token: Address,
    /// Runs the asset: limits, approvals, freeze and clawback.
    pub owner: Address,
    /// Each of them can stop things alone. None can create, raise or approve.
    pub guardians: Vec<Address>,
    /// Length of every limit's window in seconds. Can never change.
    pub window: u64,
    /// How long anything risky waits in public. Can never change.
    pub wait: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Lane {
    pub meter: Meter,
    /// Counts seven windows, so that a slow theft is noticed. See `WEEK`.
    pub week: Meter,
    /// Goes up when the bridge is paused, which voids approvals before.
    pub pauses: u32,
    /// Goes up with every new limit, which voids proposals before.
    pub changes: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Room {
    pub limit: i128,
    pub used: i128,
    pub room: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Hold {
    pub bridge: Address,
    pub to: Address,
    /// What was not created yet.
    pub amount: i128,
    pub ready_at: u64,
    pub state: State,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum State {
    /// Nobody decided anything. It passes when it fits the limit.
    Waiting,
    /// The owner let it pass the limit. Holds a number that changes when
    /// the bridge is paused, or when the owner or the admin changes. If it did,
    /// this counts as `Waiting`.
    Approved(u32),
    Cancelled,
    Released,
}

/// What the person who waits for a held mint wants to know.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outlook {
    /// All of it can be released from this time on. For a mint that waits for
    /// room that is the earliest time, because newer mints use the same limit.
    /// Parts of it can be released before.
    From(u64),
    /// Larger than the limit. Only the owner can let it pass.
    NeedsOwner,
    /// The bridge is paused. The owner can approve it or open the bridge.
    Paused,
    /// Drawbridge is not the admin of the asset.
    NotInControl,
    Cancelled,
    Released,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change {
    /// Adds a bridge or raises its limit.
    Limit(Address, i128),
    Owner(Address),
    /// Replaces all guardians.
    Guardians(Vec<Address>),
    /// Gives the asset's admin role to another address. Ends all protection.
    HandOver(Address),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Proposal {
    pub change: Change,
    pub ready_at: u64,
    pub expires_at: u64,
    /// `Lane::changes` when it was proposed.
    pub changes: u32,
}

#[contractevent]
pub struct Minted {
    #[topic]
    pub bridge: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Held {
    #[topic]
    pub bridge: Address,
    #[topic]
    pub to: Address,
    pub id: u32,
    pub amount: i128,
    pub ready_at: u64,
}

#[contractevent]
pub struct Approved {
    #[topic]
    pub id: u32,
    pub ready_at: u64,
}

#[contractevent]
pub struct HoldCancelled {
    #[topic]
    pub id: u32,
    pub by: Address,
}

#[contractevent]
pub struct Reopened {
    #[topic]
    pub id: u32,
    pub ready_at: u64,
}

#[contractevent]
pub struct Released {
    #[topic]
    pub id: u32,
    pub amount: i128,
    /// What stays held.
    pub left: i128,
}

#[contractevent]
pub struct LimitSet {
    #[topic]
    pub bridge: Address,
    pub limit: i128,
}

#[contractevent]
pub struct Proposed {
    #[topic]
    pub id: u32,
    pub change: Change,
    pub ready_at: u64,
}

/// `by` is against this proposal and all proposals before it.
#[contractevent]
pub struct Objected {
    #[topic]
    pub by: Address,
    pub up_to: u32,
}

#[contractevent]
pub struct Applied {
    #[topic]
    pub id: u32,
}
