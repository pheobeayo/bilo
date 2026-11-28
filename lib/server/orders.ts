import "server-only";
import { z } from "zod";
import { PublicKey } from "@solana/web3.js";
import { discoById, LIMITS, networkById, normalisePhone } from "../catalog";
import { ngnToUsdcUnits } from "../money";
import { orderMemo, treasuryTokenAccount, usdcMint } from "../solana";
import type { Order, PublicOrder } from "../types";
import { feeBps, getNgnPerUsdc } from "./rates";
import { store } from "./store";
import { fetchAndCheck } from "./verify";
import * as vtpass from "./vtpass";

const QUOTE_TTL_MS = 15 * 60 * 1000;

const base58 = z.string().refine((v) => {
  try {
    new PublicKey(v);
    return true;
  } catch {
    return false;
  }
}, "Invalid Solana address");

export const createSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("airtime"),
    wallet: base58,
    provider: z.string(),
    phone: z.string(),
    amountNgn: z.number().int().min(LIMITS.airtime.min).max(LIMITS.airtime.max),
  }),
  z.object({
    kind: z.literal("data"),
    wallet: base58,
    provider: z.string(),
    phone: z.string(),
    variationCode: z.string().min(1).max(80),
  }),
  z.object({
    kind: z.literal("electricity"),
    wallet: base58,
    provider: z.string(),
    phone: z.string(),
    meterNumber: z.string().regex(/^\d{6,13}$/, "Meter number should be 6–13 digits"),
    meterType: z.enum(["prepaid", "postpaid"]),
    amountNgn: z.number().int().min(LIMITS.electricity.min).max(LIMITS.electricity.max),
  }),
]);
export type CreateInput = z.infer<typeof createSchema>;

export class UserError extends Error {}

export function newOrderId() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
}

export async function createOrder(input: CreateInput): Promise<Order> {
  const phone = normalisePhone(input.phone);
  if (!phone) throw new UserError("Enter a valid Nigerian phone number");
  if (!treasuryTokenAccount()) throw new Error("NEXT_PUBLIC_TREASURY_WALLET is not configured");

  let providerName: string;
  let amountNgn: number;
  const extra: Partial<Order> = {};

  if (input.kind === "electricity") {
    const disco = discoById(input.provider);
    if (!disco) throw new UserError("Unknown electricity distributor");
    const check = await vtpass.verifyMeter(disco.id, input.meterNumber, input.meterType);
    if (!check.ok) throw new UserError(check.reason);
    providerName = disco.name;
    amountNgn = input.amountNgn;
    Object.assign(extra, {
      meterNumber: input.meterNumber,
      meterType: input.meterType,
      customerName: check.customerName,
    });
  } else {
    const net = networkById(input.provider);
    if (!net) throw new UserError("Unknown network");
    providerName = net.name;
    if (input.kind === "data") {
      // Price comes from the provider's catalogue, never from the browser.
      const { plans } = await vtpass.dataPlans(net.id);
      const plan = plans.find((p) => p.code === input.variationCode);
      if (!plan) throw new UserError("That data plan is no longer available");
      amountNgn = plan.amountNgn;
      Object.assign(extra, { variationCode: plan.code, variationName: plan.name });
    } else {
      amountNgn = input.amountNgn;
    }
  }

  const { rate } = await getNgnPerUsdc();
  const fee = feeBps();
  const id = newOrderId();
  const now = Date.now();
  const order: Order = {
    id,
    kind: input.kind,
    provider: input.provider,
    providerName,
    phone,
    amountNgn,
    rateNgnPerUsdc: rate,
    feeBps: fee,
    usdcUnits: ngnToUsdcUnits(amountNgn, rate, fee).toString(),
    wallet: input.wallet,
    memo: orderMemo(id),
    status: "awaiting_payment",
    simulated: !vtpass.vtpassConfigured(),
    createdAt: now,
    expiresAt: now + QUOTE_TTL_MS,
    updatedAt: now,
    ...extra,
  };
  await store.putOrder(order);
  return order;
}

async function save(o: Order, patch: Partial<Order>) {
  Object.assign(o, patch, { updatedAt: Date.now() });
  await store.putOrder(o);
  return o;
}

/** Verify the on-chain payment for an order, then deliver the service. Safe to call repeatedly. */
export async function submitPayment(orderId: string, signature: string): Promise<Order> {
  const order = await store.getOrder(orderId);
  if (!order) throw new UserError("Order not found");
  // "expired" is accepted too: if the user paid just after the quote lapsed, their money still moved.
  if (!["awaiting_payment", "verifying", "expired"].includes(order.status)) return refresh(order);
  if (order.signature && order.signature !== signature) throw new UserError("A different payment is already attached");
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) throw new UserError("Invalid transaction signature");

  if (!(await store.lock(order.id, 30))) return order; // another request is handling it
  try {
    if (!(await store.claimSignature(signature, order.id))) {
      throw new UserError("This transaction was already used for another order");
    }
    await save(order, { status: "verifying", signature });

    const result = await fetchAndCheck(signature, {
      wallet: order.wallet,
      memo: order.memo,
      treasuryTokenAccount: treasuryTokenAccount()!.toBase58(),
      mint: usdcMint().toBase58(),
      minUnits: BigInt(order.usdcUnits),
      notBeforeUnix: Math.floor(order.createdAt / 1000) - 60,
    });
    if (!result.ok) {
      if (result.retryable) return order; // client will poll again
      return save(order, { status: "failed", error: result.reason });
    }
    // Paid. A late payment after expiry is still honoured, because the user's money has moved.
    return deliver(order);
  } finally {
    await store.unlock(order.id);
  }
}

async function deliver(order: Order): Promise<Order> {
  // Persist the request id BEFORE calling VTPass so a retry requeries instead of paying twice.
  const requestId = order.vtpassRequestId ?? vtpass.makeRequestId();
  await save(order, { status: "delivering", vtpassRequestId: requestId, error: undefined });
  let res: vtpass.DeliveryResult;
  try {
    res = await vtpass.pay(order, requestId);
  } catch {
    return order; // network trouble: stays "delivering", refresh() will requery
  }
  return applyDelivery(order, res);
}

function applyDelivery(order: Order, res: vtpass.DeliveryResult) {
  if (res.state === "delivered") return save(order, { status: "delivered", token: res.token });
  if (res.state === "failed") {
    return save(order, { status: "failed", error: `Delivery failed (${res.reason}). Your payment is recorded; contact support for a refund.` });
  }
  return Promise.resolve(order);
}

/** Bring an order up to date: expire stale quotes, requery pending deliveries. */
export async function refresh(order: Order): Promise<Order> {
  if (order.status === "awaiting_payment" && Date.now() > order.expiresAt && !order.signature) {
    return save(order, { status: "expired" });
  }
  if (order.status === "verifying" && order.signature) {
    return submitPayment(order.id, order.signature);
  }
  if (order.status === "delivering" && order.vtpassRequestId && Date.now() - order.updatedAt > 3000) {
    if (!(await store.lock(order.id, 20))) return order;
    try {
      return await applyDelivery(order, await vtpass.requery(order.vtpassRequestId));
    } catch {
      return order;
    } finally {
      await store.unlock(order.id);
    }
  }
  return order;
}

export async function getOrder(id: string) {
  const o = await store.getOrder(id);
  return o ? refresh(o) : null;
}

export function toPublic(o: Order): PublicOrder {
  const { vtpassRequestId: _omit, ...rest } = o;
  return rest;
}
