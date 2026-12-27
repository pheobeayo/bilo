import { handleError, json, limited } from "@/lib/server/http";
import { listOwnSchedules, viewSchema } from "@/lib/server/autopay";

export const dynamic = "force-dynamic";

/** A wallet's schedules with full bill details, for the wallet owner only. */
export async function POST(req: Request) {
  const block = limited(req, "autopay-list", 60);
  if (block) return block;
  try {
    return json({ schedules: await listOwnSchedules(viewSchema.parse(await req.json())) });
  } catch (e) {
    return handleError(e);
  }
}
