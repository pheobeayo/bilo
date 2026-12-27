import "server-only";
import { z } from "zod";
import { verifyMessage, type Address, type Hex } from "viem";
import { LIMITS } from "../catalog";
import { registerMessage, runNowMessage, viewMessage } from "../autopay-message";
import { TUSD8_DECIMALS } from "../chain";
import { chainOrderId, targetHash, targetString } from "../target";
import type { Order, Schedule, SchedulePreview } from "../types";
import {
  chargeMandate,
  checkMandateCreated,
  contractAddress,
  explainRevert,
  publicClient,
  readMandate,
} from "./evm";
import { evmAddress, newOrderId, priceInUnits, resolveBill, submitPayment, UserError } from "./orders";
import { store } from "./store";
import { vtpassConfigured } from "./vtpass";

// The autopay agent. Users create an on-chain mandate (target-locked, capped, expiring, revocable);
// the agent pays the bill on schedule by calling BiloPay.charge, and can never exceed those limits.

const DAY = 24 * 60 * 60 * 1000;
const ACTION_WINDOW_MS = 5 * 60 * 1000;
const VIEW_WINDOW_MS = 60 * 60 * 1000;

/** Proof that the caller controls the wallet: a recent signed message. */
export const walletProof = {
  issuedAt: z.number().int(),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
};

const billFields = {
  provider: z.string(),
  phone: z.string(),
  meterNumber: z.string().regex(/^\d{6,13}$/).optional(),
  meterType: z.enum(["prepaid", "postpaid"]).optional(),
  variationCode: z.string().max(80).optional(),
  amountNgn: z.number().int().positive().optional(),
};

export const registerSchema = z.object({
  wallet: evmAddress,
  mandateId: z.number().int().positive(),
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  kind: z.enum(["airtime", "data", "electricity"]),
  everyDays: z.number().int().min(1).max(31),
  ...billFields,
  ...walletProof,
});
type RegisterInput = z.infer<typeof registerSchema>;

export const viewSchema = z.object({ wallet: evmAddress, ...walletProof });

async function requireSignature(wallet: Address, message: string, issuedAt: number, signature: Hex, windowMs: number) {
  checkIssuedAt(issuedAt, windowMs);
  const ok = await verifyMessage({ address: wallet, message, signature }).catch(() => false);
  if (!ok) throw new UserError("Signature does not match this wallet");
}

function checkIssuedAt(issuedAt: number, windowMs: number) {
  const age = Date.now() - issuedAt;
  // Allow a little clock drift, but never let a future timestamp stretch the window.
  if (age > windowMs || age < -ACTION_WINDOW_MS) throw new UserError("That request is too old, try again");
}

/** Resolve the bill the schedule will pay and the exact target string the mandate must lock to. */
export async function prepareTarget(input: Omit<RegisterInput, "wallet" | "mandateId" | "txHash" | "issuedAt" | "signature">) {
  let bill;
  if (input.kind === "airtime") {
    const amountNgn = input.amountNgn ?? 0;
    if (amountNgn < LIMITS.airtime.min || amountNgn > LIMITS.airtime.max) throw new UserError("Choose an airtime amount between ₦50 and ₦10,000");
    bill = await resolveBill({ kind: "airtime", provider: input.provider, phone: input.phone, amountNgn });
  } else if (input.kind === "data") {
    if (!input.variationCode) throw new UserError("Choose a data bundle");
    bill = await resolveBill({ kind: "data", provider: input.provider, phone: input.phone, variationCode: input.variationCode });
  } else {
    const amountNgn = input.amountNgn ?? 0;
    if (!input.meterNumber || !input.meterType) throw new UserError("Enter the meter details");
    if (amountNgn < LIMITS.electricity.min || amountNgn > LIMITS.electricity.max) throw new UserError("Choose an amount between ₦1,000 and ₦100,000");
    bill = await resolveBill({
      kind: "electricity",
      provider: input.provider,
      phone: input.phone,
      meterNumber: input.meterNumber,
      meterType: input.meterType,
      amountNgn,
    });
  }
  const target = targetString({ ...input, phone: bill.phone, variationCode: bill.extra.variationCode ?? input.variationCode });
  return { bill, target, hash: targetHash(target) };
}

export async function registerSchedule(input: RegisterInput): Promise<Schedule> {
  checkIssuedAt(input.issuedAt, ACTION_WINDOW_MS);
  const { bill, target, hash } = await prepareTarget(input);

  // The mandate fixes the bill and the caps, but not the amount or how often. Only the owner may set those.
  const terms = { mandateId: input.mandateId, target, amountNgn: bill.amountNgn, everyDays: input.everyDays };
  await requireSignature(input.wallet, registerMessage(terms, input.issuedAt), input.issuedAt, input.signature as Hex, ACTION_WINDOW_MS);

  // The mandate must exist on-chain, belong to this wallet, and be locked to exactly this bill.
  const receipt = await publicClient()
    .getTransactionReceipt({ hash: input.txHash as Hex })
    .catch(() => null);
  const created = checkMandateCreated(receipt, {
    contract: contractAddress(),
    user: input.wallet,
    id: BigInt(input.mandateId),
    target: hash,
  });
  if (!created.ok) throw new UserError(created.reason);

  const id = `${input.wallet.toLowerCase()}-${input.mandateId}`;
  if (!(await store.lock(`schedule:${id}`, 120))) throw new UserError("This autopay is already running");
  try {
    return await saveSchedule(id, input, bill, target);
  } finally {
    await store.unlock(`schedule:${id}`);
  }
}

async function saveSchedule(
  id: string,
  input: RegisterInput,
  bill: Awaited<ReturnType<typeof prepareTarget>>["bill"],
  target: string,
): Promise<Schedule> {
  const existing = await store.getSchedule(id);
  const now = Date.now();
  const schedule: Schedule = {
    id,
    wallet: input.wallet,
    mandateId: input.mandateId,
    target,
    kind: input.kind,
    provider: input.provider,
    providerName: bill.providerName,
    phone: bill.phone,
    meterNumber: bill.extra.meterNumber,
    meterType: bill.extra.meterType,
    customerName: bill.extra.customerName,
    variationCode: bill.extra.variationCode,
    variationName: bill.extra.variationName,
    amountNgn: bill.amountNgn,
    everyDays: input.everyDays,
    // The first top-up goes out on the next agent run. Registering again never brings a payment forward.
    nextRunAt: existing?.nextRunAt ?? now,
    active: existing?.active ?? true,
    createdTx: input.txHash as Hex,
    lastRun: existing?.lastRun,
    createdAt: existing?.createdAt ?? now,
  };
  await store.putSchedule(schedule);
  return schedule;
}

export async function listSchedules(wallet: Address) {
  const ids = await store.scheduleIds(wallet);
  const out: Schedule[] = [];
  for (const id of ids) {
    let s = await store.getSchedule(id);
    if (!s) continue;
    // The chain is the source of truth: a revoked or expired mandate switches the schedule off.
    if (s.active) {
      const m = await readMandate(s.wallet, BigInt(s.mandateId)).catch(() => null);
      if (m && (!m.active || Number(m.expiry) * 1000 < Date.now())) {
        s = { ...s, active: false };
        await store.putSchedule(s);
      }
    }
    out.push(s);
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/** Without a signature, callers only learn what the chain already shows. */
export async function listPreviews(wallet: Address): Promise<SchedulePreview[]> {
  return (await listSchedules(wallet)).map(({ id, wallet, mandateId, active, createdTx }) => ({ id, wallet, mandateId, active, createdTx }));
}

export async function listOwnSchedules(input: z.infer<typeof viewSchema>): Promise<Schedule[]> {
  await requireSignature(input.wallet, viewMessage(input.wallet, input.issuedAt), input.issuedAt, input.signature as Hex, VIEW_WINDOW_MS);
  return listSchedules(input.wallet);
}

export async function verifyRunNow(scheduleId: string, wallet: Address, issuedAt: number, signature: Hex) {
  await requireSignature(wallet, runNowMessage(scheduleId, issuedAt), issuedAt, signature, ACTION_WINDOW_MS);
  // One signature pays once, so a repeated or replayed request can't charge again.
  if (!(await store.claimSignature(`run:${scheduleId}:${issuedAt}`, crypto.randomUUID()))) {
    throw new UserError("That request was already used. Check the last run before trying again");
  }
}

/** Pay one schedule now. Returns the resulting order (or throws a readable UserError). */
export async function runSchedule(s: Schedule): Promise<Order> {
  if (!s.active) throw new UserError("Autopay is off for this bill");
  if (!(await store.lock(`schedule:${s.id}`, 120))) throw new UserError("This autopay is already running");

  try {
    s = (await store.getSchedule(s.id)) ?? s; // it may have changed while we waited for the lock
    // Refuse to pay anything other than the target the user locked on-chain.
    const m = await readMandate(s.wallet, BigInt(s.mandateId));
    if (m.target.toLowerCase() !== targetHash(s.target).toLowerCase()) throw new UserError("Mandate target mismatch");
    if (!m.active) {
      await store.putSchedule({ ...s, active: false });
      throw new UserError("Autopay was switched off for this bill");
    }

    const { rate, fee, units } = await priceInUnits(s.amountNgn);
    const id = newOrderId();
    const now = Date.now();
    const order: Order = {
      id,
      chainOrderId: chainOrderId(id),
      kind: s.kind,
      provider: s.provider,
      providerName: s.providerName,
      phone: s.phone,
      meterNumber: s.meterNumber,
      meterType: s.meterType,
      customerName: s.customerName,
      variationCode: s.variationCode,
      variationName: s.variationName,
      amountNgn: s.amountNgn,
      rateNgnPerUsd: rate,
      feeBps: fee,
      units: units.toString(),
      decimals: TUSD8_DECIMALS,
      wallet: s.wallet,
      quoteExpiry: Math.floor(now / 1000),
      status: "awaiting_payment",
      mandateId: s.mandateId,
      scheduleId: s.id,
      simulated: !vtpassConfigured(),
      createdAt: now,
      expiresAt: now + 15 * 60 * 1000,
      updatedAt: now,
    };
    await store.putOrder(order);

    let hash: Hex;
    try {
      hash = await chargeMandate(s.wallet, BigInt(s.mandateId), order.chainOrderId, units);
    } catch (e) {
      console.error("[autopay] charge failed", { schedule: s.id, mandateId: s.mandateId, units: units.toString() }, e);
      const message = explainRevert(e);
      await store.putOrder({ ...order, status: "failed", error: message, updatedAt: Date.now() });
      await store.putSchedule({ ...s, lastRun: { at: Date.now(), orderId: id, ok: false, message }, nextRunAt: Date.now() + DAY });
      throw new UserError(message);
    }

    await publicClient().waitForTransactionReceipt({ hash, timeout: 60_000 }).catch(() => null);
    const result = await submitPayment(order.id, hash);
    await store.putSchedule({
      ...s,
      nextRunAt: Date.now() + s.everyDays * DAY,
      lastRun: { at: Date.now(), orderId: id, ok: result.status !== "failed", message: result.error ?? "Paid by the autopay agent" },
    });
    // If the charge is still confirming, the order stays "verifying" and the tracker finishes it.
    return result;
  } finally {
    await store.unlock(`schedule:${s.id}`);
  }
}

/** Run every schedule that is due. Called by the cron route. */
export async function runDue(now = Date.now()) {
  const ids = await store.scheduleIds();
  const results: { id: string; ok: boolean; message: string }[] = [];
  for (const id of ids) {
    const s = await store.getSchedule(id);
    if (!s || !s.active || s.nextRunAt > now) continue;
    try {
      const o = await runSchedule(s);
      results.push({ id, ok: o.status !== "failed", message: o.status });
    } catch (e) {
      results.push({ id, ok: false, message: (e as Error).message });
    }
  }
  return results;
}
