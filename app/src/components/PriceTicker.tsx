"use client";

import { useEffect, useState } from "react";
import { BN } from "bn.js";
import type { Connection } from "@solana/web3.js";
import { ASSETS, PRICE_FEEDS } from "@/lib/config";
import { getBurner } from "@/lib/burner";
import { teeConnection } from "@/lib/er";

type Feed = { name: string; usd: number };

export async function readPrices(): Promise<Feed[]> {
  const burner = getBurner();
  const { connection } = await teeConnection(burner);
  return readPricesWith(connection);
}

export async function readPricesWith(connection: Connection): Promise<Feed[]> {
  const feeds = await Promise.all(
    PRICE_FEEDS.map(async (addr, i) => {
      const info = await connection.getAccountInfo(addr);
      if (!info || info.data.length < 101) return { name: ASSETS[i].name, usd: 0 };
      const raw = Number(info.data.readBigInt64LE(73));
      const publish = Number(info.data.readBigInt64LE(93));
      const usd = raw * 10 ** ASSETS[i].exponent;
      const age = Math.abs(Date.now() / 1000 - publish);
      return { name: ASSETS[i].name, usd: age < 120 ? usd : 0 };
    }),
  );
  return feeds;
}

export function PriceTicker({ live = false }: { live?: boolean }) {
  const [feeds, setFeeds] = useState<Feed[] | null>(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const next = await readPrices();
        if (alive) {
          setFeeds(next);
          setErr(false);
        }
      } catch {
        if (alive) setErr(true);
      }
    };
    if (live) load();
    const timer = live ? setInterval(load, 2000) : undefined;
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [live]);

  if (!live) return <TickerView feeds={feeds} err={err} />;

  return (
    <div className="bg-asphalt">
      <div className="mx-auto flex w-full max-w-6xl items-center gap-6 px-5 py-2">
        <TickerView feeds={feeds} err={err} />
      </div>
    </div>
  );
}

function TickerView({ feeds, err }: { feeds: Feed[] | null; err: boolean }) {
  if (err) return <span className="label text-paper/50">PRICES UNAVAILABLE</span>;
  if (!feeds) return <span className="label text-paper/50">PRICES LOADING</span>;
  return (
    <>
      {feeds.map((f) => (
        <span key={f.name} className="label text-paper/70">
          {f.name} {f.usd ? `$${f.usd < 0.01 ? f.usd.toFixed(7) : f.usd.toFixed(2)}` : "—"}
        </span>
      ))}
    </>
  );
}
