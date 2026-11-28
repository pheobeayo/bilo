import { z } from "zod";
import { discoById } from "@/lib/catalog";
import { handleError, json, limited } from "@/lib/server/http";
import { UserError } from "@/lib/server/orders";
import { verifyMeter } from "@/lib/server/vtpass";

export const dynamic = "force-dynamic";

const schema = z.object({
  disco: z.string(),
  meterNumber: z.string().regex(/^\d{6,13}$/, "Meter number should be 6–13 digits"),
  meterType: z.enum(["prepaid", "postpaid"]),
});

export async function POST(req: Request) {
  const block = limited(req, "meter", 20);
  if (block) return block;
  try {
    const body = schema.parse(await req.json());
    if (!discoById(body.disco)) throw new UserError("Unknown electricity distributor");
    return json(await verifyMeter(body.disco, body.meterNumber, body.meterType));
  } catch (e) {
    return handleError(e);
  }
}
