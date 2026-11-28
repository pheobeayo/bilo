import type { ServiceKind } from "./catalog";

export type OrderStatus =
  | "awaiting_payment"
  | "verifying"
  | "delivering"
  | "delivered"
  | "failed"
  | "expired";

export type Order = {
  id: string;
  kind: ServiceKind;
  /** Network id (airtime/data) or disco id (electricity) */
  provider: string;
  providerName: string;
  /** Phone that receives airtime/data, or the contact phone for electricity */
  phone: string;
  /** Meter number for electricity */
  meterNumber?: string;
  meterType?: "prepaid" | "postpaid";
  customerName?: string;
  variationCode?: string;
  variationName?: string;
  amountNgn: number;
  rateNgnPerUsdc: number;
  feeBps: number;
  /** USDC base units as a decimal string (bigint is not JSON-safe) */
  usdcUnits: string;
  wallet: string;
  memo: string;
  status: OrderStatus;
  signature?: string;
  vtpassRequestId?: string;
  /** Electricity token, or VTPass receipt text */
  token?: string;
  simulated?: boolean;
  error?: string;
  createdAt: number;
  expiresAt: number;
  updatedAt: number;
};

/** What the browser is allowed to see. */
export type PublicOrder = Omit<Order, "vtpassRequestId">;
