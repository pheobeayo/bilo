import type { ServiceKind } from "./catalog";

export type OrderStatus =
  | "awaiting_payment"
  | "verifying"
  | "delivering"
  | "delivered"
  | "failed"
  | "expired";

export type Order = {
  /** Short id shown to people */
  id: string;
  /** bytes32 order id used on-chain (keccak256 of `bilo:<id>`) */
  chainOrderId: `0x${string}`;
  kind: ServiceKind;
  /** Network id (airtime/data) or disco id (electricity) */
  provider: string;
  providerName: string;
  /** Phone that receives airtime/data, or the contact phone for electricity */
  phone: string;
  meterNumber?: string;
  meterType?: "prepaid" | "postpaid";
  customerName?: string;
  variationCode?: string;
  variationName?: string;
  amountNgn: number;
  rateNgnPerUsd: number;
  feeBps: number;
  /** tUSD8 base units as a decimal string (bigint is not JSON-safe) */
  units: string;
  decimals: number;
  wallet: `0x${string}`;
  /** Quote expiry (unix seconds) and the server's EIP-712 signature over it */
  quoteExpiry: number;
  quoteSignature?: `0x${string}`;
  status: OrderStatus;
  txHash?: `0x${string}`;
  /** Set when the autopay agent paid this order from a mandate */
  mandateId?: number;
  scheduleId?: string;
  vtpassRequestId?: string;
  token?: string;
  simulated?: boolean;
  error?: string;
  createdAt: number;
  expiresAt: number;
  updatedAt: number;
};

/** What the browser is allowed to see. */
export type PublicOrder = Omit<Order, "vtpassRequestId">;

/** A recurring bill the autopay agent pays from an on-chain mandate. */
export type Schedule = {
  id: string;
  wallet: `0x${string}`;
  mandateId: number;
  /** The exact bill target string whose keccak256 is stored in the mandate */
  target: string;
  kind: ServiceKind;
  provider: string;
  providerName: string;
  phone: string;
  meterNumber?: string;
  meterType?: "prepaid" | "postpaid";
  customerName?: string;
  variationCode?: string;
  variationName?: string;
  amountNgn: number;
  everyDays: number;
  nextRunAt: number;
  active: boolean;
  createdTx: `0x${string}`;
  lastRun?: { at: number; orderId?: string; ok: boolean; message: string };
  createdAt: number;
};

/** What anyone may see about a wallet's schedules: nothing beyond what is already on-chain. */
export type SchedulePreview = Pick<Schedule, "id" | "wallet" | "mandateId" | "active" | "createdTx">;
