use soroban_sdk::{contracterror, contractevent, contracttype, Address, BytesN, Vec};

/// Numbered from 301, so that they are never mistaken for Drawbridge's own.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    BadConfig = 301,
    BadAmount = 302,
    /// One address may hold only one role.
    RoleConflict = 303,
    /// This deposit was already used for another receiver or amount.
    DepositUsed = 304,
    NoSuchPayout = 305,
    /// Only a cleared payout may be signed.
    NotCleared = 306,
    /// The last signature for this payout can still be used.
    StillValid = 307,
    /// A signature has to end soon, so that nobody can collect them.
    BadExpiry = 308,
    /// The caller is neither the owner nor a guardian.
    NotInCharge = 309,
    NotHeld = 310,
    /// It still does not fit the limit.
    OverLimit = 311,
    Paused = 312,
    TooEarly = 313,
    NoChange = 314,
    Expired = 315,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    /// The bridge's own account. It keeps its money, this contract holds none.
    pub wallet: Address,
    pub token: Address,
    /// Runs the limits and decides about held payouts.
    pub owner: Address,
    /// Each of them can stop things alone. None can approve anything.
    pub guardians: Vec<Address>,
    /// Reads the deposits and holds the second key of the wallet.
    pub cosigner: Address,
    /// Length of the limit's window in seconds. Can never change.
    pub window: u64,
    /// How long a higher limit waits in public. Can never change.
    pub wait: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Payout {
    pub to: Address,
    pub amount: i128,
    pub asked_at: u64,
    pub state: State,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum State {
    /// Waits for the owner, or for room under the limit.
    Held,
    /// May be signed.
    Cleared,
    /// The co-signer signed this transaction. If the network never took it, it
    /// can be signed again after it ended.
    Signed(Signature),
    /// Somebody in charge said no. This is final.
    Cancelled,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Signature {
    /// Hash of the Stellar transaction.
    pub tx: BytesN<32>,
    /// The network refuses the transaction after this time.
    pub until: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Room {
    pub limit: i128,
    pub used: i128,
    /// What still fits now, in this window and in seven of them.
    pub room: i128,
}

/// The hash of the transaction on the other chain that brought the money.
pub type Deposit = BytesN<32>;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change {
    /// A higher limit. Lower ones apply at once.
    Limit(i128),
    /// Another key signs from now on. The wallet has to be changed as well.
    Cosigner(Address),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Proposal {
    pub change: Change,
    pub ready_at: u64,
    pub expires_at: u64,
}

/// Every step of every payout, so that anybody can follow along.
#[contractevent]
pub struct Moved {
    #[topic]
    pub deposit: Deposit,
    #[topic]
    pub to: Address,
    pub amount: i128,
    pub state: State,
}

#[contractevent]
pub struct Switched {
    pub paused: bool,
}

#[contractevent]
pub struct Proposed {
    pub change: Change,
    pub ready_at: u64,
}

#[contractevent]
pub struct LimitSet {
    pub limit: i128,
}
