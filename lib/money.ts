// Integer-safe money helpers. USDC has 6 decimals; we never do float math on amounts that go on-chain.

export const USDC_DECIMALS = 6;

/** Convert a naira amount to USDC base units, rounding UP so the treasury is never short. */
export function ngnToUsdcUnits(ngn: number, ngnPerUsdc: number, feeBps = 0): bigint {
  if (!Number.isFinite(ngn) || ngn <= 0) throw new Error("Invalid naira amount");
  if (!Number.isFinite(ngnPerUsdc) || ngnPerUsdc <= 0) throw new Error("Invalid rate");
  // Work in micro-naira and micro-rate to stay in integers.
  const ngnMicro = BigInt(Math.round(ngn * 1_000_000));
  const rateMicro = BigInt(Math.round(ngnPerUsdc * 1_000_000));
  const base = ceilDiv(ngnMicro * 10n ** BigInt(USDC_DECIMALS), rateMicro);
  return ceilDiv(base * BigInt(10_000 + feeBps), 10_000n);
}

export function formatUsdc(units: bigint): string {
  const whole = units / 1_000_000n;
  const frac = (units % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  const fracShown = frac.length < 2 ? frac.padEnd(2, "0") : frac;
  return `${whole}.${fracShown}`;
}

export function formatNgn(n: number): string {
  return "₦" + n.toLocaleString("en-NG", { maximumFractionDigits: 2 });
}

function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}
