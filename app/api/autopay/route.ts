import { isAddress, getAddress } from "viem";
import { handleError, json, limited } from "@/lib/server/http";
import { listSchedules, registerSchedule, registerSchema } from "@/lib/server/autopay";
import { UserError } from "@/lib/server/orders";

export const dynamic = "force-dynamic";

/** Register a schedule for a mandate the user just created on-chain. */
export async function POST(req: Request) {
  const block = limited(req, "autopay-register", 10);
  if (block) return block;
  try {
    return json({ schedule: await registerSchedule(registerSchema.parse(await req.json())) });
  } catch (e) {
    return handleError(e);
  }
}

export async function GET(req: Request) {
  const block = limited(req, "autopay-list", 60);
  if (block) return block;
  try {
    const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
    if (!isAddress(wallet)) throw new UserError("Invalid wallet address");
    return json({ schedules: await listSchedules(getAddress(wallet)) });
  } catch (e) {
    return handleError(e);
  }
}
