use crate::meter::Meter;
use soroban_sdk::{contracterror, contractevent, contracttype, Address};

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
    /// The caller is neither the owner nor the guardian.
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
    /// The bridge was cut or closed after this raise was proposed.
    Outdated = 214,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub token: Address,
    /// Runs the asset: limits, approvals, freeze and clawback.
    pub owner: Address,
    /// Can only stop things. Cannot create, raise or approve anything.
    pub guardian: Address,
    /// Length of every limit's window in seconds. Can never change.
    pub window: u64,
    /// How long anything risky waits in public. Can never change.
    pub wait: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Lane {
    pub meter: Meter,
    /// Goes up when the limit is cut, which voids raises proposed before.
    pub cuts: u32,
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
    pub amount: i128,
    pub ready_at: u64,
    /// The owner let it pass the limit. Still has to wait until `ready_at`.
    pub approved: bool,
    pub cancelled: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change {
    /// Adds a bridge or raises its limit.
    Limit(Address, i128),
    Owner(Address),
    Guardian(Address),
    /// Gives the asset's admin role to another address. Ends all protection.
    HandOver(Address),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Proposal {
    pub change: Change,
    pub ready_at: u64,
    pub expires_at: u64,
    pub cuts: u32,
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

#[contractevent]
pub struct ProposalCancelled {
    #[topic]
    pub id: u32,
    pub by: Address,
}

#[contractevent]
pub struct Applied {
    #[topic]
    pub id: u32,
}
