use crate::state::*;
use anchor_lang::prelude::*;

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
pub fn assign(mut seats: [&mut Seat; SEATS], randomness: [u8; 32]) {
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
        seat.corner = (rng.next() % 4) as u8;
        let dud_index = (rng.next() % LOTS as u64) as usize;
        for l in 0..LOTS {
            let asset = pool[s * LOTS + l];
            let units = ASSETS[asset as usize].face_units;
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
    }
}
