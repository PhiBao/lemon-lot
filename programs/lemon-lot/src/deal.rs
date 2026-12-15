use crate::state::*;
use crate::LemonLotError;
use anchor_lang::prelude::*;

/// Target face value of one lot, in micro-USD ($0.50).
pub const FACE_USD_MICRO: u64 = 500_000;

/// Units of an asset whose value at `price` is exactly FACE_USD_MICRO.
pub fn face_units_for(asset: usize, price: i64) -> Result<u64> {
    let def = &ASSETS[asset];
    let divisor_exp = def.decimals as i32 - def.exponent - 6;
    require!(divisor_exp >= 0 && divisor_exp <= 30, LemonLotError::BadMath);
    let divisor = 10u128.pow(divisor_exp as u32);
    let units = (FACE_USD_MICRO as u128)
        .checked_mul(divisor)
        .ok_or(LemonLotError::BadMath)?
        / (price as u128);
    require!(units > 0, LemonLotError::BadMath);
    Ok(units as u64)
}

/// xorshift64* — deterministic, seeded only by the VRF bytes.
struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self(if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed })
    }
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
}

/// Deal 16 lots (four of each asset) into four seats, pick each seat's secret
/// collection target, and stamp exactly one dud per hand.
pub fn assign(
    mut seats: [&mut Seat; SEATS],
    randomness: [u8; 32],
    prices: &[Price; 4],
    faces: &mut [[Face; LOTS]; SEATS],
) {
    let mut seed = [0u8; 8];
    seed.copy_from_slice(&randomness[0..8]);
    let mut rng = Rng::new(u64::from_le_bytes(seed));

    let mut pool = [0u8; SEATS * LOTS];
    for (i, slot) in pool.iter_mut().enumerate() {
        *slot = (i / LOTS) as u8;
    }
    for i in (1..pool.len()).rev() {
        let j = (rng.next() % (i as u64 + 1)) as usize;
        pool.swap(i, j);
    }

    for (s, seat) in seats.iter_mut().enumerate() {
        let dud_index = (rng.next() % LOTS as u64) as usize;
        for l in 0..LOTS {
            let asset = pool[s * LOTS + l];
            let units = face_units_for(asset as usize, prices[asset as usize].price)
                .unwrap_or(ASSETS[asset as usize].face_units);
            let true_units = if l == dud_index {
                (units / DUD_DIVISOR).max(1)
            } else {
                units
            };
            seat.lots[l] = Lot {
                asset,
                units,
                true_units,
            };
        }
        // The secret target is always an asset the seat already holds at least
        // one of, so nobody starts with a hand they cannot possibly score with.
        seat.corner = seat.lots[(rng.next() % LOTS as u64) as usize].asset;
        for l in 0..LOTS {
            faces[s][l] = Face {
                asset: seat.lots[l].asset,
                units: seat.lots[l].units,
            };
        }
    }
}
