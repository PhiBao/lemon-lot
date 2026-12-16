use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use ephemeral_rollups_sdk::access_control::instructions::{
    CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi,
};
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, EphemeralPermission, Member,
};
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral, vrf, vrf_callback};
use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;
use ephemeral_rollups_sdk::vrf::consts::program_identity_pubkey;
use ephemeral_rollups_sdk::vrf::instructions::{
    create_request_randomness_ix_const, RequestRandomnessParams,
};
use ephemeral_rollups_sdk::vrf::types::SerializableAccountMeta;

const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);

declare_id!("DJpcjhi1MPXw6ngCovTYBeKZydRh8s74XYNsxVMMLk8R");

pub mod deal;
pub mod prices;
mod tests;
pub mod scoring;
pub mod state;
pub use state::*;

#[ephemeral]
#[program]
pub mod lemon_lot {
    use super::*;

    /// Create the pot pool. One per deployment.
    pub fn initialize_pool(
        ctx: Context<InitializePool>,
        pot_lamports: u64,
        max_tables: u16,
    ) -> Result<()> {
        let pool = &mut ctx.accounts.pool;
        pool.authority = ctx.accounts.authority.key();
        pool.pot_lamports = pot_lamports;
        pool.max_tables = max_tables;
        pool.tables_created = 0;
        pool.bump = ctx.bumps.pool;
        msg!("pool ready: pot {} max_tables {}", pot_lamports, max_tables);
        Ok(())
    }

    /// Anyone may top the pot pool up.
    pub fn fund_pool(ctx: Context<FundPool>, amount: u64) -> Result<()> {
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.funder.to_account_info(),
                    to: ctx.accounts.pool.to_account_info(),
                },
            ),
            amount,
        )?;
        msg!("pool funded with {}", amount);
        Ok(())
    }

    /// Create a table: four seats, a pot seeded from the pool, permission rent
    /// pre-funded for the ephemeral permissions created after delegation.
    pub fn create_table(
        ctx: Context<CreateTable>,
        id: u64,
        seats: [Pubkey; SEATS],
        is_human: [u8; SEATS],
    ) -> Result<()> {
        let clock = Clock::get()?;

        // One table per authority every TABLE_COOLDOWN_SECS.
        {
            let player = &mut ctx.accounts.player;
            if player.last_table_ts != 0 {
                require!(
                    clock.unix_timestamp - player.last_table_ts >= TABLE_COOLDOWN_SECS,
                    LemonLotError::Cooldown
                );
            }
            player.last_table_ts = clock.unix_timestamp;
        }

        let pool_info = ctx.accounts.pool.to_account_info();
        let table_info = ctx.accounts.table.to_account_info();
        let pot = ctx.accounts.pool.pot_lamports;
        let pool_bump = ctx.accounts.pool.bump;
        require!(
            ctx.accounts.pool.tables_created < ctx.accounts.pool.max_tables,
            LemonLotError::PoolExhausted
        );
        require!(pool_info.lamports() >= pot, LemonLotError::PoolEmpty);

        // Rent for the table's ephemeral permission (0 members) and each seat's
        // (1 member), following the rock-paper-scissors pattern: the delegated
        // PDA pays for and signs its own permission.
        let permission_rent = |members: usize| {
            ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(members) as u32)
        };
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.creator.to_account_info(),
                    to: table_info.clone(),
                },
            ),
            permission_rent(0),
        )?;
        for seat in [
            ctx.accounts.seat0.to_account_info(),
            ctx.accounts.seat1.to_account_info(),
            ctx.accounts.seat2.to_account_info(),
            ctx.accounts.seat3.to_account_info(),
        ] {
            transfer(
                CpiContext::new(
                    ctx.accounts.system_program.key(),
                    Transfer {
                        from: ctx.accounts.creator.to_account_info(),
                        to: seat,
                    },
                ),
                permission_rent(1),
            )?;
        }

        // Seed the pot from the pool. The pool is program-owned and carries
        // data, so lamports move by direct debit/credit rather than a system
        // transfer (which rejects sources that carry data).
        let _ = pool_bump;
        **pool_info.try_borrow_mut_lamports()? -= pot;
        **table_info.try_borrow_mut_lamports()? += pot;

        let table = &mut ctx.accounts.table;
        table.id = id;
        table.creator = ctx.accounts.creator.key();
        table.state = STATE_LOBBY;
        table.seats = seats;
        table.is_human = is_human;
        table.created_at = clock.unix_timestamp;
        table.state_changed_at = clock.unix_timestamp;
        table.deadline = 0;
        table.pot = pot;
        table.offers = [Offer::default(); SEATS];
        table.prices = [Price::default(); 4];
        table.scores = [0u64; SEATS];
        table.winner = NO_WINNER;
        table.faces = [[Face::default(); LOTS]; SEATS];
        table.revealed = [[RevealedLot::default(); LOTS]; SEATS];
        table.bump = ctx.bumps.table;

        let bumps = [ctx.bumps.seat0, ctx.bumps.seat1, ctx.bumps.seat2, ctx.bumps.seat3];
        let seat_accounts = [
            &mut ctx.accounts.seat0,
            &mut ctx.accounts.seat1,
            &mut ctx.accounts.seat2,
            &mut ctx.accounts.seat3,
        ];
        for (i, s) in seat_accounts.into_iter().enumerate() {
            s.table_id = id;
            s.index = i as u8;
            s.authority = seats[i];
            s.corner = 0;
            s.lots = [Lot::default(); LOTS];
            s.bump = bumps[i];
        }

        let pool = &mut ctx.accounts.pool;
        pool.tables_created += 1;
        msg!("table {} created with pot {}", id, pot);
        Ok(())
    }

    /// Delegate one account (table or a seat) to the TEE ephemeral rollup.
    /// account_type: 0 = table, 1..=4 = seat index 0..3.
    pub fn delegate_account(
        ctx: Context<DelegatePda>,
        id: u64,
        account_type: u8,
    ) -> Result<()> {
        let seed_data = account_seed_data(id, account_type)?;
        let seed_refs: Vec<&[u8]> = seed_data.iter().map(|s| s.as_slice()).collect();
        let validator = ctx.accounts.validator.as_ref().map(|v| v.key());
        ctx.accounts.delegate_pda(
            &ctx.accounts.payer,
            &seed_refs,
            DelegateConfig {
                validator,
                ..Default::default()
            },
        )?;
        Ok(())
    }

    /// Create the ephemeral permission for a delegated account, on the ER.
    /// members = Some(list) -> private to those members; None -> public.
    pub fn init_permission(
        ctx: Context<PermissionContext>,
        id: u64,
        account_type: u8,
        members: Option<Vec<Member>>,
    ) -> Result<()> {
        if ctx.accounts.permission.lamports() > 0 {
            msg!("permission already exists, skipping");
            return Ok(());
        }

        let seed_data = account_seed_data(id, account_type)?;
        let seed_refs: Vec<&[u8]> = seed_data.iter().map(|s| s.as_slice()).collect();
        let (_, bump) = Pubkey::find_program_address(&seed_refs, &crate::ID);
        let mut seeds = seed_data.clone();
        seeds.push(vec![bump]);
        let signer_refs: Vec<&[u8]> = seeds.iter().map(|s| s.as_slice()).collect();

        let (is_private, member_list) = match members {
            Some(m) => (true, m),
            None => (false, vec![]),
        };

        CreateEphemeralPermissionCpi {
            payer: ctx.accounts.permissioned_account.to_account_info(),
            permissioned_account: ctx.accounts.permissioned_account.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private,
                members: member_list,
            },
        }
        .invoke_signed(&[signer_refs.as_slice()])?;
        Ok(())
    }

    /// Request the VRF deal. Callable by the creator while the table is in the
    /// lobby, or again after 30 s if the first request never landed.
    pub fn deal(ctx: Context<DealCtx>, id: u64, client_seed: [u8; 32]) -> Result<()> {
        let clock = Clock::get()?;
        let table = &mut ctx.accounts.table;
        require!(
            table.state == STATE_LOBBY
                || (table.state == STATE_DEALING
                    && clock.unix_timestamp > table.state_changed_at + 30),
            LemonLotError::NotDealable
        );
        require!(
            all_seats_filled(&table.seats),
            LemonLotError::SeatsUnfilled
        );
        table.state = STATE_DEALING;
        table.state_changed_at = clock.unix_timestamp;

        let ix = create_request_randomness_ix_const(
            RequestRandomnessParams {
                payer: ctx.accounts.payer.key(),
                oracle_queue: ctx.accounts.oracle_queue.key(),
                callback_program_id: ID,
                callback_discriminator: instruction::DealCallback::DISCRIMINATOR.to_vec(),
                caller_seed: client_seed,
            accounts_metas: Some(vec![
                SerializableAccountMeta { pubkey: ctx.accounts.table.key(), is_signer: false, is_writable: true },
                SerializableAccountMeta { pubkey: ctx.accounts.seat0.key(), is_signer: false, is_writable: true },
                SerializableAccountMeta { pubkey: ctx.accounts.seat1.key(), is_signer: false, is_writable: true },
                SerializableAccountMeta { pubkey: ctx.accounts.seat2.key(), is_signer: false, is_writable: true },
                SerializableAccountMeta { pubkey: ctx.accounts.seat3.key(), is_signer: false, is_writable: true },
                SerializableAccountMeta { pubkey: ctx.accounts.price0.key(), is_signer: false, is_writable: false },
                SerializableAccountMeta { pubkey: ctx.accounts.price1.key(), is_signer: false, is_writable: false },
                SerializableAccountMeta { pubkey: ctx.accounts.price2.key(), is_signer: false, is_writable: false },
                SerializableAccountMeta { pubkey: ctx.accounts.price3.key(), is_signer: false, is_writable: false },
            ]),
                callback_args: Some(id.to_le_bytes().to_vec()),
                ..Default::default()
            },
            PROGRAM_IDENTITY,
        );
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        msg!("vrf deal requested for table {}", id);
        Ok(())
    }

    /// VRF callback: deal the lots, start the round clock.
    pub fn deal_callback(
        ctx: Context<DealCallbackCtx>,
        randomness: [u8; 32],
        table_id: u64,
    ) -> Result<()> {
        let clock = Clock::get()?;
        let table = &mut ctx.accounts.table;
        require!(table.state == STATE_DEALING, LemonLotError::NotDealing);
        require!(table.id == table_id, LemonLotError::WrongTable);
        for seat in [
            &ctx.accounts.seat0,
            &ctx.accounts.seat1,
            &ctx.accounts.seat2,
            &ctx.accounts.seat3,
        ] {
            require!(seat.table_id == table_id, LemonLotError::WrongTable);
        }

        let mut prices = [Price::default(); 4];
        for i in 0..4 {
            let account = match i {
                0 => ctx.accounts.price0.to_account_info(),
                1 => ctx.accounts.price1.to_account_info(),
                2 => ctx.accounts.price2.to_account_info(),
                _ => ctx.accounts.price3.to_account_info(),
            };
            prices[i] = prices::read_price(&account, i)?;
        }

        let mut_seats: [&mut Seat; SEATS] = [
            &mut ctx.accounts.seat0,
            &mut ctx.accounts.seat1,
            &mut ctx.accounts.seat2,
            &mut ctx.accounts.seat3,
        ];
        deal::assign(mut_seats, randomness, &prices, &mut table.faces);

        table.prices = prices;
        table.deadline = clock.unix_timestamp + ROUND_SECS;
        table.state = STATE_LIVE;
        table.state_changed_at = clock.unix_timestamp;
        msg!("table {} dealt, deadline {}", table_id, table.deadline);
        Ok(())
    }

    /// Ring the bell: read the four Pyth feeds on the ER, score every hand,
    /// reveal all seats, and record the winner. Anyone may call it after the
    /// deadline; it is the only place prices are written.
    pub fn ring_bell(ctx: Context<RingBell>) -> Result<()> {
        let clock = Clock::get()?;
        let id = ctx.accounts.table.id;
        {
            let table = &ctx.accounts.table;
            require!(table.state == STATE_LIVE, LemonLotError::NotLive);
            require!(
                clock.unix_timestamp >= table.deadline,
                LemonLotError::TooEarly
            );
        }

        let mut prices = [Price::default(); 4];
        for i in 0..4 {
            let account = match i {
                0 => ctx.accounts.price0.to_account_info(),
                1 => ctx.accounts.price1.to_account_info(),
                2 => ctx.accounts.price2.to_account_info(),
                _ => ctx.accounts.price3.to_account_info(),
            };
            prices[i] = prices::read_price(&account, i)?;
        }

        let mut scores = [0u64; SEATS];
        let mut totals = [0u64; SEATS];
        let mut revealed = [[RevealedLot::default(); LOTS]; SEATS];
        {
            let seats: [&Account<Seat>; SEATS] = [
                &ctx.accounts.seat0,
                &ctx.accounts.seat1,
                &ctx.accounts.seat2,
                &ctx.accounts.seat3,
            ];
            for i in 0..SEATS {
                let (score, total) = scoring::score_seat(seats[i], &prices)?;
                scores[i] = score;
                totals[i] = total;
                for l in 0..LOTS {
                    revealed[i][l] = RevealedLot {
                        asset: seats[i].lots[l].asset,
                        true_units: seats[i].lots[l].true_units,
                    };
                }
            }
        }
        let winner = scoring::pick_winner(&scores, &totals);

        // Reveal: every seat permission becomes public.
        let public_args = EphemeralMembersArgs {
            is_private: false,
            members: vec![],
        };
        let id_bytes = id.to_le_bytes();
        for i in 0..SEATS {
            let (seat, permission, bump) = match i {
                0 => (
                    ctx.accounts.seat0.to_account_info(),
                    ctx.accounts.permission0.to_account_info(),
                    ctx.bumps.seat0,
                ),
                1 => (
                    ctx.accounts.seat1.to_account_info(),
                    ctx.accounts.permission1.to_account_info(),
                    ctx.bumps.seat1,
                ),
                2 => (
                    ctx.accounts.seat2.to_account_info(),
                    ctx.accounts.permission2.to_account_info(),
                    ctx.bumps.seat2,
                ),
                _ => (
                    ctx.accounts.seat3.to_account_info(),
                    ctx.accounts.permission3.to_account_info(),
                    ctx.bumps.seat3,
                ),
            };
            let idx = [i as u8];
            UpdateEphemeralPermissionCpi {
                payer: seat.clone(),
                permissioned_account: seat.clone(),
                permission,
                vault: ctx.accounts.ephemeral_vault.to_account_info(),
                magic_program: ctx.accounts.magic_program.to_account_info(),
                permission_program: ctx.accounts.permission_program.to_account_info(),
                authority: seat,
                authority_is_signer: false,
                args: EphemeralMembersArgs {
                    is_private: public_args.is_private,
                    members: public_args.members.clone(),
                },
            }
            .invoke_signed(&[&[SEAT_SEED, &id_bytes, &idx, &[bump]]])?;
        }

        let table = &mut ctx.accounts.table;
        table.prices = prices;
        table.scores = scores;
        table.winner = winner;
        table.revealed = revealed;
        table.state = STATE_SETTLED;
        table.state_changed_at = clock.unix_timestamp;
        msg!(
            "bell rung: winner seat {} score {}",
            winner,
            scores[winner as usize]
        );
        Ok(())
    }

    /// Seat `from` offers its lot `give` for seat `to`'s lot `want`.
    pub fn make_offer(
        ctx: Context<MakeOffer>,
        _id: u64,
        from: u8,
        to: u8,
        give: u8,
        want: u8,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(ctx.accounts.payer.key() == ctx.accounts.from_seat.authority, LemonLotError::NotSeatAuthority);
        {
            let table = &ctx.accounts.table;
            require!(table.state == STATE_LIVE, LemonLotError::NotLive);
            require!(now < table.deadline, LemonLotError::TooEarly);
        }
        require!(from < SEATS as u8, LemonLotError::BadSeat);
        require!(to < SEATS as u8, LemonLotError::BadSeat);
        require!(from != to, LemonLotError::BadSeat);
        require!(give < LOTS as u8, LemonLotError::BadLot);
        require!(want < LOTS as u8, LemonLotError::BadLot);

        let table = &mut ctx.accounts.table;
        table.offers[from as usize] = Offer {
            active: 1,
            to,
            give,
            want,
            expiry: now + OFFER_TTL_SECS,
        };
        msg!("seat {} offered lot {} for seat {} lot {}", from, give, to, want);
        Ok(())
    }

    /// Seat `from` withdraws its open offer.
    pub fn cancel_offer(ctx: Context<MakeOffer>, _id: u64, from: u8) -> Result<()> {
        require!(ctx.accounts.payer.key() == ctx.accounts.from_seat.authority, LemonLotError::NotSeatAuthority);
        let table = &mut ctx.accounts.table;
        require!(table.state == STATE_LIVE, LemonLotError::NotLive);
        table.offers[from as usize] = Offer::default();
        Ok(())
    }

    /// Seat `to` accepts seat `from`'s offer: the lots swap immediately.
    pub fn accept_offer(ctx: Context<AcceptOffer>, _id: u64, from: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let table = &mut ctx.accounts.table;
        require!(table.state == STATE_LIVE, LemonLotError::NotLive);
        require!(from < SEATS as u8, LemonLotError::BadSeat);
        let offer = table.offers[from as usize];
        let to = offer.to as usize;
        require!(to < SEATS, LemonLotError::BadSeat);
        require!(to as u8 != from, LemonLotError::BadSeat);
        require!(
            ctx.accounts.payer.key() == table.seats[to],
            LemonLotError::NotSeatAuthority
        );
        require!(
            offer_is_acceptable(&offer, now, table.deadline),
            LemonLotError::OfferExpired
        );
        let give = offer.give as usize;
        let want = offer.want as usize;

        // The offerer's lot is `give`, the acceptor's lot is `want`.
        let from_usize = from as usize;
        let (lo, hi) = if from_usize < to {
            (from_usize, to)
        } else {
            (to, from_usize)
        };
        let lo_lot = if from_usize == lo { give } else { want };
        let hi_lot = if from_usize == hi { give } else { want };

        match (lo, hi) {
            (0, 1) => ctx.accounts.seat0.swap_lots(&mut ctx.accounts.seat1, lo_lot, hi_lot),
            (0, 2) => ctx.accounts.seat0.swap_lots(&mut ctx.accounts.seat2, lo_lot, hi_lot),
            (0, 3) => ctx.accounts.seat0.swap_lots(&mut ctx.accounts.seat3, lo_lot, hi_lot),
            (1, 2) => ctx.accounts.seat1.swap_lots(&mut ctx.accounts.seat2, lo_lot, hi_lot),
            (1, 3) => ctx.accounts.seat1.swap_lots(&mut ctx.accounts.seat3, lo_lot, hi_lot),
            (2, 3) => ctx.accounts.seat2.swap_lots(&mut ctx.accounts.seat3, lo_lot, hi_lot),
            _ => return err!(LemonLotError::BadSeat),
        }

        // The public faces must follow the swap, or the table lies about what
        // is on offer. The true units stay private in the seat accounts.
        let seat_from = match from as usize {
            0 => &ctx.accounts.seat0,
            1 => &ctx.accounts.seat1,
            2 => &ctx.accounts.seat2,
            _ => &ctx.accounts.seat3,
        };
        let seat_to = match to {
            0 => &ctx.accounts.seat0,
            1 => &ctx.accounts.seat1,
            2 => &ctx.accounts.seat2,
            _ => &ctx.accounts.seat3,
        };
        table.faces[from as usize][give] = Face {
            asset: seat_from.lots[give].asset,
            units: seat_from.lots[give].units,
        };
        table.faces[to][want] = Face {
            asset: seat_to.lots[want].asset,
            units: seat_to.lots[want].units,
        };

        table.offers[from as usize] = Offer::default();
        msg!("offer accepted: seats {} and {} swapped lots", from, to);
        Ok(())
    }

    /// Commit and undelegate the whole table at once, bringing the reveal back
    /// to the base layer. Only allowed once the bell has rung.
    pub fn undelegate_table(ctx: Context<UndelegateTable>, _id: u64) -> Result<()> {
        require!(
            ctx.accounts.table.state == STATE_SETTLED,
            LemonLotError::NotSettled
        );
        let table_id = ctx.accounts.table.id;
        for seat in [
            &ctx.accounts.seat0,
            &ctx.accounts.seat1,
            &ctx.accounts.seat2,
            &ctx.accounts.seat3,
        ] {
            require!(seat.table_id == table_id, LemonLotError::WrongTable);
        }
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[
            ctx.accounts.table.to_account_info(),
            ctx.accounts.seat0.to_account_info(),
            ctx.accounts.seat1.to_account_info(),
            ctx.accounts.seat2.to_account_info(),
            ctx.accounts.seat3.to_account_info(),
        ])
        .build_and_invoke()?;
        msg!("table committed and undelegated");
        Ok(())
    }

    /// Pay the pot: a human winner takes it, a bot win returns it to the pool.
    /// Permissionless and idempotent.
    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let table = &mut ctx.accounts.table;
        require!(table.state == STATE_SETTLED, LemonLotError::NotSettled);
        require!(table.winner != NO_WINNER, LemonLotError::NoWinner);
        require!(table.pot > 0, LemonLotError::AlreadyPaid);

        let pot = table.pot;
        let winner_seat = table.winner as usize;
        let is_human = table.is_human[winner_seat] == 1;
        table.pot = 0;
        table.state = STATE_PAID;

        let winner_account = ctx.accounts.winner_account.to_account_info();
        require!(
            winner_account.key() == table.seats[winner_seat],
            LemonLotError::WrongWinnerAccount
        );

        let table_info = ctx.accounts.table.to_account_info();
        let to = if is_human {
            winner_account
        } else {
            ctx.accounts.pool.to_account_info()
        };

        **table_info.try_borrow_mut_lamports()? -= pot;
        **to.try_borrow_mut_lamports()? += pot;
        if is_human {
            msg!("paid pot {} to seat {}", pot, winner_seat);
        } else {
            msg!("practice seat won; pot {} returned to the pool", pot);
        }
        Ok(())
    }

    /// Raise (or lower) the table cap. Only the pool authority may call it, and
    /// never below the number of tables already created.
    pub fn set_max_tables(ctx: Context<SetMaxTables>, max_tables: u16) -> Result<()> {
        let pool = &mut ctx.accounts.pool;
        require!(
            ctx.accounts.authority.key() == pool.authority,
            LemonLotError::NotPoolAuthority
        );
        require!(
            max_tables >= pool.tables_created,
            LemonLotError::CapTooLow
        );
        pool.max_tables = max_tables;
        msg!("pool max_tables set to {}", max_tables);
        Ok(())
    }

    /// A second human takes an empty lobby seat. Seat 0 belongs to the creator;
    /// seats 1..=3 start empty (default key) so a friend can claim one by link.
    pub fn claim_seat(ctx: Context<ClaimSeat>, id: u64, index: u8) -> Result<()> {
        let clock = Clock::get()?;
        let payer = ctx.accounts.payer.key();
        let table = &mut ctx.accounts.table;
        require!(table.state == STATE_LOBBY, LemonLotError::NotLobby);
        require!(table.id == id, LemonLotError::WrongTable);
        require!(index >= 1 && (index as usize) < SEATS, LemonLotError::BadSeat);
        require!(payer != table.creator, LemonLotError::AlreadySeated);
        require!(
            index_of(&table.seats, &payer).is_none(),
            LemonLotError::AlreadySeated
        );
        let idx = index as usize;
        require!(
            seat_is_empty(&table.seats[idx]),
            LemonLotError::SeatTaken
        );

        let seat = &mut ctx.accounts.seat;
        require!(seat.table_id == id, LemonLotError::WrongTable);
        require!(seat.index == index, LemonLotError::BadSeat);
        require!(seat_is_empty(&seat.authority), LemonLotError::SeatTaken);

        seat.authority = payer;
        table.seats[idx] = payer;
        table.is_human[idx] = 1;
        table.state_changed_at = clock.unix_timestamp;
        msg!("seat {} claimed by {} at table {}", index, payer, id);
        Ok(())
    }

    /// The creator fills a still-empty lobby seat with a practice bot.
    pub fn fill_seat(
        ctx: Context<FillSeat>,
        id: u64,
        index: u8,
        bot: Pubkey,
    ) -> Result<()> {
        let table = &mut ctx.accounts.table;
        require!(table.state == STATE_LOBBY, LemonLotError::NotLobby);
        require!(table.id == id, LemonLotError::WrongTable);
        require!(
            ctx.accounts.payer.key() == table.creator,
            LemonLotError::NotCreator
        );
        require!(index < SEATS as u8, LemonLotError::BadSeat);
        require!(bot != Pubkey::default(), LemonLotError::BadSeat);
        require!(
            index_of(&table.seats, &bot).is_none(),
            LemonLotError::AlreadySeated
        );
        let idx = index as usize;
        require!(seat_is_empty(&table.seats[idx]), LemonLotError::SeatTaken);

        let seat = &mut ctx.accounts.seat;
        require!(seat.table_id == id, LemonLotError::WrongTable);
        require!(seat.index == index, LemonLotError::BadSeat);
        require!(seat_is_empty(&seat.authority), LemonLotError::SeatTaken);

        seat.authority = bot;
        table.seats[idx] = bot;
        table.is_human[idx] = 0;
        msg!("seat {} filled with practice bot at table {}", index, id);
        Ok(())
    }

    /// Close a lobby that was never dealt and hand the pot back to the pool.
    pub fn void_table(ctx: Context<Settle>) -> Result<()> {
        let clock = Clock::get()?;
        let table = &mut ctx.accounts.table;
        require!(table.state == STATE_LOBBY, LemonLotError::NotLobby);
        require!(
            clock.unix_timestamp > table.created_at + 3600,
            LemonLotError::TooEarlyToVoid
        );
        let pot = table.pot;
        table.pot = 0;
        table.state = STATE_VOID;
        let table_info = ctx.accounts.table.to_account_info();
        let pool_info = ctx.accounts.pool.to_account_info();
        **table_info.try_borrow_mut_lamports()? -= pot;
        **pool_info.try_borrow_mut_lamports()? += pot;
        msg!("voided table, {} returned to the pool", pot);
        Ok(())
    }
}

#[commit]
#[derive(Accounts)]
pub struct UndelegateTable<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub table: Account<'info, Table>,
    #[account(mut)]
    pub seat0: Account<'info, Seat>,
    #[account(mut)]
    pub seat1: Account<'info, Seat>,
    #[account(mut)]
    pub seat2: Account<'info, Seat>,
    #[account(mut)]
    pub seat3: Account<'info, Seat>,
}

#[derive(Accounts)]
pub struct SetMaxTables<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(mut, seeds = [POOL_SEED], bump)]
    pub pool: Account<'info, Pool>,
}

#[derive(Accounts)]
#[instruction(id: u64, index: u8)]
pub struct ClaimSeat<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [TABLE_SEED, id.to_le_bytes().as_ref()], bump)]
    pub table: Account<'info, Table>,
    #[account(mut, seeds = [SEAT_SEED, id.to_le_bytes().as_ref(), &[index]], bump)]
    pub seat: Account<'info, Seat>,
    #[account(
        init_if_needed,
        payer = payer,
        space = Player::LEN,
        seeds = [PLAYER_SEED, payer.key().as_ref()],
        bump
    )]
    pub player: Account<'info, Player>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(id: u64, index: u8, bot: Pubkey)]
pub struct FillSeat<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [TABLE_SEED, id.to_le_bytes().as_ref()], bump)]
    pub table: Account<'info, Table>,
    #[account(mut, seeds = [SEAT_SEED, id.to_le_bytes().as_ref(), &[index]], bump)]
    pub seat: Account<'info, Seat>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub table: Account<'info, Table>,
    /// CHECK: the seat authority the pot is paid to, checked against the table
    #[account(mut)]
    pub winner_account: UncheckedAccount<'info>,
    #[account(mut, seeds = [POOL_SEED], bump)]
    pub pool: Account<'info, Pool>,
}

fn account_seed_data(id: u64, account_type: u8) -> Result<Vec<Vec<u8>>> {
    let id_bytes = id.to_le_bytes().to_vec();
    match account_type {
        0 => Ok(vec![TABLE_SEED.to_vec(), id_bytes]),
        1..=4 => Ok(vec![
            SEAT_SEED.to_vec(),
            id_bytes,
            vec![account_type - 1],
        ]),
        _ => err!(LemonLotError::BadAccountType),
    }
}

#[delegate]
#[derive(Accounts)]
pub struct DelegatePda<'info> {
    /// CHECK: the PDA to delegate, validated by the delegation program
    #[account(mut, del)]
    pub pda: UncheckedAccount<'info>,
    pub payer: Signer<'info>,
    /// CHECK: the ER validator to delegate to
    pub validator: Option<UncheckedAccount<'info>>,
}

#[derive(Accounts)]
pub struct PermissionContext<'info> {
    /// CHECK: the delegated PDA whose access is gated; pays its own permission rent
    #[account(mut)]
    pub permissioned_account: UncheckedAccount<'info>,
    /// CHECK: verified by the permission program
    #[account(mut)]
    pub permission: UncheckedAccount<'info>,
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by the magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(pot_lamports: u64, max_tables: u16)]
pub struct InitializePool<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = Pool::LEN,
        seeds = [POOL_SEED],
        bump
    )]
    pub pool: Account<'info, Pool>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct FundPool<'info> {
    #[account(mut)]
    pub funder: Signer<'info>,
    #[account(mut, seeds = [POOL_SEED], bump)]
    pub pool: Account<'info, Pool>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(id: u64, seats: [Pubkey; SEATS], is_human: [u8; SEATS])]
pub struct CreateTable<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(mut, seeds = [POOL_SEED], bump)]
    pub pool: Account<'info, Pool>,
    #[account(
        init_if_needed,
        payer = creator,
        space = Player::LEN,
        seeds = [PLAYER_SEED, creator.key().as_ref()],
        bump
    )]
    pub player: Account<'info, Player>,
    #[account(
        init,
        payer = creator,
        space = Table::LEN,
        seeds = [TABLE_SEED, id.to_le_bytes().as_ref()],
        bump
    )]
    pub table: Account<'info, Table>,
    #[account(init, payer = creator, space = Seat::LEN, seeds = [SEAT_SEED, id.to_le_bytes().as_ref(), &[0u8]], bump)]
    pub seat0: Account<'info, Seat>,
    #[account(init, payer = creator, space = Seat::LEN, seeds = [SEAT_SEED, id.to_le_bytes().as_ref(), &[1u8]], bump)]
    pub seat1: Account<'info, Seat>,
    #[account(init, payer = creator, space = Seat::LEN, seeds = [SEAT_SEED, id.to_le_bytes().as_ref(), &[2u8]], bump)]
    pub seat2: Account<'info, Seat>,
    #[account(init, payer = creator, space = Seat::LEN, seeds = [SEAT_SEED, id.to_le_bytes().as_ref(), &[3u8]], bump)]
    pub seat3: Account<'info, Seat>,
    pub system_program: Program<'info, System>,
}

#[error_code]
pub enum LemonLotError {
    #[msg("table creation is on cooldown for this authority")]
    Cooldown,
    #[msg("the pot pool is exhausted")]
    PoolExhausted,
    #[msg("the pot pool has no funds")]
    PoolEmpty,
    #[msg("bad account type")]
    BadAccountType,
    #[msg("table is not in a dealable state")]
    NotDealable,
    #[msg("table is not dealing")]
    NotDealing,
    #[msg("wrong table")]
    WrongTable,
    #[msg("table is not live")]
    NotLive,
    #[msg("the bell cannot ring before the deadline")]
    TooEarly,
    #[msg("wrong price feed account")]
    WrongFeed,
    #[msg("price feed account is malformed")]
    BadFeed,
    #[msg("price must be positive")]
    BadPrice,
    #[msg("price feed is stale")]
    StalePrice,
    #[msg("math overflow or bad scale")]
    BadMath,
    #[msg("signer is not the seat authority")]
    NotSeatAuthority,
    #[msg("bad seat index")]
    BadSeat,
    #[msg("bad lot index")]
    BadLot,
    #[msg("offer is no longer acceptable")]
    OfferExpired,
    #[msg("table is not settled")]
    NotSettled,
    #[msg("no winner recorded")]
    NoWinner,
    #[msg("the pot was already paid")]
    AlreadyPaid,
    #[msg("wrong winner account")]
    WrongWinnerAccount,
    #[msg("table is not in the lobby")]
    NotLobby,
    #[msg("a lobby can only be voided an hour after creation")]
    TooEarlyToVoid,
    #[msg("signer is not the pool authority")]
    NotPoolAuthority,
    #[msg("cap is below the number of tables already created")]
    CapTooLow,
    #[msg("this seat is already taken")]
    SeatTaken,
    #[msg("this signer already has a seat at this table")]
    AlreadySeated,
    #[msg("only the creator may fill a seat")]
    NotCreator,
    #[msg("not every seat is filled yet")]
    SeatsUnfilled,
}

#[vrf]
#[derive(Accounts)]
#[instruction(id: u64, client_seed: [u8; 32])]
pub struct DealCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [TABLE_SEED, id.to_le_bytes().as_ref()], bump)]
    pub table: Account<'info, Table>,
    #[account(mut, seeds = [SEAT_SEED, id.to_le_bytes().as_ref(), &[0u8]], bump)]
    pub seat0: Account<'info, Seat>,
    #[account(mut, seeds = [SEAT_SEED, id.to_le_bytes().as_ref(), &[1u8]], bump)]
    pub seat1: Account<'info, Seat>,
    #[account(mut, seeds = [SEAT_SEED, id.to_le_bytes().as_ref(), &[2u8]], bump)]
    pub seat2: Account<'info, Seat>,
    #[account(mut, seeds = [SEAT_SEED, id.to_le_bytes().as_ref(), &[3u8]], bump)]
    pub seat3: Account<'info, Seat>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price0: UncheckedAccount<'info>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price1: UncheckedAccount<'info>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price2: UncheckedAccount<'info>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price3: UncheckedAccount<'info>,
    /// CHECK: validated by the VRF program when the request is processed
    #[account(mut)]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct DealCallbackCtx<'info> {
    #[account(mut)]
    pub table: Account<'info, Table>,
    #[account(mut)]
    pub seat0: Account<'info, Seat>,
    #[account(mut)]
    pub seat1: Account<'info, Seat>,
    #[account(mut)]
    pub seat2: Account<'info, Seat>,
    #[account(mut)]
    pub seat3: Account<'info, Seat>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price0: UncheckedAccount<'info>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price1: UncheckedAccount<'info>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price2: UncheckedAccount<'info>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price3: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct RingBell<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub table: Account<'info, Table>,
    #[account(mut, seeds = [SEAT_SEED, table.id.to_le_bytes().as_ref(), &[0u8]], bump)]
    pub seat0: Account<'info, Seat>,
    #[account(mut, seeds = [SEAT_SEED, table.id.to_le_bytes().as_ref(), &[1u8]], bump)]
    pub seat1: Account<'info, Seat>,
    #[account(mut, seeds = [SEAT_SEED, table.id.to_le_bytes().as_ref(), &[2u8]], bump)]
    pub seat2: Account<'info, Seat>,
    #[account(mut, seeds = [SEAT_SEED, table.id.to_le_bytes().as_ref(), &[3u8]], bump)]
    pub seat3: Account<'info, Seat>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price0: UncheckedAccount<'info>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price1: UncheckedAccount<'info>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price2: UncheckedAccount<'info>,
    /// CHECK: pinned and owner-checked in prices::read_price
    pub price3: UncheckedAccount<'info>,
    /// CHECK: verified by the permission program
    #[account(mut)]
    pub permission0: UncheckedAccount<'info>,
    /// CHECK: verified by the permission program
    #[account(mut)]
    pub permission1: UncheckedAccount<'info>,
    /// CHECK: verified by the permission program
    #[account(mut)]
    pub permission2: UncheckedAccount<'info>,
    /// CHECK: verified by the permission program
    #[account(mut)]
    pub permission3: UncheckedAccount<'info>,
    /// CHECK: permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by the magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(_id: u64, from: u8)]
pub struct MakeOffer<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [TABLE_SEED, _id.to_le_bytes().as_ref()], bump)]
    pub table: Account<'info, Table>,
    #[account(mut, seeds = [SEAT_SEED, _id.to_le_bytes().as_ref(), &[from]], bump)]
    pub from_seat: Account<'info, Seat>,
}

#[derive(Accounts)]
#[instruction(_id: u64, from: u8)]
pub struct AcceptOffer<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [TABLE_SEED, _id.to_le_bytes().as_ref()], bump)]
    pub table: Account<'info, Table>,
    #[account(mut, seeds = [SEAT_SEED, _id.to_le_bytes().as_ref(), &[0u8]], bump)]
    pub seat0: Account<'info, Seat>,
    #[account(mut, seeds = [SEAT_SEED, _id.to_le_bytes().as_ref(), &[1u8]], bump)]
    pub seat1: Account<'info, Seat>,
    #[account(mut, seeds = [SEAT_SEED, _id.to_le_bytes().as_ref(), &[2u8]], bump)]
    pub seat2: Account<'info, Seat>,
    #[account(mut, seeds = [SEAT_SEED, _id.to_le_bytes().as_ref(), &[3u8]], bump)]
    pub seat3: Account<'info, Seat>,
}
