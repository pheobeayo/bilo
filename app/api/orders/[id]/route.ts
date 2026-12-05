import { handleError, json, limited } from "@/lib/server/http";
import { getOrder, toPublic } from "@/lib/server/orders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const block = limited(req, "order-get", 120);
  if (block) return block;
  try {
    const { id } = await ctx.params;
    const order = await getOrder(id);
    return order ? json({ order: toPublic(order) }) : json({ error: "Order not found" }, 404);
  } catch (e) {
    return handleError(e);
  }
}
