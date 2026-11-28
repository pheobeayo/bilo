"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { DISCOS, LIMITS, NETWORKS, detectNetwork, normalisePhone, type ServiceKind } from "@/lib/catalog";
import { USDC_DECIMALS, formatNgn, formatUsdc, ngnToUsdcUnits } from "@/lib/money";
import { CLUSTER, memoInstruction, treasuryWallet, usdcMint } from "@/lib/solana";
import type { PublicOrder } from "@/lib/types";
import { OrderTracker } from "./OrderTracker";

const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  { ssr: false },
);

type Config = { ngnPerUsdc: number; rateSource: string; feeBps: number; simulatedDelivery: boolean; treasuryConfigured: boolean };
type Plan = { code: string; name: string; amountNgn: number };
type Payment = { mint: string; destination: string; units: string; memo: string };

const TABS: { id: ServiceKind; label: string; short: string; blurb: string }[] = [
  { id: "airtime", label: "Airtime", short: "Airtime", blurb: "Top up any line" },
  { id: "data", label: "Data", short: "Data", blurb: "Bundles for every network" },
  { id: "electricity", label: "Electricity", short: "Power", blurb: "Prepaid tokens & postpaid bills" },
];
const AIRTIME_PRESETS = [100, 200, 500, 1000, 2000, 5000];
const POWER_PRESETS = [2000, 5000, 10000, 20000];

export function BiloApp() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction, connected } = useWallet();

  const [config, setConfig] = useState<Config | null>(null);
  const [tab, setTab] = useState<ServiceKind>("airtime");
  const [phone, setPhone] = useState("");
  const [networkId, setNetworkId] = useState<string>("mtn");
  const [networkTouched, setNetworkTouched] = useState(false);
  const [amount, setAmount] = useState<number | "">(500);
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [planCode, setPlanCode] = useState("");
  const [disco, setDisco] = useState(DISCOS[0].id);
  const [meter, setMeter] = useState("");
  const [meterType, setMeterType] = useState<"prepaid" | "postpaid">("prepaid");
  const [meterName, setMeterName] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usdcBalance, setUsdcBalance] = useState<bigint | null>(null);
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [history, setHistory] = useState<PublicOrder[]>([]);

  const loadConfig = useCallback(() => {
    fetch("/api/config", { cache: "no-store" }).then((r) => r.json()).then(setConfig).catch(() => {});
  }, []);

  // Keep the displayed rate fresh so the estimate matches the quote the server will lock.
  useEffect(() => {
    loadConfig();
    const t = setInterval(loadConfig, 60_000);
    return () => clearInterval(t);
  }, [loadConfig]);

  useEffect(() => {
    try {
      setHistory(JSON.parse(localStorage.getItem("bilo:history") || "[]"));
    } catch {
      /* storage unavailable */
    }
  }, []);

  // Auto-detect network from phone prefix unless the user picked one by hand.
  useEffect(() => {
    if (networkTouched) return;
    const n = detectNetwork(phone);
    if (n) setNetworkId(n.id);
  }, [phone, networkTouched]);

  useEffect(() => {
    if (tab !== "data") return;
    setPlans(null);
    setPlanCode("");
    fetch(`/api/plans?network=${networkId}`)
      .then((r) => r.json())
      .then((b) => setPlans(b.plans ?? []))
      .catch(() => setPlans([]));
  }, [tab, networkId]);

  useEffect(() => setMeterName(null), [disco, meter, meterType]);

  const refreshBalance = useCallback(async () => {
    if (!publicKey || !config) return setUsdcBalance(null);
    try {
      const ata = getAssociatedTokenAddressSync(usdcMint(), publicKey);
      const b = await connection.getTokenAccountBalance(ata);
      setUsdcBalance(BigInt(b.value.amount));
    } catch {
      setUsdcBalance(0n);
    }
  }, [publicKey, connection, config]);
  useEffect(() => {
    refreshBalance();
  }, [refreshBalance]);

  const amountNgn = useMemo(() => {
    if (tab === "data") return plans?.find((p) => p.code === planCode)?.amountNgn ?? 0;
    return typeof amount === "number" ? amount : 0;
  }, [tab, plans, planCode, amount]);

  const estimate = useMemo(() => {
    if (!config || amountNgn <= 0) return null;
    try {
      return ngnToUsdcUnits(amountNgn, config.ngnPerUsdc, config.feeBps);
    } catch {
      return null;
    }
  }, [config, amountNgn]);

  const limits = tab === "electricity" ? LIMITS.electricity : LIMITS.airtime;
  const phoneOk = normalisePhone(phone) !== null;
  const formOk =
    phoneOk &&
    (tab === "data"
      ? Boolean(planCode)
      : amountNgn >= limits.min && amountNgn <= limits.max) &&
    (tab !== "electricity" || Boolean(meterName));

  async function checkMeter() {
    setError(null);
    setBusy("Checking meter…");
    try {
      const r = await fetch("/api/meter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ disco, meterNumber: meter.trim(), meterType }),
      });
      const b = await r.json();
      if (!r.ok || !b.ok) throw new Error(b.error || b.reason || "Could not verify meter");
      setMeterName(b.customerName);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function remember(o: PublicOrder) {
    setHistory((h) => {
      const next = [o, ...h.filter((x) => x.id !== o.id)].slice(0, 8);
      try {
        localStorage.setItem("bilo:history", JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  async function pay() {
    if (!publicKey) return;
    setError(null);
    try {
      setBusy("Locking your quote…");
      const body =
        tab === "airtime"
          ? { kind: tab, wallet: publicKey.toBase58(), provider: networkId, phone, amountNgn }
          : tab === "data"
            ? { kind: tab, wallet: publicKey.toBase58(), provider: networkId, phone, variationCode: planCode }
            : { kind: tab, wallet: publicKey.toBase58(), provider: disco, phone, meterNumber: meter.trim(), meterType, amountNgn };
      const r = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const created = (await r.json()) as { order?: PublicOrder; payment?: Payment; error?: string };
      if (!r.ok || !created.order || !created.payment) throw new Error(created.error || "Could not create order");
      const { order: o, payment } = created;

      setConfig((c) => (c ? { ...c, ngnPerUsdc: o.rateNgnPerUsdc, feeBps: o.feeBps } : c));
      const units = BigInt(payment.units);
      if (usdcBalance !== null && usdcBalance < units) {
        throw new Error(
          usdcBalance === 0n
            ? "This wallet has no devnet USDC. Check you're on the right account and on Devnet, or grab some at faucet.circle.com."
            : `You need ${formatUsdc(units)} USDC but hold ${formatUsdc(usdcBalance)}. Top up at faucet.circle.com.`,
        );
      }

      setBusy("Approve in your wallet…");
      const mint = new PublicKey(payment.mint);
      const dest = new PublicKey(payment.destination);
      const owner = treasuryWallet();
      if (!owner) throw new Error("Treasury wallet is not configured");
      const source = getAssociatedTokenAddressSync(mint, publicKey);
      const tx = new Transaction().add(
        // No-op if the treasury's USDC account already exists.
        createAssociatedTokenAccountIdempotentInstruction(publicKey, dest, owner, mint),
        createTransferCheckedInstruction(source, mint, dest, publicKey, units, USDC_DECIMALS),
        memoInstruction(payment.memo, publicKey),
      );
      const signature = await sendTransaction(tx, connection);

      // Bind the signature to the order straight away; the tracker polls until it confirms.
      setBusy(null);
      const withSig = { ...o, signature, status: "verifying" as const };
      setOrder(withSig);
      remember(withSig);
      fetch(`/api/orders/${o.id}/pay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ signature }) }).catch(() => {});
    } catch (e) {
      const msg = (e as Error).message || "Payment cancelled";
      setError(/reject|cancel|declin/i.test(msg) ? "You cancelled the transaction in your wallet." : msg);
      setBusy(null);
    }
  }

  function reset() {
    setOrder(null);
    refreshBalance();
  }

  return (
    <div className="relative z-10 mx-auto flex min-h-screen max-w-6xl flex-col px-4 pb-10 sm:px-6 sm:pb-16">
      <header className="flex items-center justify-between gap-3 py-4 sm:py-6">
        <a href="/" className="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <Logo />
          <span className="font-display text-2xl font-extrabold tracking-tight">bilo</span>
          <span className="ml-0.5 hidden rounded-full border border-lime/40 min-[360px]:inline-block px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-lime">
            {CLUSTER === "mainnet-beta" ? "mainnet" : CLUSTER}
          </span>
        </a>
        <span className="bilo-connect shrink-0">
          <WalletMultiButton />
        </span>
      </header>

      <main className="flex flex-1 flex-col gap-8 pt-2 sm:gap-10 sm:pt-6 lg:grid lg:grid-cols-[1.05fr_1fr] lg:items-start lg:gap-14 lg:pt-14">
        <div className="contents lg:sticky lg:top-10 lg:flex lg:flex-col lg:gap-12">
        <section className="order-1">
          <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.2em] text-lime sm:mb-4 sm:text-xs">USDC → naira bills, in one signature</p>
          <h1 className="font-display text-[2.6rem] font-extrabold leading-[0.95] tracking-tight min-[400px]:text-5xl xl:text-6xl">
            Your stablecoins,
            <br />
            <span className="text-lime">paying real bills.</span>
          </h1>
          <p className="mt-4 max-w-md text-base leading-relaxed text-paper/70 sm:mt-6 sm:text-lg">
            Buy airtime, data and electricity tokens for any Nigerian line or meter, straight from a Solana wallet. No P2P desk, no
            waiting for naira to land, no extra apps.
          </p>
        </section>

        <section className="order-3">
          <ol className="grid max-w-md gap-4 text-sm">
            {[
              ["01", "Pick a bill", "Airtime, data or a meter. We price it live in USDC."],
              ["02", "Sign once", "One transfer with a memo that ties it to your order."],
              ["03", "Get it delivered", "We confirm it on Solana, then top up the line or send the token."],
            ].map(([n, t, d]) => (
              <li key={n} className="flex gap-4">
                <span className="font-mono text-lime">{n}</span>
                <span>
                  <span className="font-semibold text-paper">{t}.</span> <span className="text-paper/60">{d}</span>
                </span>
              </li>
            ))}
          </ol>
          {config && (
            <p className="mt-8 font-mono text-xs leading-relaxed text-paper/40">
              1 USDC ≈ {formatNgn(config.ngnPerUsdc)} · fee {(config.feeBps / 100).toFixed(2)}%
              {config.simulatedDelivery && " · delivery simulated (no VTPass keys)"}
            </p>
          )}
        </section>
        </div>

        <section className="w-full min-w-0 rounded-3xl border border-white/10 bg-[#151922]/90 p-1.5 shadow-2xl shadow-black/40 backdrop-blur sm:p-2 order-2">
          {order ? (
            <OrderTracker initial={order} onDone={reset} onUpdate={remember} />
          ) : (
            <div>
              <div role="tablist" className="grid grid-cols-3 gap-1 rounded-2xl bg-black/30 p-1">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    role="tab"
                    aria-selected={tab === t.id}
                    aria-label={t.label}
                    onClick={() => {
                      setTab(t.id);
                      setError(null);
                      setAmount(t.id === "electricity" ? 5000 : 500);
                    }}
                    className={`min-w-0 rounded-xl px-2.5 py-2.5 text-left transition sm:px-3 sm:py-3 ${tab === t.id ? "bg-lime text-ink" : "text-paper/60 hover:text-paper"}`}
                  >
                    <span className="block truncate font-display text-sm font-bold min-[400px]:text-base">
                      <span className="min-[400px]:hidden">{t.short}</span>
                      <span className="hidden min-[400px]:inline">{t.label}</span>
                    </span>
                    <span className={`hidden text-[11px] sm:block ${tab === t.id ? "text-ink/70" : "text-paper/40"}`}>{t.blurb}</span>
                  </button>
                ))}
              </div>

              <div className="space-y-5 p-3 pt-4 min-[400px]:p-4 sm:p-5">
                {tab === "electricity" ? (
                  <>
                    <div>
                      <label className="label" htmlFor="disco">Distributor</label>
                      <select id="disco" className="field" value={disco} onChange={(e) => setDisco(e.target.value)}>
                        {DISCOS.map((d) => (
                          <option key={d.id} value={d.id} className="bg-ink">
                            {d.name}
                          </option>
                        ))}
                      </select>
                      <p className="mt-1.5 text-xs text-paper/40">{DISCOS.find((d) => d.id === disco)?.region}</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:gap-2">
                      <div>
                        <label className="label" htmlFor="meter">Meter number</label>
                        <input id="meter" inputMode="numeric" className="field font-mono" placeholder="e.g. 1111111111111" value={meter} onChange={(e) => setMeter(e.target.value.replace(/\D/g, ""))} />
                      </div>
                      <div>
                        <span className="label">Type</span>
                        <div className="flex h-[50px] rounded-xl border border-white/10 p-1">
                          {(["prepaid", "postpaid"] as const).map((m) => (
                            <button key={m} onClick={() => setMeterType(m)} className={`flex-1 rounded-lg px-3 text-sm capitalize ${meterType === m ? "bg-white/10 text-paper" : "text-paper/50"}`}>
                              {m}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    {meterName ? (
                      <p className="rounded-xl border border-lime/30 bg-lime/10 px-4 py-3 text-sm">
                        <span className="text-paper/60">Meter belongs to</span> <strong className="text-lime">{meterName}</strong>
                      </p>
                    ) : (
                      <button disabled={meter.length < 6 || !!busy} onClick={checkMeter} className="w-full rounded-xl border border-white/15 py-3 text-sm font-semibold transition hover:border-lime hover:text-lime disabled:opacity-40">
                        Verify meter
                      </button>
                    )}
                  </>
                ) : (
                  <NetworkPicker value={networkId} onChange={(id) => { setNetworkId(id); setNetworkTouched(true); }} />
                )}

                <div>
                  <label className="label" htmlFor="phone">{tab === "electricity" ? "Phone for receipt" : "Phone number"}</label>
                  <input id="phone" inputMode="tel" autoComplete="tel" className="field font-mono" placeholder="0803 000 0000" value={phone} onChange={(e) => setPhone(e.target.value)} />
                  {phone && !phoneOk && <p className="mt-1.5 text-xs text-coral">That doesn&apos;t look like a Nigerian number yet.</p>}
                </div>

                {tab === "data" ? (
                  <div>
                    <span className="label">Bundle</span>
                    {plans === null ? (
                      <div className="h-24 animate-pulse rounded-xl bg-white/5" />
                    ) : plans.length === 0 ? (
                      <p className="text-sm text-paper/50">No bundles available for this network right now.</p>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2 sm:max-h-72 sm:overflow-y-auto sm:pr-1">
                        {plans.map((p) => (
                          <button key={p.code} onClick={() => setPlanCode(p.code)} className={`rounded-xl border px-3 py-2.5 text-left text-sm transition ${planCode === p.code ? "border-lime bg-lime/10" : "border-white/10 hover:border-white/30"}`}>
                            <span className="block leading-snug">{p.name}</span>
                            <span className="font-mono text-xs text-paper/50">{formatNgn(p.amountNgn)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div>
                    <label className="label" htmlFor="amount">Amount (₦{limits.min.toLocaleString()}–₦{limits.max.toLocaleString()})</label>
                    <input id="amount" inputMode="numeric" className="field font-mono text-lg" value={amount} onChange={(e) => { const v = e.target.value.replace(/\D/g, ""); setAmount(v ? Number(v) : ""); }} />
                    <div className="mt-2 flex flex-wrap gap-2">
                      {(tab === "electricity" ? POWER_PRESETS : AIRTIME_PRESETS).map((v) => (
                        <button key={v} onClick={() => setAmount(v)} className={`rounded-full border px-3 py-1 font-mono text-xs transition ${amount === v ? "border-lime text-lime" : "border-white/10 text-paper/60 hover:border-white/30"}`}>
                          ₦{v.toLocaleString()}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="rounded-2xl border border-dashed border-white/15 bg-black/20 p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-sm text-paper/60">You pay</span>
                    <span className="font-display text-[1.7rem] font-bold leading-tight min-[400px]:text-3xl">
                      {estimate !== null ? formatUsdc(estimate) : "0.00"} <span className="text-base text-paper/50">USDC</span>
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap justify-between gap-x-3 gap-y-0.5 font-mono text-[11px] text-paper/40 sm:text-xs">
                    <span>{amountNgn > 0 ? formatNgn(amountNgn) : "—"} bill</span>
                    <span>
                      {publicKey && usdcBalance !== null ? `balance ${formatUsdc(usdcBalance)} USDC` : "final price locked at checkout"}
                    </span>
                  </div>
                </div>

                {error && <p role="alert" className="rounded-xl bg-coral/10 px-4 py-3 text-sm text-coral">{error}</p>}
                {config && !config.treasuryConfigured && (
                  <p className="rounded-xl bg-coral/10 px-4 py-3 text-sm text-coral">Set NEXT_PUBLIC_TREASURY_WALLET in .env.local to accept payments.</p>
                )}

                {connected ? (
                  <button disabled={!formOk || !!busy || !config?.treasuryConfigured} onClick={pay} className="w-full rounded-2xl bg-lime py-4 font-display text-lg font-bold text-ink transition hover:bg-lime-deep disabled:cursor-not-allowed disabled:opacity-40">
                    {busy ?? (estimate !== null ? `Pay ${formatUsdc(estimate)} USDC` : "Pay with USDC")}
                  </button>
                ) : (
                  <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/10 py-4">
                    <span className="text-sm text-paper/60">Connect a Solana wallet to pay</span>
                    <span className="bilo-connect">
                      <WalletMultiButton />
                    </span>
                  </div>
                )}
                {busy && connected && <p className="text-center text-xs text-paper/40">{busy}</p>}
              </div>
            </div>
          )}

          {!order && history.length > 0 && (
            <div className="border-t border-white/5 px-5 py-4">
              <p className="label">Recent</p>
              <ul className="space-y-1.5">
                {history.slice(0, 4).map((h) => (
                  <li key={h.id}>
                    <button onClick={() => setOrder(h)} className="flex w-full justify-between rounded-lg px-2 py-1.5 text-left text-sm hover:bg-white/5">
                      <span>
                        {h.providerName} {h.kind} · {formatNgn(h.amountNgn)}
                      </span>
                      <span className="font-mono text-xs text-paper/40">{h.status.replace("_", " ")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </main>

      <footer className="mt-12 flex flex-col gap-2 sm:mt-16 sm:flex-row sm:flex-wrap sm:justify-between sm:gap-3 border-t border-white/5 pt-6 font-mono text-xs text-paper/40">
        <span>Bilo · built on Solana for the Dev3pack Global Hackathon</span>
        <a className="hover:text-lime" href="https://faucet.circle.com" target="_blank" rel="noreferrer">
          Need devnet USDC? faucet.circle.com ↗
        </a>
      </footer>
    </div>
  );
}

function NetworkPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return (
    <div>
      <span className="label">Network</span>
      <div className="grid grid-cols-4 gap-1.5 min-[400px]:gap-2">
        {NETWORKS.map((n) => (
          <button key={n.id} onClick={() => onChange(n.id)} aria-pressed={value === n.id} className={`flex min-w-0 flex-col items-center gap-1.5 rounded-xl border px-1 py-3 text-[13px] transition min-[400px]:text-sm ${value === n.id ? "border-lime bg-white/[0.06]" : "border-white/10 hover:border-white/30"}`}>
            <span className="h-3 w-3 rounded-full" style={{ background: n.color }} />
            {n.name}
          </button>
        ))}
      </div>
    </div>
  );
}

function Logo() {
  return (
    <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="9" fill="#C6F24E" />
      <path d="M10 8v16h7.2a4.8 4.8 0 0 0 1.9-9.2A4.2 4.2 0 0 0 16.4 8H10Z" fill="#0E1116" />
      <path d="M14 12h2.2a1.3 1.3 0 0 1 0 2.6H14V12Zm0 5.8h3a1.6 1.6 0 0 1 0 3.2h-3v-3.2Z" fill="#C6F24E" />
    </svg>
  );
}
