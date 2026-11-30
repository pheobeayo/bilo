import { z } from "zod";
import { handleError, json, limited } from "@/lib/server/http";
import { prepareTarget } from "@/lib/server/autopay";
import { priceInUnits } from "@/lib/server/orders";
import { TUSD8_DECIMALS } from "@/lib/chain";

export const dynamic = "force-dynamic";

const schema = z.object({
  kind: z.enum(["airtime", "data", "electricity"]),
  provider: z.string(),
  phone: z.string(),
  meterNumber: z.string().regex(/^\d{6,13}$/).optional(),
  meterType: z.enum(["prepaid", "postpaid"]).optional(),
  variationCode: z.string().max(80).optional(),
  amountNgn: z.number().int().positive().optional(),
  everyDays: z.number().int().min(1).max(31),
});

// Head-room so a small naira/dollar move doesn't make a scheduled top-up bounce off the cap.
const FX_BUFFER_BPS = 1_000n; // 10%

/** Works out the exact target to lock the mandate to, and sensible caps for it. */
export async function POST(req: Request) {
  const block = limited(req, "autopay-prepare", 20);
  if (block) return block;
  try {
    const input = schema.parse(await req.json());
    const { bill, target, hash } = await prepareTarget(input);
    const { units, rate } = await priceInUnits(bill.amountNgn);
    const maxPerCharge = (units * (10_000n + FX_BUFFER_BPS)) / 10_000n;
    const chargesPerPeriod = BigInt(Math.max(1, Math.ceil(30 / input.everyDays)));
    return json({
      target,
      targetHash: hash,
      providerName: bill.providerName,
      phone: bill.phone,
      amountNgn: bill.amountNgn,
      variationName: bill.extra.variationName,
      customerName: bill.extra.customerName,
      rateNgnPerUsd: rate,
      decimals: TUSD8_DECIMALS,
      unitsPerCharge: units.toString(),
      maxPerCharge: maxPerCharge.toString(),
      periodCap: (maxPerCharge * chargesPerPeriod).toString(),
      periodSeconds: 30 * 24 * 60 * 60,
      chargesPerPeriod: Number(chargesPerPeriod),
    });
  } catch (e) {
    return handleError(e);
  }
}
