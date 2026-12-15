use crate::state::*;
use crate::LemonLotError;
use anchor_lang::prelude::*;

/// Convert a lot's units into micro-USD using the bell price.
/// micro_usd = units * price / 10^(decimals - exponent - 6)
pub fn micro_usd(units: u64, asset: usize, price: i64) -> Result<u64> {
    let def = &ASSETS[asset];
    let divisor_exp = def.decimals as i32 - def.exponent - 6;
    require!(divisor_exp >= 0 && divisor_exp <= 30, LemonLotError::BadMath);
    let divisor = 10u128.pow(divisor_exp as u32);
    let value = (units as u128)
        .checked_mul(price as u128)
        .ok_or(LemonLotError::BadMath)?
        / divisor;
    Ok(value as u64)
}

/// A seat scores the value of the lots that match its secret corner.
/// Also returns the seat's total hand value, used only as a tie-break.
pub fn score_seat(seat: &Seat, prices: &[Price; 4]) -> Result<(u64, u64)> {
    let mut score: u64 = 0;
    let mut total: u64 = 0;
    for lot in seat.lots.iter() {
        let value = micro_usd(lot.true_units, lot.asset as usize, prices[lot.asset as usize].price)?;
        total = total.saturating_add(value);
        if lot.asset == seat.corner {
            score = score.saturating_add(value);
        }
    }
    Ok((score, total))
}

/// Highest score wins; ties break on higher total hand value, then lower seat index.
pub fn pick_winner(scores: &[u64; SEATS], totals: &[u64; SEATS]) -> u8 {
    let mut best = 0usize;
    for i in 1..SEATS {
        if scores[i] > scores[best] || (scores[i] == scores[best] && totals[i] > totals[best]) {
            best = i;
        }
    }
    best as u8
}
