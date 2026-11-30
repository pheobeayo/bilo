import "server-only";

// Naira per US dollar (tUSD8 is a dollar stablecoin). Reads the official USD/NGN rate, cached for 10 minutes.
// Falls back to NGN_PER_USD from env if the lookup fails.

let cache: { rate: number; source: string; at: number } | null = null;
const TTL_MS = 10 * 60 * 1000;

export async function getNgnPerUsd(): Promise<{ rate: number; source: string }> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;
  const fallback = Number(process.env.NGN_PER_USD || 1500);
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    const body = (await res.json()) as { result?: string; rates?: Record<string, number> };
    const rate = body.rates?.NGN;
    if (body.result === "success" && rate && rate > 100 && rate < 100_000) {
      cache = { rate: Math.round(rate * 100) / 100, source: "open.er-api.com", at: Date.now() };
      return cache;
    }
  } catch {
    // fall through
  }
  // Cache the fallback briefly so we retry the live rate soon.
  cache = { rate: fallback, source: "fallback", at: Date.now() - TTL_MS + 30_000 };
  return cache;
}

export function feeBps(): number {
  const v = Number(process.env.FEE_BPS ?? 100);
  return Number.isFinite(v) && v >= 0 && v <= 1000 ? Math.round(v) : 100;
}
