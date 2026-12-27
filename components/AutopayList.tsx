"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { signMessage } from "wagmi/actions";
import type { Address } from "viem";
import { runNowMessage, viewMessage } from "@/lib/autopay-message";
import { explorerTx, TOKEN_SYMBOL, TUSD8_DECIMALS } from "@/lib/chain";
import { ensureAevum, friendlyError, mandateRemaining, revokeMandate } from "@/lib/client/chain-actions";
import { formatNgn, formatUnitsShort } from "@/lib/money";
import type { PublicOrder, Schedule, SchedulePreview } from "@/lib/types";
import { wagmiConfig } from "@/lib/wagmi";

/** Bill details are only sent to the wallet owner, so they are missing until the owner signs. */
type Item = SchedulePreview & Partial<Schedule>;
type Proof = { wallet: Address; issuedAt: number; signature: `0x${string}` };

/** The wallet's autopay schedules, with what's left this period, "pay now" and instant revoke. */
export function AutopayList({ wallet, version, onOrder }: { wallet: Address; version: number; onOrder: (o: PublicOrder) => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [left, setLeft] = useState<Record<string, bigint | null>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const proof = useRef<Proof | null>(null); // kept in memory only

  const load = useCallback(async () => {
    try {
      const p = proof.current?.wallet === wallet ? proof.current : null;
      let r = p
        ? await fetch("/api/autopay/list", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) })
        : null;
      if (!r?.ok) {
        if (r?.status === 400) proof.current = null; // the signature expired
        r = await fetch(`/api/autopay?wallet=${wallet}`, { cache: "no-store" });
      }
      const b = (await r.json()) as { schedules?: Item[]; error?: string };
      const list = b.schedules ?? [];
      setItems(list);
      const entries = await Promise.all(
        list.map(async (s) => [s.id, await mandateRemaining(wallet, s.mandateId).catch(() => null)] as const),
      );
      setLeft(Object.fromEntries(entries));
    } catch {
      setItems([]);
    }
  }, [wallet]);

  useEffect(() => {
    load();
  }, [load, version]);

  async function showDetails() {
    setError(null);
    setBusy("details");
    try {
      const issuedAt = Date.now();
      const signature = await signMessage(wagmiConfig, { message: viewMessage(wallet, issuedAt) });
      proof.current = { wallet, issuedAt, signature };
      await load();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  async function runNow(s: Item) {
    setError(null);
    setBusy(`${s.id}:run`);
    try {
      const issuedAt = Date.now();
      const signature = await signMessage(wagmiConfig, { message: runNowMessage(s.id, issuedAt) });
      const r = await fetch(`/api/autopay/${encodeURIComponent(s.id)}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wallet, issuedAt, signature }),
      });
      const b = (await r.json()) as { order?: PublicOrder; error?: string };
      if (!r.ok || !b.order) throw new Error(b.error || "The agent couldn't pay this bill");
      onOrder(b.order);
    } catch (e) {
      setError(friendlyError(e));
      load();
    } finally {
      setBusy(null);
    }
  }

  async function turnOff(s: Item) {
    setError(null);
    setBusy(`${s.id}:off`);
    try {
      await ensureAevum();
      await revokeMandate(s.mandateId);
      await load();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  if (items === null) return <div className="mx-5 mb-5 h-16 animate-pulse rounded-2xl bg-white/5" />;
  if (items.length === 0) {
    return (
      <div className="border-t border-white/5 px-5 py-4 text-sm text-paper/50">
        No autopay yet. Set one up above, and Bilo&apos;s agent pays that bill for you on schedule.
      </div>
    );
  }

  return (
    <div className="border-t border-white/5 px-3 py-4 min-[400px]:px-5">
      <div className="flex items-start justify-between gap-3">
        <p className="label">Your autopay</p>
        {items.some((s) => !s.kind) && (
          <button disabled={!!busy} onClick={showDetails} className="text-xs font-semibold text-lime hover:underline disabled:opacity-40">
            {busy === "details" ? "Sign in your wallet…" : "Show bill details"}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mb-3 rounded-xl bg-coral/10 px-4 py-3 text-sm text-coral">{error}</p>}
      <ul className="space-y-2.5">
        {items.map((s) => {
          const remaining = left[s.id];
          const on = s.active && remaining !== 0n;
          const created = explorerTx(s.createdTx);
          return (
            <li key={s.id} className="rounded-2xl border border-white/10 bg-black/20 p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <div className="min-w-0">
                  <p className="truncate font-semibold">
                    {s.kind ? `${s.providerName} ${s.kind} · ${formatNgn(s.amountNgn ?? 0)}` : `Autopay #${s.mandateId}`}
                  </p>
                  <p className="truncate font-mono text-xs text-paper/50">
                    {s.kind
                      ? `${s.kind === "electricity" ? `meter ${s.meterNumber}` : s.phone}${s.variationName ? ` · ${s.variationName}` : ""} · every ${s.everyDays} days`
                      : "Bill details are private to this wallet"}
                  </p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${s.active ? "bg-lime/15 text-lime" : "bg-white/10 text-paper/50"}`}>
                  {s.active ? "on" : "off"} · #{s.mandateId}
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-2 font-mono text-[11px] text-paper/50">
                <span>
                  left this period
                  <br />
                  <span className="text-sm text-paper">
                    {remaining === undefined || remaining === null ? "—" : `${formatUnitsShort(remaining, TUSD8_DECIMALS)} ${TOKEN_SYMBOL}`}
                  </span>
                </span>
                <span>
                  next payment
                  <br />
                  <span className="text-sm text-paper">{s.active && s.nextRunAt ? new Date(s.nextRunAt).toLocaleDateString("en-NG", { day: "numeric", month: "short" }) : "—"}</span>
                </span>
              </div>

              {s.lastRun && (
                <p className={`mt-2 text-xs ${s.lastRun.ok ? "text-paper/50" : "text-coral"}`}>
                  Last run {new Date(s.lastRun.at).toLocaleString("en-NG", { dateStyle: "short", timeStyle: "short" })}: {s.lastRun.message}
                </p>
              )}

              {s.active && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button disabled={!!busy || !on} onClick={() => runNow(s)} className="flex-1 rounded-xl bg-lime px-3 py-2 text-sm font-bold text-ink transition hover:bg-lime-deep disabled:opacity-40">
                    {busy === `${s.id}:run` ? "Agent paying…" : "Pay it now"}
                  </button>
                  <button disabled={!!busy} onClick={() => turnOff(s)} className="flex-1 rounded-xl border border-white/15 px-3 py-2 text-sm font-semibold transition hover:border-coral hover:text-coral disabled:opacity-40">
                    {busy === `${s.id}:off` ? "Turning off…" : "Turn off"}
                  </button>
                </div>
              )}
              {created && (
                <a href={created} target="_blank" rel="noreferrer" className="mt-2 block font-mono text-[11px] text-paper/40 hover:text-lime">
                  permission tx ↗
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
