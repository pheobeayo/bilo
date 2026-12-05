import "server-only";
import type { Order } from "../types";
import { networkById } from "../catalog";

// VTPass client (https://www.vtpass.com/documentation). Sandbox by default.
// With no keys configured, Bilo runs in simulated delivery mode so the demo still works end to end.

export type Variation = { code: string; name: string; amountNgn: number };
export type DeliveryResult =
  | { state: "delivered"; token?: string; simulated?: boolean }
  | { state: "pending" }
  | { state: "failed"; reason: string };

const BASE = () => (process.env.VTPASS_BASE_URL || "https://sandbox.vtpass.com/api").replace(/\/$/, "");

export function vtpassConfigured() {
  return Boolean(process.env.VTPASS_API_KEY && process.env.VTPASS_SECRET_KEY && process.env.VTPASS_PUBLIC_KEY);
}

/** "simulated" (no keys), "sandbox" (sandbox.vtpass.com) or "live". */
export function vtpassMode(): "simulated" | "sandbox" | "live" {
  if (!vtpassConfigured()) return "simulated";
  return /sandbox\./i.test(BASE()) ? "sandbox" : "live";
}

/** Thrown when VTPass doesn't answer in time or answers with something that isn't JSON. */
export class VtpassUnavailable extends Error {}

async function call<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE()}${path}`, { ...init, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new VtpassUnavailable(`VTPass did not respond (${(e as Error).name})`);
  }
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new VtpassUnavailable(`VTPass returned an unexpected response (HTTP ${res.status})`);
  }
}

function getHeaders() {
  return { "api-key": process.env.VTPASS_API_KEY!, "public-key": process.env.VTPASS_PUBLIC_KEY! };
}
function postHeaders() {
  return {
    "api-key": process.env.VTPASS_API_KEY!,
    "secret-key": process.env.VTPASS_SECRET_KEY!,
    "Content-Type": "application/json",
  };
}

/** VTPass wants request_id to start with YYYYMMDDHHmm in Africa/Lagos time. */
export function makeRequestId(now = new Date(), rand = randomSuffix()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}${get("month")}${get("day")}${get("hour")}${get("minute")}${rand}`;
}

function randomSuffix() {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join("");
}

const FALLBACK_PLANS: Variation[] = [
  { code: "demo-500mb", name: "500MB – 1 day", amountNgn: 350 },
  { code: "demo-1gb", name: "1GB – 7 days", amountNgn: 800 },
  { code: "demo-2gb", name: "2GB – 30 days", amountNgn: 1500 },
  { code: "demo-5gb", name: "5GB – 30 days", amountNgn: 3500 },
  { code: "demo-10gb", name: "10GB – 30 days", amountNgn: 6000 },
];

const planCache = new Map<string, { at: number; plans: Variation[] }>();

export async function dataPlans(networkId: string): Promise<{ plans: Variation[]; simulated: boolean }> {
  const net = networkById(networkId);
  if (!net) throw new Error("Unknown network");
  if (!vtpassConfigured()) return { plans: FALLBACK_PLANS, simulated: true };

  const hit = planCache.get(net.dataServiceId);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return { plans: hit.plans, simulated: false };

  const body = await call<{ content?: { variations?: RawVariation[]; varations?: RawVariation[] } }>(
    `/service-variations?serviceID=${encodeURIComponent(net.dataServiceId)}`,
    { headers: getHeaders() },
    15_000,
  );
  const raw = body.content?.variations ?? body.content?.varations ?? [];
  const plans = raw
    .map((v) => ({ code: v.variation_code, name: v.name, amountNgn: Number(v.variation_amount) }))
    .filter((p) => p.code && Number.isFinite(p.amountNgn) && p.amountNgn > 0)
    .sort((a, b) => a.amountNgn - b.amountNgn);
  planCache.set(net.dataServiceId, { at: Date.now(), plans });
  return { plans, simulated: false };
}
type RawVariation = { variation_code: string; name: string; variation_amount: string };

export async function verifyMeter(
  discoId: string,
  meterNumber: string,
  type: "prepaid" | "postpaid",
): Promise<{ ok: true; customerName: string; address?: string } | { ok: false; reason: string }> {
  if (!vtpassConfigured()) return { ok: true, customerName: "DEMO CUSTOMER", address: "Simulated mode" };
  let body: {
    code?: string;
    content?: { Customer_Name?: string; Address?: string; error?: string; WrongBillersCode?: boolean };
  };
  try {
    body = await call(
      "/merchant-verify",
      { method: "POST", headers: postHeaders(), body: JSON.stringify({ billersCode: meterNumber, serviceID: discoId, type }) },
      15_000,
    );
  } catch {
    return { ok: false, reason: "Couldn't reach the electricity company to check this meter. Please try again." };
  }
  const c = body.content;
  if (body.code === "000" && c?.Customer_Name && !c.WrongBillersCode && !c.error) {
    return { ok: true, customerName: c.Customer_Name, address: c.Address };
  }
  return { ok: false, reason: c?.error || "Meter number could not be verified" };
}

export function payloadFor(order: Order, requestId: string): Record<string, string | number> {
  if (order.kind === "electricity") {
    return {
      request_id: requestId,
      serviceID: order.provider,
      billersCode: order.meterNumber!,
      variation_code: order.meterType!,
      amount: order.amountNgn,
      phone: order.phone,
    };
  }
  const net = networkById(order.provider)!;
  if (order.kind === "data") {
    return {
      request_id: requestId,
      serviceID: net.dataServiceId,
      billersCode: order.phone,
      variation_code: order.variationCode!,
      amount: order.amountNgn,
      phone: order.phone,
    };
  }
  return { request_id: requestId, serviceID: net.airtimeServiceId, amount: order.amountNgn, phone: order.phone };
}

type PayResponse = {
  code?: string;
  response_description?: string;
  content?: { transactions?: { status?: string; extras?: unknown } };
  purchased_code?: string;
  token?: string;
  mainToken?: string;
};

/** Pull an electricity token out of whichever field VTPass used. Requery responses put it in extras. */
export function extractToken(body: PayResponse): string | undefined {
  const extras = body.content?.transactions?.extras;
  const fromExtras =
    typeof extras === "string"
      ? extras
      : extras && typeof extras === "object"
        ? ((extras as Record<string, unknown>).token ?? (extras as Record<string, unknown>).mainToken ?? (extras as Record<string, unknown>).purchased_code)
        : undefined;
  const raw = body.mainToken || body.token || body.purchased_code || (fromExtras ? String(fromExtras) : undefined);
  if (!raw) return undefined;
  const cleaned = String(raw).replace(/^\s*token\s*:\s*/i, "").trim();
  return /\d{4}/.test(cleaned) ? cleaned : undefined;
}

export function interpret(body: PayResponse): DeliveryResult {
  const status = body.content?.transactions?.status?.toLowerCase();
  if (body.code === "000" && status === "delivered") {
    return { state: "delivered", token: extractToken(body) };
  }
  if (body.code === "099" || (body.code === "000" && (status === "pending" || status === "initiated"))) {
    return { state: "pending" };
  }
  if (status === "failed" || (body.code && body.code !== "000")) {
    return { state: "failed", reason: body.response_description || `VTPass code ${body.code}` };
  }
  return { state: "pending" };
}

export async function pay(order: Order, requestId: string): Promise<DeliveryResult> {
  if (!vtpassConfigured()) return simulate(order);
  try {
    const body = await call<PayResponse>(
      "/pay",
      { method: "POST", headers: postHeaders(), body: JSON.stringify(payloadFor(order, requestId)) },
      25_000,
    );
    return interpret(body);
  } catch (e) {
    // We don't know if VTPass processed it. Never pay again: stay pending and requery the same request_id.
    if (e instanceof VtpassUnavailable) return { state: "pending" };
    throw e;
  }
}

export async function requery(requestId: string): Promise<DeliveryResult> {
  if (!vtpassConfigured()) return { state: "pending" };
  try {
    return interpret(
      await call<PayResponse>("/requery", { method: "POST", headers: postHeaders(), body: JSON.stringify({ request_id: requestId }) }, 15_000),
    );
  } catch (e) {
    if (e instanceof VtpassUnavailable) return { state: "pending" };
    throw e;
  }
}

function simulate(order: Order): DeliveryResult {
  if (order.kind !== "electricity") return { state: "delivered", simulated: true };
  // 20-digit token derived from the order id, grouped like a real STS token.
  let h = 0n;
  for (const ch of order.id) h = (h * 131n + BigInt(ch.charCodeAt(0))) % 10n ** 20n;
  const digits = h.toString().padStart(20, "7");
  return { state: "delivered", simulated: true, token: digits.match(/.{4}/g)!.join("-") };
}
