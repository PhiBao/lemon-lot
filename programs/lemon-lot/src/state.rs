use anchor_lang::prelude::*;

pub const SEATS: usize = 4;
pub const LOTS: usize = 4;

pub const POT_LAMPORTS: u64 = 50_000_000; // 0.05 SOL
pub const ROUND_SECS: i64 = 60;
pub const OFFER_TTL_SECS: i64 = 15;
pub const DUD_DIVISOR: u64 = 5;
pub const TABLE_COOLDOWN_SECS: i64 = 30;
pub const MAX_PRICE_AGE_SECS: i64 = 60;

pub const POOL_SEED: &[u8] = b"pool";
pub const PLAYER_SEED: &[u8] = b"player";
pub const TABLE_SEED: &[u8] = b"table";
pub const SEAT_SEED: &[u8] = b"seat";

pub const STATE_LOBBY: u8 = 0;
pub const STATE_DEALING: u8 = 1;
pub const STATE_LIVE: u8 = 2;
pub const STATE_SETTLED: u8 = 3;
pub const STATE_PAID: u8 = 4;
pub const STATE_VOID: u8 = 5;

pub const NO_WINNER: u8 = 255;

#[account]
pub struct Pool {
    pub authority: Pubkey,
    pub pot_lamports: u64,
    pub max_tables: u16,
    pub tables_created: u16,
    pub bump: u8,
}

impl Pool {
    pub const LEN: usize = 8 + 32 + 8 + 2 + 2 + 1;
}

#[account]
pub struct Player {
    pub last_table_ts: i64,
    pub bump: u8,
}

impl Player {
    pub const LEN: usize = 8 + 8 + 1;
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default)]
pub struct Offer {
    pub active: u8,
    pub to: u8,
    pub give: u8,
    pub want: u8,
    pub expiry: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default)]
pub struct Price {
    pub price: i64,
    pub exp: i32,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default)]
pub struct Face {
    pub asset: u8,
    pub units: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default)]
pub struct RevealedLot {
    pub asset: u8,
    pub true_units: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default)]
pub struct Lot {
    pub asset: u8,
    pub units: u64,
    pub true_units: u64,
}

#[account]
pub struct Table {
    pub id: u64,
    pub creator: Pubkey,
    pub state: u8,
    pub seats: [Pubkey; SEATS],
    pub is_human: [u8; SEATS],
    pub created_at: i64,
    pub state_changed_at: i64,
    pub deadline: i64,
    pub pot: u64,
    pub offers: [Offer; SEATS],
    pub prices: [Price; 4],
    pub scores: [u64; SEATS],
    pub winner: u8,
    /// Public faces of every lot: what the table can see. The true units stay
    /// private in the seat accounts until the bell.
    pub faces: [[Face; LOTS]; SEATS],
    pub revealed: [[RevealedLot; LOTS]; SEATS],
    pub bump: u8,
}

impl Table {
    pub const LEN: usize =
        8 + 8 + 32 + 1 + 32 * SEATS + SEATS + 8 + 8 + 8 + 8 + 13 * SEATS + 12 * 4 + 8 * SEATS + 1
            + 9 * SEATS * LOTS
            + 9 * SEATS * LOTS
            + 1;
}

#[account]
pub struct Seat {
    pub table_id: u64,
    pub index: u8,
    pub authority: Pubkey,
    pub corner: u8,
    pub lots: [Lot; LOTS],
    pub bump: u8,
}

impl Seat {
    pub const LEN: usize = 8 + 8 + 1 + 32 + 1 + 17 * LOTS + 1;

    /// Swap one lot with another seat. Both seats must be mutable accounts of
    /// the same live table; the caller has already checked the offer.
    pub fn swap_lots(&mut self, other: &mut Seat, mine: usize, theirs: usize) {
        core::mem::swap(&mut self.lots[mine], &mut other.lots[theirs]);
    }
}

/// An offer is live while it is active, inside the round, and not expired.
pub fn offer_is_acceptable(offer: &Offer, now: i64, deadline: i64) -> bool {
    offer.active == 1 && now < deadline && now <= offer.expiry
}

/// A seat is empty (still in the lobby) while its authority is the default key.
pub fn seat_is_empty(authority: &Pubkey) -> bool {
    *authority == Pubkey::default()
}

/// Every seat must be filled (human or practice bot) before the deal.
pub fn all_seats_filled(seats: &[Pubkey; SEATS]) -> bool {
    seats.iter().all(|s| !seat_is_empty(s))
}

pub fn index_of(seats: &[Pubkey; SEATS], authority: &Pubkey) -> Option<usize> {
    seats.iter().position(|s| s == authority)
}

pub struct AssetDef {
    pub decimals: u8,
    pub exponent: i32,
    pub face_units: u64,
}

/// SOL, BONK, WIF, JUP. face_units calibrated 2026-12-15 so one lot is ~$0.50.
pub const ASSETS: [AssetDef; 4] = [
    AssetDef { decimals: 9, exponent: -8, face_units: 6_500_000 },
    AssetDef { decimals: 5, exponent: -10, face_units: 4_000_000_000 },
    AssetDef { decimals: 6, exponent: -8, face_units: 900_000 },
    AssetDef { decimals: 6, exponent: -8, face_units: 1_200_000 },
];
