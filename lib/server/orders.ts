import "server-only";
import { z } from "zod";
import { getAddress, isAddress, type Hex } from "viem";
import { discoById, LIMITS, networkById, normalisePhone } from "../catalog";
import { ngnToUnits } from "../money";
import { TUSD8_DECIMALS } from "../chain";
import { chainOrderId } from "../target";
import type { Order, PublicOrder } from "../types";
import { contractAddress, fetchAndCheck, signQuote } from "./evm";
import { feeBps, getNgnPerUsd } from "./rates";
import { store } from "./store";
import * as vtpass from "./vtpass";

const QUOTE_TTL_MS = 15 * 60 * 1000;

export const evmAddress = z
  .string()
  .refine((v) => isAddress(v), "Invalid wallet address")
  .transform((v) => getAddress(v));

export const createSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("airtime"),
    wallet: evmAddress,
    provider: z.string(),
    phone: z.string(),
    amountNgn: z.number().int().min(LIMITS.airtime.min).max(LIMITS.airtime.max),
  }),
  z.object({
    kind: z.literal("data"),
    wallet: evmAddress,
    provider: z.string(),
    phone: z.string(),
    variationCode: z.string().min(1).max(80),
  }),
  z.object({
    kind: z.literal("electricity"),
    wallet: evmAddress,
    provider: z.string(),
    phone: z.string(),
    meterNumber: z.string().regex(/^\d{6,13}$/, "Meter number should be 6–13 digits"),
    meterType: z.enum(["prepaid", "postpaid"]),
    amountNgn: z.number().int().min(LIMITS.electricity.min).max(LIMITS.electricity.max),
  }),
]);
export type CreateInput = z.infer<typeof createSchema>;
type BillInput = CreateInput extends infer T ? (T extends unknown ? Omit<T, "wallet"> : never) : never;

export const paySchema = z.object({ txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "Invalid transaction hash") });

export class UserError extends Error {}

export function newOrderId() {
  // Knowing an id is enough to read its order, and its hash is public on-chain, so it must be too long to guess.
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(bytes, (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
}

type BillExtra = Partial<Pick<Order, "meterNumber" | "meterType" | "customerName" | "variationCode" | "variationName">>;

/** Validate a bill and resolve its price and provider details. Shared by one-off and autopay orders. */
export async function resolveBill(
  input: BillInput,
): Promise<{ phone: string; providerName: string; amountNgn: number; extra: BillExtra }> {
  const phone = normalisePhone(input.phone);
  if (!phone) throw new UserError("Enter a valid Nigerian phone number");

  if (input.kind === "electricity") {
    const disco = discoById(input.provider);
    if (!disco) throw new UserError("Unknown electricity distributor");
    const check = await vtpass.verifyMeter(disco.id, input.meterNumber, input.meterType);
    if (!check.ok) throw new UserError(check.reason);
    return {
      phone,
      providerName: disco.name,
      amountNgn: input.amountNgn,
      extra: { meterNumber: input.meterNumber, meterType: input.meterType, customerName: check.customerName },
    };
  }
  const net = networkById(input.provider);
  if (!net) throw new UserError("Unknown network");
  if (input.kind === "data") {
    // Price comes from the provider's catalogue, never from the browser.
    const { plans } = await vtpass.dataPlans(net.id);
    const plan = plans.find((p) => p.code === input.variationCode);
    if (!plan) throw new UserError("That data plan is no longer available");
    return { phone, providerName: net.name, amountNgn: plan.amountNgn, extra: { variationCode: plan.code, variationName: plan.name } };
  }
  return { phone, providerName: net.name, amountNgn: input.amountNgn, extra: {} };
}

export async function priceInUnits(amountNgn: number) {
  const { rate } = await getNgnPerUsd();
  const fee = feeBps();
  return { rate, fee, units: ngnToUnits(amountNgn, rate, fee, TUSD8_DECIMALS) };
}

export async function createOrder(input: CreateInput): Promise<Order> {
  const { wallet, ...billInput } = input;
  const bill = await resolveBill(billInput as BillInput);
  const { rate, fee, units } = await priceInUnits(bill.amountNgn);

  const id = newOrderId();
  const now = Date.now();
  const expiresAt = now + QUOTE_TTL_MS;
  const order: Order = {
    id,
    chainOrderId: chainOrderId(id),
    kind: input.kind,
    provider: input.provider,
    providerName: bill.providerName,
    phone: bill.phone,
    amountNgn: bill.amountNgn,
    rateNgnPerUsd: rate,
    feeBps: fee,
    units: units.toString(),
    decimals: TUSD8_DECIMALS,
    wallet,
    quoteExpiry: Math.floor(expiresAt / 1000),
    status: "awaiting_payment",
    simulated: !vtpass.vtpassConfigured(),
    createdAt: now,
    expiresAt,
    updatedAt: now,
    ...bill.extra,
  };
  order.quoteSignature = await signQuote({
    orderId: order.chainOrderId,
    payer: order.wallet,
    amount: units,
    expiry: BigInt(order.quoteExpiry),
  });
  await store.putOrder(order);
  return order;
}

async function save(o: Order, patch: Partial<Order>) {
  Object.assign(o, patch, { updatedAt: Date.now() });
  await store.putOrder(o);
  return o;
}

/** Verify an on-chain payment for an order, then deliver the bill. Safe to call repeatedly. */
export async function submitPayment(orderId: string, hash: Hex): Promise<Order> {
  const order = await store.getOrder(orderId);
  if (!order) throw new UserError("Order not found");
  // "expired" is accepted: the contract itself enforces the quote expiry, so a mined payment is valid.
  if (!["awaiting_payment", "verifying", "expired"].includes(order.status)) return refresh(order);
  if (order.txHash && order.txHash.toLowerCase() !== hash.toLowerCase()) {
    throw new UserError("A different payment is already attached to this order");
  }

  if (!(await store.lock(order.id, 30))) return order; // another request is handling it
  try {
    if (!(await store.claimSignature(hash.toLowerCase(), order.id))) {
      throw new UserError("This transaction was already used for another order");
    }
    await save(order, { status: "verifying", txHash: hash });

    const result = await fetchAndCheck(hash, {
      contract: contractAddress(),
      orderId: order.chainOrderId,
      payer: order.wallet,
      minUnits: BigInt(order.units),
      mandateId: order.mandateId !== undefined ? BigInt(order.mandateId) : undefined,
    });
    if (!result.ok) {
      if (result.retryable) return order; // the tracker polls again
      return save(order, { status: "failed", error: result.reason });
    }
    return await deliverUnlocked(order);
  } finally {
    await store.unlock(order.id);
  }
}

async function deliverUnlocked(order: Order): Promise<Order> {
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
    return save(order, {
      status: "failed",
      error: `Delivery failed (${res.reason}). Your payment is recorded on-chain; contact support for a refund.`,
    });
  }
  return Promise.resolve(order);
}

/** Bring an order up to date: expire stale quotes, re-check pending payments, requery deliveries. */
export async function refresh(order: Order): Promise<Order> {
  if (order.status === "awaiting_payment" && Date.now() > order.expiresAt && !order.txHash) {
    return save(order, { status: "expired" });
  }
  if (order.status === "verifying" && order.txHash) {
    return submitPayment(order.id, order.txHash);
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
