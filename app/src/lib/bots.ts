"use client";

import { teeConnection } from "./er";
import { fetchSeat, makeProgram, type Seat, type Table } from "./program";
import type { BotSeat, Round } from "./lifecycle";

/**
 * Practice bots. They are real actors on the ER with their own keypairs, but
 * they only see public table data plus their own private hand — exactly what a
 * human sees. They never read another seat's lots.
 */
export async function botTick(
  round: Round,
  table: Table,
  botSeat: BotSeat,
): Promise<string | null> {
  if (table.state !== 2) return null;
  const now = Math.floor(Date.now() / 1000);
  if (now >= table.deadline.toNumber()) return null;

  const botIndex = botSeat.index;
  const bot = botSeat.keypair;
  const { connection } = await teeConnection(bot);
  const program = makeProgram(connection, bot);
  const seat: Seat = await fetchSeat(program, round.seats[botIndex]);
  const held = seat.lots.filter((l) => l.asset === seat.corner).length;

  // 1. take an incoming offer that improves the corner
  const incoming = table.offers
    .map((offer, from) => ({ offer, from }))
    .filter(({ offer, from }) => offer.active === 1 && offer.to === botIndex && from !== botIndex);
  for (const { offer, from } of incoming) {
    const wantAsset = table.faces[botIndex]?.[offer.want]?.asset;
    const giveAsset = table.faces[from]?.[offer.give]?.asset;
    if (wantAsset === seat.corner && giveAsset !== seat.corner && Math.random() < 0.75) {
      await program.methods
        .acceptOffer(round.id, from)
        .accounts({
          payer: bot.publicKey,
          table: round.table,
          seat0: round.seats[0],
          seat1: round.seats[1],
          seat2: round.seats[2],
          seat3: round.seats[3],
        })
        .rpc();
      return `SEAT ${botIndex + 1} TOOK LOT 0${offer.give + 1} FROM SEAT ${from + 1}`;
    }
  }

  // 2. keep one outgoing offer at a time
  if (table.offers[botIndex]?.active === 1) return null;
  if (Math.random() > (held < 2 ? 0.6 : 0.25)) return null;

  const targets = [0, 1, 2, 3].filter(
    (s) => s !== botIndex && (table.faces[s] ?? []).some((f) => f.asset === seat.corner),
  );
  if (!targets.length) return null;
  const target = targets[Math.floor(Math.random() * targets.length)];
  const wantIdx = (table.faces[target] ?? []).findIndex((f) => f.asset === seat.corner);
  if (wantIdx < 0) return null;

  const giveCandidates = seat.lots
    .map((lot, idx) => ({ lot, idx }))
    .filter(({ lot }) => lot.asset !== seat.corner);
  if (!giveCandidates.length) return null;
  const give = giveCandidates[Math.floor(Math.random() * giveCandidates.length)].idx;

  await program.methods
    .makeOffer(round.id, botIndex, target, give, wantIdx)
    .accounts({ payer: bot.publicKey, table: round.table, fromSeat: round.seats[botIndex] })
    .rpc();
  return `SEAT ${botIndex + 1} OFFERS LOT 0${give + 1} FOR SEAT ${target + 1}'S LOT 0${wantIdx + 1}`;
}
