import { isAddress, getAddress } from "viem";
import { handleError, json, limited } from "@/lib/server/http";
import { listPreviews, registerSchedule, registerSchema } from "@/lib/server/autopay";
import { UserError } from "@/lib/server/orders";

export const dynamic = "force-dynamic";

/** Register a schedule for a mandate the user just created on-chain. The owner signs the amount and frequency. */
export async function POST(req: Request) {
  const block = limited(req, "autopay-register", 10);
  if (block) return block;
  try {
    return json({ schedule: await registerSchedule(registerSchema.parse(await req.json())) });
  } catch (e) {
    return handleError(e);
  }
}

/** Public preview. Bill details need a signature: see ./list. */
export async function GET(req: Request) {
  const block = limited(req, "autopay-list", 60);
  if (block) return block;
  try {
    const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
    if (!isAddress(wallet)) throw new UserError("Invalid wallet address");
    return json({ schedules: await listPreviews(getAddress(wallet)) });
  } catch (e) {
    return handleError(e);
  }
}
