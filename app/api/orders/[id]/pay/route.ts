import { z } from "zod";
import { handleError, json, limited } from "@/lib/server/http";
import { submitPayment, toPublic } from "@/lib/server/orders";

export const dynamic = "force-dynamic";

const schema = z.object({ signature: z.string().min(64).max(90) });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const block = limited(req, "pay", 30);
  if (block) return block;
  try {
    const { id } = await ctx.params;
    const { signature } = schema.parse(await req.json());
    return json({ order: toPublic(await submitPayment(id, signature)) });
  } catch (e) {
    return handleError(e);
  }
}
