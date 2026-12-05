import { z } from "zod";
import type { Hex } from "viem";
import { handleError, json, limited } from "@/lib/server/http";
import { runSchedule, verifyRunNow } from "@/lib/server/autopay";
import { evmAddress, toPublic, UserError } from "@/lib/server/orders";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({
  wallet: evmAddress,
  issuedAt: z.number().int(),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
});

/** "Pay it now": the wallet owner signs a message, and the agent runs the schedule immediately. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const block = limited(req, "autopay-run", 6);
  if (block) return block;
  try {
    const { id } = await ctx.params;
    const body = schema.parse(await req.json());
    const schedule = await store.getSchedule(id);
    if (!schedule || schedule.wallet.toLowerCase() !== body.wallet.toLowerCase()) throw new UserError("Schedule not found");
    await verifyRunNow(id, body.wallet, body.issuedAt, body.signature as Hex);
    return json({ order: toPublic(await runSchedule(schedule)) });
  } catch (e) {
    return handleError(e);
  }
}
