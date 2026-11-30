import { handleError, json, limited } from "@/lib/server/http";
import { createOrder, createSchema, toPublic } from "@/lib/server/orders";
import { BILO_PAY_ADDRESS, TUSD8_ADDRESS } from "@/lib/chain";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const block = limited(req, "orders", 10);
  if (block) return block;
  try {
    const order = await createOrder(createSchema.parse(await req.json()));
    return json({
      order: toPublic(order),
      // Everything the wallet needs to call BiloPay.pay(quote, signature).
      payment: {
        contract: BILO_PAY_ADDRESS,
        token: TUSD8_ADDRESS,
        quote: { orderId: order.chainOrderId, payer: order.wallet, amount: order.units, expiry: order.quoteExpiry },
        signature: order.quoteSignature,
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
