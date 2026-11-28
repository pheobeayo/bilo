import { handleError, json, limited } from "@/lib/server/http";
import { dataPlans } from "@/lib/server/vtpass";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const block = limited(req, "plans", 60);
  if (block) return block;
  try {
    const network = new URL(req.url).searchParams.get("network") ?? "";
    return json(await dataPlans(network));
  } catch (e) {
    return handleError(e);
  }
}
