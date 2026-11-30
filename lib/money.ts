// Integer-safe money helpers. Token amounts that go on-chain are bigint base units; no float maths.
// tUSD8 is a dollar stablecoin, so naira are converted with the live USD/NGN rate.

/** Convert a naira amount to token base units, rounding UP so the treasury is never short. */
export function ngnToUnits(ngn: number, ngnPerUsd: number, feeBps = 0, decimals = 6): bigint {
  if (!Number.isFinite(ngn) || ngn <= 0) throw new Error("Invalid naira amount");
  if (!Number.isFinite(ngnPerUsd) || ngnPerUsd <= 0) throw new Error("Invalid rate");
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error("Invalid decimals");
  const ngnMicro = BigInt(Math.round(ngn * 1_000_000));
  const rateMicro = BigInt(Math.round(ngnPerUsd * 1_000_000));
  const base = ceilDiv(ngnMicro * 10n ** BigInt(decimals), rateMicro);
  return ceilDiv(base * BigInt(10_000 + feeBps), 10_000n);
}

/** Human-readable token amount, e.g. 1_010_000n with 6 decimals -> "1.01". */
export function formatUnitsShort(units: bigint, decimals = 6, maxFraction = 6): string {
  const scale = 10n ** BigInt(decimals);
  const whole = units / scale;
  let frac = (units % scale).toString().padStart(decimals, "0").slice(0, maxFraction).replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `${whole.toLocaleString("en-US")}.${frac}`;
}

export function formatNgn(n: number): string {
  return "₦" + n.toLocaleString("en-NG", { maximumFractionDigits: 2 });
}

function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}
