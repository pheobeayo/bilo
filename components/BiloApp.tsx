"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { signMessage } from "wagmi/actions";
import { registerMessage } from "@/lib/autopay-message";
import { wagmiConfig } from "@/lib/wagmi";
import type { Hex } from "viem";
import { DISCOS, LIMITS, NETWORKS, detectNetwork, normalisePhone, type ServiceKind } from "@/lib/catalog";
import { formatNgn, formatUnitsShort, ngnToUnits } from "@/lib/money";
import { aevum, FAUCET_URL, NETWORK_LABEL, TOKEN_SYMBOL, TUSD8_DECIMALS } from "@/lib/chain";
import {
  createMandate,
  ensureAevum,
  ensureAllowance,
  friendlyError,
  payQuote,
  tokenBalance,
  type QuotePayload,
} from "@/lib/client/chain-actions";
import type { PublicOrder } from "@/lib/types";
import { OrderTracker } from "./OrderTracker";
import { WalletButton } from "./WalletButton";
import { AutopayList } from "./AutopayList";

type Config = {
  ngnPerUsd: number;
  rateSource: string;
  feeBps: number;
  simulatedDelivery: boolean;
  deliveryMode?: "simulated" | "sandbox" | "live";
  contractsConfigured: boolean;
  autopayAgentConfigured: boolean;
};
type Plan = { code: string; name: string; amountNgn: number };
type Mode = "pay" | "autopay";

const TABS: { id: ServiceKind; label: string; short: string; blurb: string }[] = [
  { id: "airtime", label: "Airtime", short: "Airtime", blurb: "Top up any line" },
  { id: "data", label: "Data", short: "Data", blurb: "Bundles for every network" },
  { id: "electricity", label: "Electricity", short: "Power", blurb: "Prepaid tokens & postpaid bills" },
];
const AIRTIME_PRESETS = [100, 200, 500, 1000, 2000, 5000];
const POWER_PRESETS = [2000, 5000, 10000, 20000];
const FREQUENCIES = [
  { days: 7, label: "Weekly" },
  { days: 14, label: "Every 2 weeks" },
  { days: 30, label: "Monthly" },
];
const DURATIONS = [3, 6, 12];

export function BiloApp() {
  const { address, isConnected, chainId } = useAccount();

  const [config, setConfig] = useState<Config | null>(null);
  const [mode, setMode] = useState<Mode>("pay");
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
  const [everyDays, setEveryDays] = useState(7);
  const [months, setMonths] = useState(6);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [history, setHistory] = useState<PublicOrder[]>([]);
  const [autopayVersion, setAutopayVersion] = useState(0);

  const loadConfig = useCallback(() => {
    fetch("/api/config", { cache: "no-store" }).then((r) => r.json()).then(setConfig).catch(() => {});
  }, []);

  // Keep the displayed rate fresh so the estimate matches the quote the server will sign.
  useEffect(() => {
    loadConfig();
    const t = setInterval(loadConfig, 60_000);
    return () => clearInterval(t);
  }, [loadConfig]);

  useEffect(() => {
    try {
      setHistory(JSON.parse(localStorage.getItem("bilo:history:evm") || "[]"));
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

  const onAevum = isConnected && chainId === aevum.id;

  const refreshBalance = useCallback(async () => {
    if (!address || !onAevum || !config?.contractsConfigured) return setBalance(null);
    try {
      setBalance(await tokenBalance(address));
    } catch {
      setBalance(null);
    }
  }, [address, onAevum, config?.contractsConfigured]);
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
      return ngnToUnits(amountNgn, config.ngnPerUsd, config.feeBps, TUSD8_DECIMALS);
    } catch {
      return null;
    }
  }, [config, amountNgn]);

  const limits = tab === "electricity" ? LIMITS.electricity : LIMITS.airtime;
  const phoneOk = normalisePhone(phone) !== null;
  const formOk =
    phoneOk &&
    (tab === "data" ? Boolean(planCode) : amountNgn >= limits.min && amountNgn <= limits.max) &&
    (tab !== "electricity" || Boolean(meterName));

  function billBody() {
    if (tab === "airtime") return { kind: tab, provider: networkId, phone, amountNgn };
    if (tab === "data") return { kind: tab, provider: networkId, phone, variationCode: planCode };
    return { kind: tab, provider: disco, phone, meterNumber: meter.trim(), meterType, amountNgn };
  }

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
        localStorage.setItem("bilo:history:evm", JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  async function pay() {
    if (!address) return;
    setError(null);
    setNotice(null);
    try {
      await ensureAevum();
      setBusy("Locking your quote…");
      const r = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...billBody(), wallet: address }),
      });
      const created = (await r.json()) as {
        order?: PublicOrder;
        payment?: { quote: QuotePayload; signature: Hex };
        error?: string;
      };
      if (!r.ok || !created.order || !created.payment) throw new Error(created.error || "Could not create order");
      const { order: o, payment } = created;
      setConfig((c) => (c ? { ...c, ngnPerUsd: o.rateNgnPerUsd, feeBps: o.feeBps } : c));

      const units = BigInt(payment.quote.amount);
      const held = await tokenBalance(address).catch(() => null);
      if (held !== null && held < units) {
        throw new Error(
          `You need ${formatUnitsShort(units, TUSD8_DECIMALS)} ${TOKEN_SYMBOL} but hold ${formatUnitsShort(held, TUSD8_DECIMALS)}.` +
            (FAUCET_URL ? " Top up from the Aevum faucet." : ""),
        );
      }

      await ensureAllowance(address, units, setBusy);
      setBusy("Confirm the payment in your wallet…");
      const txHash = await payQuote(payment.quote, payment.signature);

      // Attach the transaction to the order straight away; the tracker polls until it confirms.
      setBusy(null);
      const withTx = { ...o, txHash, status: "verifying" as const };
      setOrder(withTx);
      remember(withTx);
      fetch(`/api/orders/${o.id}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ txHash }),
      }).catch(() => {});
    } catch (e) {
      setError(friendlyError(e));
      setBusy(null);
    }
  }

  // A mandate that is on-chain but not registered yet, so a cancelled signature doesn't need a second mandate.
  const unregistered = useRef<{ key: string; hash: Hex; mandateId: number } | null>(null);

  async function setUpAutopay() {
    if (!address) return;
    setError(null);
    setNotice(null);
    try {
      await ensureAevum();
      setBusy("Working out your limits…");
      const r = await fetch("/api/autopay/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...billBody(), everyDays }),
      });
      const plan = await r.json();
      if (!r.ok) throw new Error(plan.error || "Could not prepare autopay");

      const key = [address, plan.targetHash, plan.amountNgn, everyDays, months].join("|");
      const waiting = unregistered.current?.key === key ? unregistered.current : null;
      const periodCap = BigInt(plan.periodCap);
      const maxPerCharge = BigInt(plan.maxPerCharge);
      const periods = BigInt(Math.ceil((months * 30) / 30));
      // Approve only what this mandate could ever use over its whole life.
      if (!waiting) await ensureAllowance(address, periodCap * periods, setBusy);

      if (!waiting) setBusy("Confirm the autopay permission in your wallet…");
      const expiry = Math.floor(Date.now() / 1000) + months * 30 * 24 * 60 * 60;
      const { hash, mandateId } = waiting ?? (await createMandate({
        targetHash: plan.targetHash,
        maxPerCharge,
        periodCap,
        periodSeconds: plan.periodSeconds,
        expiry,
      }));
      unregistered.current = { key, hash, mandateId };

      setBusy("Sign to confirm the amount and schedule…");
      const issuedAt = Date.now();
      const signature = await signMessage(wagmiConfig, {
        message: registerMessage({ mandateId, target: plan.target, amountNgn: plan.amountNgn, everyDays }, issuedAt),
      });
      const reg = await fetch("/api/autopay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...billBody(), wallet: address, mandateId, txHash: hash, everyDays, issuedAt, signature }),
      });
      const regBody = await reg.json();
      if (!reg.ok) throw new Error(regBody.error || "Could not register autopay");
      unregistered.current = null;

      setNotice(
        `Autopay is on. Bilo will pay ${formatNgn(plan.amountNgn)} to ${plan.providerName} ${FREQUENCIES.find((f) => f.days === everyDays)?.label.toLowerCase()}, never more than ${formatUnitsShort(periodCap, TUSD8_DECIMALS)} ${TOKEN_SYMBOL} in 30 days.`,
      );
      setAutopayVersion((v) => v + 1);
      refreshBalance();
    } catch (e) {
      setError(friendlyError(e) + (unregistered.current ? " Your permission is saved. Set up again with the same details to finish." : ""));
    } finally {
      setBusy(null);
    }
  }

  function reset() {
    setOrder(null);
    refreshBalance();
    setAutopayVersion((v) => v + 1);
  }

  const notReady = config && !config.contractsConfigured;
  const freqLabel = FREQUENCIES.find((f) => f.days === everyDays)?.label ?? "";
  const chargesPer30 = Math.max(1, Math.ceil(30 / everyDays));

  return (
    <div className="relative z-10 mx-auto flex min-h-screen max-w-6xl flex-col px-4 pb-10 sm:px-6 sm:pb-16">
      <header className="flex items-center justify-between gap-3 py-4 sm:py-6">
        <a href="/" className="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <Logo />
          <span className="font-display text-2xl font-extrabold tracking-tight">bilo</span>
          <span className="ml-0.5 hidden rounded-full border border-lime/40 px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-lime min-[380px]:inline-block">
            {NETWORK_LABEL}
          </span>
        </a>
        <WalletButton />
      </header>

      <main className="flex flex-1 flex-col gap-8 pt-2 sm:gap-10 sm:pt-6 lg:grid lg:grid-cols-[1.05fr_1fr] lg:items-start lg:gap-14 lg:pt-14">
        <div className="contents lg:sticky lg:top-10 lg:flex lg:flex-col lg:gap-12">
          <section className="order-1">
            <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.2em] text-lime sm:mb-4 sm:text-xs">
              tUSD8 → naira bills · post-quantum rails
            </p>
            <h1 className="font-display text-[2.6rem] font-extrabold leading-[0.95] tracking-tight min-[400px]:text-5xl xl:text-6xl">
              Your stablecoins,
              <br />
              <span className="text-lime">paying real bills.</span>
            </h1>
            <p className="mt-4 max-w-md text-base leading-relaxed text-paper/70 sm:mt-6 sm:text-lg">
              Buy airtime, data and electricity tokens for any Nigerian line or meter with tUSD8 on Aevum. Pay once, or let
              Bilo&apos;s agent top up for you within limits you set on-chain.
            </p>
          </section>

          <section className="order-3">
            <ol className="grid max-w-md gap-4 text-sm">
              {[
                ["01", "Pick a bill", "Airtime, data or a meter. Bilo signs a tUSD8 price quote you can't be overcharged on."],
                ["02", "Pay or delegate", "Pay once, or grant a capped, expiring autopay permission locked to that line or meter."],
                ["03", "Get it delivered", "Bilo reads the payment from Aevum, then tops up the line or sends the token."],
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
                1 tUSD8 ≈ {formatNgn(config.ngnPerUsd)} · fee {(config.feeBps / 100).toFixed(2)}%
                {config.deliveryMode === "sandbox"
                  ? " · delivery via VTPass sandbox"
                  : config.simulatedDelivery
                    ? " · delivery simulated (no VTPass keys)"
                    : " · delivery via VTPass"}
              </p>
            )}
          </section>
        </div>

        <section className="order-2 w-full min-w-0 rounded-3xl border border-white/10 bg-[#151922]/90 p-1.5 shadow-2xl shadow-black/40 backdrop-blur-sm sm:p-2">
          {order ? (
            <OrderTracker initial={order} onDone={reset} onUpdate={remember} />
          ) : (
            <div>
              <div role="tablist" aria-label="Payment mode" className="mb-1.5 grid grid-cols-2 gap-1 rounded-2xl bg-black/30 p-1">
                {(
                  [
                    ["pay", "Pay now", "One bill, one payment"],
                    ["autopay", "Autopay", "Agent pays on schedule"],
                  ] as const
                ).map(([id, label, blurb]) => (
                  <button
                    key={id}
                    role="tab"
                    aria-selected={mode === id}
                    onClick={() => {
                      setMode(id);
                      setError(null);
                      setNotice(null);
                    }}
                    className={`rounded-xl px-3 py-2 text-left transition ${mode === id ? "bg-white/10 text-paper" : "text-paper/50 hover:text-paper"}`}
                  >
                    <span className="block text-sm font-bold">
                      {label}
                      {id === "autopay" && <span className="ml-1.5 rounded-full bg-lime/15 px-1.5 py-0.5 align-middle font-mono text-[9px] uppercase tracking-wider text-lime">agent</span>}
                    </span>
                    <span className="hidden text-[11px] text-paper/40 min-[400px]:block">{blurb}</span>
                  </button>
                ))}
              </div>

              <div role="tablist" aria-label="Bill type" className="grid grid-cols-3 gap-1 rounded-2xl bg-black/30 p-1">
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

                {config?.deliveryMode === "sandbox" && (
                  <div className="rounded-xl border border-white/10 bg-white/4 px-4 py-3 text-xs leading-relaxed text-paper/70">
                    <p>
                      <strong className="text-paper">VTPass sandbox:</strong> only test numbers are delivered. Any other number is
                      paid on-chain but the top-up fails.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {tab !== "electricity" && (
                        <button onClick={() => { setPhone("08011111111"); setNetworkId("mtn"); setNetworkTouched(true); }} className="rounded-full border border-lime/40 px-3 py-1 font-mono text-lime hover:bg-lime/10">
                          Use 08011111111
                        </button>
                      )}
                      {tab === "electricity" && (
                        <button
                          onClick={() => setMeter(meterType === "prepaid" ? "1111111111111" : "1010101010101")}
                          className="rounded-full border border-lime/40 px-3 py-1 font-mono text-lime hover:bg-lime/10"
                        >
                          Use test {meterType} meter
                        </button>
                      )}
                    </div>
                  </div>
                )}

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
                    <label className="label" htmlFor="amount">
                      {mode === "autopay" ? "Amount each time" : "Amount"} (₦{limits.min.toLocaleString()}–₦{limits.max.toLocaleString()})
                    </label>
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

                {mode === "autopay" && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <span className="label">How often</span>
                      <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 p-1">
                        {FREQUENCIES.map((f) => (
                          <button key={f.days} onClick={() => setEveryDays(f.days)} className={`rounded-lg px-1 py-2 text-xs font-semibold ${everyDays === f.days ? "bg-white/10 text-paper" : "text-paper/50"}`}>
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <span className="label">Permission lasts</span>
                      <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 p-1">
                        {DURATIONS.map((m) => (
                          <button key={m} onClick={() => setMonths(m)} className={`rounded-lg px-1 py-2 text-xs font-semibold ${months === m ? "bg-white/10 text-paper" : "text-paper/50"}`}>
                            {m} months
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                <div className="rounded-2xl border border-dashed border-white/15 bg-black/20 p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-sm text-paper/60">{mode === "autopay" ? "Each top-up" : "You pay"}</span>
                    <span className="font-display text-[1.7rem] font-bold leading-tight min-[400px]:text-3xl">
                      {estimate !== null ? formatUnitsShort(estimate, TUSD8_DECIMALS) : "0.00"} <span className="text-base text-paper/50">{TOKEN_SYMBOL}</span>
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap justify-between gap-x-3 gap-y-0.5 font-mono text-[11px] text-paper/40 sm:text-xs">
                    <span>{amountNgn > 0 ? formatNgn(amountNgn) : "—"} bill</span>
                    <span>{onAevum && balance !== null ? `balance ${formatUnitsShort(balance, TUSD8_DECIMALS)} ${TOKEN_SYMBOL}` : "price locked when you pay"}</span>
                  </div>
                  {mode === "autopay" && estimate !== null && (
                    <ul className="mt-3 space-y-1 border-t border-white/10 pt-3 text-xs text-paper/60">
                      <li>
                        • Locked to <strong className="text-paper">this {tab === "electricity" ? "meter" : "line"} only</strong>, paid {freqLabel.toLowerCase()}
                      </li>
                      <li>• Max ~{formatUnitsShort((estimate * 11n) / 10n, TUSD8_DECIMALS)} {TOKEN_SYMBOL} per top-up (10% buffer for rate moves)</li>
                      <li>• Max ~{formatUnitsShort(((estimate * 11n) / 10n) * BigInt(chargesPer30), TUSD8_DECIMALS)} {TOKEN_SYMBOL} per 30 days, ends after {months} months</li>
                      <li>• Turn it off any time; it stops instantly on-chain</li>
                    </ul>
                  )}
                </div>

                {error && <p role="alert" className="rounded-xl bg-coral/10 px-4 py-3 text-sm text-coral">{error}</p>}
                {notice && <p role="status" className="rounded-xl border border-lime/30 bg-lime/10 px-4 py-3 text-sm text-paper">{notice}</p>}
                {notReady && (
                  <p className="rounded-xl bg-coral/10 px-4 py-3 text-sm text-coral">
                    Contract addresses aren&apos;t set yet. Add NEXT_PUBLIC_TUSD8_ADDRESS and NEXT_PUBLIC_BILO_PAY_ADDRESS to .env.local.
                  </p>
                )}
                {mode === "autopay" && config && !config.autopayAgentConfigured && (
                  <p className="rounded-xl bg-coral/10 px-4 py-3 text-sm text-coral">The autopay agent key (BILO_AGENT_KEY) isn&apos;t set on the server.</p>
                )}

                {isConnected ? (
                  <button
                    disabled={!formOk || !!busy || !!notReady}
                    onClick={mode === "autopay" ? setUpAutopay : pay}
                    className="w-full rounded-2xl bg-lime py-4 font-display text-lg font-bold text-ink transition hover:bg-lime-deep disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {busy ??
                      (mode === "autopay"
                        ? "Set up autopay"
                        : estimate !== null
                          ? `Pay ${formatUnitsShort(estimate, TUSD8_DECIMALS)} ${TOKEN_SYMBOL}`
                          : `Pay with ${TOKEN_SYMBOL}`)}
                  </button>
                ) : (
                  <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/10 px-4 py-4">
                    <span className="text-sm text-paper/60">Connect a wallet to pay with {TOKEN_SYMBOL}</span>
                    <WalletButton />
                  </div>
                )}
                {busy && isConnected && <p className="text-center text-xs text-paper/40">{busy}</p>}
              </div>
            </div>
          )}

          {!order && mode === "autopay" && address && (
            <AutopayList wallet={address} version={autopayVersion} onOrder={(o) => { setOrder(o); remember(o); }} />
          )}

          {!order && mode === "pay" && history.length > 0 && (
            <div className="border-t border-white/5 px-5 py-4">
              <p className="label">Recent</p>
              <ul className="space-y-1.5">
                {history.slice(0, 4).map((h) => (
                  <li key={h.id}>
                    <button onClick={() => setOrder(h)} className="flex w-full justify-between gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-white/5">
                      <span className="truncate">
                        {h.providerName} {h.kind} · {formatNgn(h.amountNgn)}
                        {h.mandateId !== undefined && <span className="ml-1 text-lime/80">· autopay</span>}
                      </span>
                      <span className="shrink-0 font-mono text-xs text-paper/40">{h.status.replace("_", " ")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </main>

      <footer className="mt-12 flex flex-col gap-2 border-t border-white/5 pt-6 font-mono text-xs text-paper/40 sm:mt-16 sm:flex-row sm:flex-wrap sm:justify-between sm:gap-3">
        <span>Bilo · tUSD8 bill payments on Aevum (QDay testnet)</span>
        {FAUCET_URL && (
          <a className="hover:text-lime" href={FAUCET_URL} target="_blank" rel="noreferrer">
            Need test tUSD8? Aevum faucet ↗
          </a>
        )}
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
          <button key={n.id} onClick={() => onChange(n.id)} aria-pressed={value === n.id} className={`flex min-w-0 flex-col items-center gap-1.5 rounded-xl border px-1 py-3 text-[13px] transition min-[400px]:text-sm ${value === n.id ? "border-lime bg-white/6" : "border-white/10 hover:border-white/30"}`}>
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
