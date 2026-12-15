use crate::state::*;
use crate::LemonLotError;
use anchor_lang::prelude::*;

pub const PRICE_ORACLE_PROGRAM: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");

/// Pyth Lazer feed accounts on the MagicBlock ER: SOL, BONK, WIF, JUP.
/// Derived from ["price_feed", "pyth-lazer", <pyth_lazer_id>] under the oracle program.
pub const FEEDS: [Pubkey; 4] = [
    pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"),
    pubkey!("4WWpu2fva3uZjmZS95fezYFfoydmYi3PU7ApnqG9cYss"),
    pubkey!("Cy6KSY9DCcJ5HiKL3H4ir6XiSC1PczCCJj7LEe9Y8A7x"),
    pubkey!("G2kZYbT2e2qig54RH8FY6G5ihq1QsxTZsNVuAZMV7AW2"),
];

/// MagicBlock price feeds share the Pyth `PriceUpdateV2` layout but are owned by
/// the MagicBlock oracle program: price is an i64 at offset 73, publish time an
/// i64 at offset 93. The account's own exponent field reads +8 on every feed
/// and is not the scale, so the exponent always comes from `ASSETS`.
pub fn read_price(account: &AccountInfo, asset_index: usize) -> Result<Price> {
    require_keys_eq!(account.key(), FEEDS[asset_index], LemonLotError::WrongFeed);
    require_keys_eq!(
        *account.owner,
        PRICE_ORACLE_PROGRAM,
        LemonLotError::WrongFeed
    );
    let data = account.try_borrow_data()?;
    require!(data.len() >= 101, LemonLotError::BadFeed);
    let price = i64::from_le_bytes(data[73..81].try_into().unwrap());
    let publish_time = i64::from_le_bytes(data[93..101].try_into().unwrap());
    require!(price > 0, LemonLotError::BadPrice);
    let now = Clock::get()?.unix_timestamp;
    require!(
        now - publish_time <= MAX_PRICE_AGE_SECS,
        LemonLotError::StalePrice
    );
    Ok(Price {
        price,
        exp: ASSETS[asset_index].exponent,
    })
}
