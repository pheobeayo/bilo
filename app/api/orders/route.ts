import { handleError, json, limited } from "@/lib/server/http";
import { createOrder, createSchema, toPublic } from "@/lib/server/orders";
import { treasuryTokenAccount, usdcMint } from "@/lib/solana";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const block = limited(req, "orders", 10);
  if (block) return block;
  try {
    const order = await createOrder(createSchema.parse(await req.json()));
    return json({
      order: toPublic(order),
      payment: {
        mint: usdcMint().toBase58(),
        destination: treasuryTokenAccount()!.toBase58(),
        units: order.usdcUnits,
        memo: order.memo,
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
