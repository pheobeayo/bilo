"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { aevum, explorerAddress, NETWORK_LABEL, shortAddress } from "@/lib/chain";

/** Connect button + wallet picker + connected-account menu, styled to match Bilo. */
export function WalletButton({ block = false }: { block?: boolean }) {
  const { address, isConnected, chainId } = useAccount();
  const { connectors, connect, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: switching } = useSwitchChain();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [mounted, setMounted] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (isConnected) setOpen(false);
  }, [isConnected]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open]);

  const pill =
    "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-full px-[18px] text-sm font-bold transition disabled:opacity-60";

  if (!mounted) return <span className={`${pill} bg-lime/60 text-ink ${block ? "w-full" : ""}`}>Connect wallet</span>;

  if (isConnected && address) {
    if (chainId !== aevum.id) {
      return (
        <button onClick={() => switchChain({ chainId: aevum.id })} disabled={switching} className={`${pill} bg-coral text-ink hover:brightness-110 ${block ? "w-full" : ""}`}>
          {switching ? "Switching…" : `Switch to ${NETWORK_LABEL}`}
        </button>
      );
    }
    const explorer = explorerAddress(address);
    return (
      <div className="relative" ref={menuRef}>
        <button onClick={() => setMenu((m) => !m)} aria-expanded={menu} className={`${pill} border border-white/15 bg-white/5 text-paper hover:border-lime`}>
          <span className="h-2 w-2 rounded-full bg-lime" aria-hidden />
          <span className="font-mono text-[13px]">{shortAddress(address)}</span>
        </button>
        {menu && (
          <div className="absolute right-0 z-30 mt-2 w-52 rounded-2xl border border-white/10 bg-[#1b2029] p-1.5 shadow-2xl shadow-black/50">
            <button onClick={() => { navigator.clipboard?.writeText(address).catch(() => {}); setMenu(false); }} className="w-full rounded-xl px-3 py-2.5 text-left text-sm font-semibold hover:bg-lime/10 hover:text-lime">
              Copy address
            </button>
            {explorer && (
              <a href={explorer} target="_blank" rel="noreferrer" className="block rounded-xl px-3 py-2.5 text-sm font-semibold hover:bg-lime/10 hover:text-lime">
                View on explorer ↗
              </a>
            )}
            <button onClick={() => { disconnect(); setMenu(false); }} className="w-full rounded-xl px-3 py-2.5 text-left text-sm font-semibold hover:bg-coral/10 hover:text-coral">
              Disconnect
            </button>
          </div>
        )}
      </div>
    );
  }

  // Prefer named EIP-6963 wallets; fall back to the generic injected connector if none announced.
  const named = connectors.filter((c) => c.id !== "injected");
  const list = named.length ? named : connectors;

  return (
    <>
      <button onClick={() => setOpen(true)} className={`${pill} bg-lime text-ink hover:bg-lime-deep ${block ? "w-full" : ""}`}>
        Connect wallet
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-labelledby="connect-title" className="fixed inset-0 z-50 grid place-items-center bg-[#080a0e]/75 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="w-full max-w-[400px] rounded-3xl border border-white/10 bg-[#161a21] p-5 shadow-2xl shadow-black/60 sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="connect-title" className="font-display text-xl font-bold">Connect a wallet</h2>
                <p className="mt-1 text-sm text-paper/60">Pay with tUSD8 on {NETWORK_LABEL}.</p>
              </div>
              <button onClick={() => setOpen(false)} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/5 text-paper/70 hover:bg-white/10">
                ✕
              </button>
            </div>
            {list.length === 0 ? (
              <p className="mt-6 rounded-2xl border border-white/10 bg-white/4 p-4 text-sm text-paper/70">
                No browser wallet found. Install MetaMask, Rabby or another EVM wallet, then refresh this page.
              </p>
            ) : (
              <ul className="mt-6 flex flex-col gap-2">
                {list.map((c) => (
                  <li key={c.uid}>
                    <button
                      onClick={() => connect({ connector: c, chainId: aevum.id })}
                      disabled={isPending}
                      className="flex h-14 w-full items-center gap-3 rounded-2xl border border-white/8 bg-white/4 px-4 text-left text-[15px] font-semibold transition hover:border-lime/60 hover:bg-lime/8 disabled:opacity-60"
                    >
                      {c.icon ? <img src={c.icon} alt="" className="h-7 w-7 rounded-lg" /> : <span className="grid h-7 w-7 place-items-center rounded-lg bg-white/10 text-xs">◎</span>}
                      <span className="flex-1">{c.name === "Injected" ? "Browser wallet" : c.name}</span>
                      <span className="font-mono text-[11px] uppercase tracking-widest text-lime/80">Detected</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {error && <p className="mt-4 text-sm text-coral">{/reject/i.test(error.message) ? "Connection cancelled." : error.message.split("\n")[0]}</p>}
          </div>
        </div>
      )}
    </>
  );
}
