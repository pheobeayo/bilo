"use client";

import { useEffect, useRef, useState } from "react";
import { formatNgn, formatUnitsShort } from "@/lib/money";
import { explorerTx, NETWORK_LABEL, TOKEN_SYMBOL } from "@/lib/chain";
import type { OrderStatus, PublicOrder } from "@/lib/types";

const STEPS: { key: OrderStatus[]; label: string }[] = [
  { key: ["awaiting_payment"], label: "Paid from your wallet" },
  { key: ["verifying"], label: `Confirmed on ${NETWORK_LABEL}` },
  { key: ["delivering"], label: "Delivering" },
  { key: ["delivered"], label: "Done" },
];
const ORDER: OrderStatus[] = ["awaiting_payment", "verifying", "delivering", "delivered"];

export function OrderTracker({
  initial,
  onDone,
  onUpdate,
}: {
  initial: PublicOrder;
  onDone: () => void;
  onUpdate: (o: PublicOrder) => void;
}) {
  const [order, setOrder] = useState(initial);
  const [copied, setCopied] = useState(false);
  const [lost, setLost] = useState(false);
  const updateRef = useRef(onUpdate);
  updateRef.current = onUpdate;

  const finished = order.status === "delivered" || order.status === "failed" || order.status === "expired";

  useEffect(() => {
    if (finished) return;
    let stop = false;
    let misses = 0;
    const tick = async () => {
      try {
        const r = await fetch(`/api/orders/${order.id}`, { cache: "no-store" });
        if (r.status === 404) {
          misses += 1;
          if (misses >= 3 && !stop) setLost(true);
        } else if (r.ok) {
          misses = 0;
          if (!stop) setLost(false);
          const { order: next } = (await r.json()) as { order: PublicOrder };
          if (!stop) {
            setOrder(next);
            updateRef.current(next);
          }
        }
      } catch {
        /* keep polling */
      }
    };
    tick();
    const t = setInterval(tick, 3000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [order.id, finished]);

  const idx = ORDER.indexOf(order.status);
  const current = order.status === "awaiting_payment" && order.txHash ? 1 : idx;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  }

  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div>
          <p className="label">Order {order.id}</p>
          <h2 className="font-display text-2xl font-bold">
            {order.kind === "electricity" ? order.providerName : `${order.providerName} ${order.kind}`}
          </h2>
          <p className="mt-1 text-sm text-paper/60">
            {order.kind === "electricity" ? `Meter ${order.meterNumber}${order.customerName ? ` · ${order.customerName}` : ""}` : order.phone}
            {order.variationName && ` · ${order.variationName}`}
          </p>
        </div>
        <div className="sm:text-right">
          <p className="font-display text-2xl font-bold">{formatNgn(order.amountNgn)}</p>
          <p className="font-mono text-xs text-paper/50">
            {formatUnitsShort(BigInt(order.units), order.decimals)} {TOKEN_SYMBOL}
          </p>
          {order.mandateId !== undefined && <p className="mt-0.5 font-mono text-[10px] uppercase tracking-wider text-lime/80">paid by autopay agent</p>}
        </div>
      </div>

      {lost && !finished && (
        <div role="alert" className="mt-6 rounded-2xl border border-coral/30 bg-coral/10 p-4 text-sm text-paper/80">
          <p className="font-semibold text-coral">The server lost track of this order.</p>
          <p className="mt-1">
            Your payment is safe on-chain{order.txHash ? " (see the transaction link below)" : ""}, but delivery can&apos;t
            continue. Keep the transaction link and contact support.
          </p>
        </div>
      )}

      {order.status === "failed" || order.status === "expired" ? (
        <div className="mt-8 rounded-2xl bg-coral/10 p-4 text-sm text-coral">
          <p className="font-semibold">{order.status === "expired" ? "This quote expired before payment." : "Something went wrong."}</p>
          {order.error && <p className="mt-1 text-coral/80">{order.error}</p>}
        </div>
      ) : (
        <ol className="mt-8 space-y-0">
          {STEPS.map((s, i) => {
            const done = i < current || order.status === "delivered";
            const active = i === current && order.status !== "delivered";
            return (
              <li key={s.label} className="flex gap-4">
                <div className="flex flex-col items-center">
                  <span
                    className={`grid h-7 w-7 place-items-center rounded-full border text-xs font-bold ${
                      done ? "border-lime bg-lime text-ink" : active ? "animate-pulse border-lime text-lime" : "border-white/15 text-paper/30"
                    }`}
                  >
                    {done ? "✓" : i + 1}
                  </span>
                  {i < STEPS.length - 1 && <span className={`h-7 w-px ${done ? "bg-lime" : "bg-white/10"}`} />}
                </div>
                <span className={`pt-1 text-sm ${done || active ? "text-paper" : "text-paper/40"}`}>{s.label}</span>
              </li>
            );
          })}
        </ol>
      )}

      {order.status === "delivered" && (
        <div className="mt-6 rounded-2xl border border-lime/30 bg-lime/10 p-4">
          {order.token ? (
            <>
              <p className="label text-lime!">{order.kind === "electricity" ? "Your token" : "Receipt"}</p>
              <div className="flex items-center justify-between gap-3">
                <code className="min-w-0 font-mono text-base font-semibold tracking-wider sm:text-lg">
                  {order.token.split("-").map((g, i, all) => (
                    <span key={i} className="inline-block whitespace-nowrap">
                      {g}
                      {i < all.length - 1 && "-"}
                    </span>
                  ))}
                </code>
                <button onClick={() => copy(order.token!)} className="shrink-0 rounded-full border border-lime/40 px-3 py-1 text-xs text-lime hover:bg-lime/10">
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm">
              <strong className="text-lime">Delivered.</strong> {order.kind === "data" ? "Your bundle" : "Your airtime"} is on {order.phone}.
            </p>
          )}
          {order.simulated && <p className="mt-2 text-xs text-paper/50">Demo mode: delivery simulated because no VTPass keys are set.</p>}
        </div>
      )}

      {order.txHash &&
        (explorerTx(order.txHash) ? (
          <a href={explorerTx(order.txHash)!} target="_blank" rel="noreferrer" className="mt-6 block truncate font-mono text-xs text-paper/50 hover:text-lime">
            tx {order.txHash.slice(0, 18)}… on the {NETWORK_LABEL} explorer ↗
          </a>
        ) : (
          <p className="mt-6 truncate font-mono text-xs text-paper/50">tx {order.txHash}</p>
        ))}

      <button onClick={onDone} className="mt-6 w-full rounded-2xl border border-white/15 py-3.5 font-semibold transition hover:border-lime hover:text-lime">
        {finished ? "Pay another bill" : "Back (we'll keep tracking it)"}
      </button>
    </div>
  );
}
