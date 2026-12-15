use anchor_lang::prelude::*;

declare_id!("DJpcjhi1MPXw6ngCovTYBeKZydRh8s74XYNsxVMMLk8R");

#[program]
pub mod lemon_lot {
    use super::*;

    /// Smoke test instruction. Replaced in T04 by the real pool/table instructions.
    pub fn ping(ctx: Context<Ping>) -> Result<()> {
        msg!("lemon lot pong from {}", ctx.accounts.payer.key());
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Ping<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
}
