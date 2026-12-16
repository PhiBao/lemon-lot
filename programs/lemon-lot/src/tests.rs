#[cfg(test)]
mod tests {
    use crate::deal::assign;
    use crate::scoring::{micro_usd, pick_winner, score_seat};
    use crate::state::*;
    use anchor_lang::prelude::Pubkey;

    fn empty_seat(index: u8) -> Seat {
        Seat {
            table_id: 1,
            index,
            authority: Pubkey::default(),
            corner: 0,
            lots: [Lot::default(); LOTS],
            bump: 0,
        }
    }

    #[test]
    fn micro_usd_matches_calibration() {
        // SOL $75.00, 0.0065 SOL lot
        assert_eq!(micro_usd(6_500_000, 0, 7_500_000_000).unwrap(), 487_500);
        // BONK $0.0000125, 40,000 BONK lot
        assert_eq!(micro_usd(4_000_000_000, 1, 125_000).unwrap(), 500_000);
        // WIF $0.55, 0.9 WIF lot
        assert_eq!(micro_usd(900_000, 2, 55_000_000).unwrap(), 495_000);
        // JUP $0.42, 1.2 JUP lot
        assert_eq!(micro_usd(1_200_000, 3, 42_000_000).unwrap(), 504_000);
    }

    #[test]
    fn dud_is_a_fifth() {
        let full = micro_usd(4_000_000_000, 1, 125_000).unwrap();
        let dud = micro_usd(4_000_000_000 / DUD_DIVISOR, 1, 125_000).unwrap();
        assert_eq!(dud, full / DUD_DIVISOR);
    }

    #[test]
    fn score_counts_only_the_corner() {
        let mut seat = empty_seat(0);
        seat.corner = 1; // BONK
        seat.lots = [
            Lot { asset: 1, units: 4_000_000_000, true_units: 4_000_000_000 },
            Lot { asset: 1, units: 4_000_000_000, true_units: 800_000_000 },
            Lot { asset: 0, units: 6_500_000, true_units: 6_500_000 },
            Lot { asset: 2, units: 900_000, true_units: 900_000 },
        ];
        let prices = [
            Price { price: 7_500_000_000, exp: -8 },
            Price { price: 125_000, exp: -10 },
            Price { price: 55_000_000, exp: -8 },
            Price { price: 42_000_000, exp: -8 },
        ];
        let (score, total) = score_seat(&seat, &prices).unwrap();
        assert_eq!(score, 500_000 + 100_000);
        assert_eq!(total, 500_000 + 100_000 + 487_500 + 495_000);
    }

    #[test]
    fn winner_breaks_ties_on_total_then_index() {
        assert_eq!(pick_winner(&[1, 5, 5, 2], &[0, 9, 8, 0]), 1);
        assert_eq!(pick_winner(&[5, 5, 5, 5], &[0, 0, 0, 0]), 0);
    }

    /// Real prices read from the ER on 2026-12-15 (SOL 55.81, BONK 0.0000017922,
    /// WIF 0.10419, JUP 0.18571).
    fn live_prices() -> [Price; 4] {
        [
            Price { price: 5_581_435_884, exp: -8 },
            Price { price: 17_922, exp: -10 },
            Price { price: 10_419_422, exp: -8 },
            Price { price: 18_570_866, exp: -8 },
        ]
    }

    #[test]
    fn face_units_are_half_a_dollar_at_deal_prices() {
        for (asset, price) in live_prices().iter().enumerate() {
            let units = crate::deal::face_units_for(asset, price.price).unwrap();
            let value = micro_usd(units, asset, price.price).unwrap();
            assert!((450_000..=550_000).contains(&value), "asset {asset} value {value}");
        }
    }

    #[test]
    fn assign_is_balanced_and_has_one_dud_per_seat() {
        let mut seats = [empty_seat(0), empty_seat(1), empty_seat(2), empty_seat(3)];
        let [s0, s1, s2, s3] = &mut seats;
        let mut faces = [[Face::default(); LOTS]; SEATS];
        assign([s0, s1, s2, s3], [7u8; 32], &live_prices(), &mut faces);

        let mut counts = [0usize; 4];
        for seat in seats.iter() {
            assert!(seat.corner < 4);
            assert!(
                seat.lots.iter().any(|l| l.asset == seat.corner),
                "a seat always holds at least one lot of its corner"
            );
            let mut duds = 0;
            for lot in seat.lots.iter() {
                counts[lot.asset as usize] += 1;
                if lot.true_units != lot.units {
                    duds += 1;
                    assert_eq!(lot.true_units, lot.units / DUD_DIVISOR);
                }
            }
            assert_eq!(duds, 1, "exactly one dud per seat");
        }
        assert_eq!(counts, [4, 4, 4, 4], "four lots of each asset");
    }

    #[test]
    fn swap_moves_exactly_the_named_lots() {
        let mut a = empty_seat(0);
        let mut b = empty_seat(1);
        a.lots[1] = Lot { asset: 0, units: 11, true_units: 11 };
        b.lots[2] = Lot { asset: 3, units: 22, true_units: 22 };
        a.swap_lots(&mut b, 1, 2);
        assert_eq!(a.lots[1].units, 22);
        assert_eq!(b.lots[2].units, 11);
        assert_eq!(a.lots[0].units, 0);
    }

    #[test]
    fn offer_window_is_enforced() {
        let offer = Offer { active: 1, to: 1, give: 0, want: 1, expiry: 100 };
        assert!(offer_is_acceptable(&offer, 90, 200));
        assert!(!offer_is_acceptable(&offer, 101, 200), "expired");
        assert!(!offer_is_acceptable(&offer, 90, 90), "round over");
        let cancelled = Offer { active: 0, ..offer };
        assert!(!offer_is_acceptable(&cancelled, 90, 200), "cancelled");
    }

    #[test]
    fn lobby_seat_helpers() {
        let empty = Pubkey::default();
        let a = Pubkey::new_unique();
        let b = Pubkey::new_unique();
        assert!(seat_is_empty(&empty));
        assert!(!seat_is_empty(&a));
        assert!(!all_seats_filled(&[a, b, empty, a]));
        assert!(all_seats_filled(&[a, b, a, b]));
        assert_eq!(index_of(&[a, b, empty, a], &b), Some(1));
        assert_eq!(index_of(&[a, b, empty, a], &empty), Some(2));
        assert_eq!(index_of(&[a, b, empty, a], &Pubkey::new_unique()), None);
    }

    #[test]
    fn assign_is_deterministic() {
        let mut a = [empty_seat(0), empty_seat(1), empty_seat(2), empty_seat(3)];
        let mut b = [empty_seat(0), empty_seat(1), empty_seat(2), empty_seat(3)];
        let [a0, a1, a2, a3] = &mut a;
        let mut fa = [[Face::default(); LOTS]; SEATS];
        assign([a0, a1, a2, a3], [3u8; 32], &live_prices(), &mut fa);
        let [b0, b1, b2, b3] = &mut b;
        let mut fb = [[Face::default(); LOTS]; SEATS];
        assign([b0, b1, b2, b3], [3u8; 32], &live_prices(), &mut fb);
        for i in 0..4 {
            assert_eq!(a[i].corner, b[i].corner);
            for l in 0..LOTS {
                assert_eq!(a[i].lots[l].asset, b[i].lots[l].asset);
                assert_eq!(a[i].lots[l].true_units, b[i].lots[l].true_units);
            }
        }
    }
}
