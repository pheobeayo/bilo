import type { Hex } from "viem";
import { handleError, json, limited } from "@/lib/server/http";
import { paySchema, submitPayment, toPublic } from "@/lib/server/orders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const block = limited(req, "pay", 30);
  if (block) return block;
  try {
    const { id } = await ctx.params;
    const { txHash } = paySchema.parse(await req.json());
    return json({ order: toPublic(await submitPayment(id, txHash as Hex)) });
  } catch (e) {
    return handleError(e);
  }
}
