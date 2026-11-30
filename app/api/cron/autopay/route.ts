import { json } from "@/lib/server/http";
import { runDue } from "@/lib/server/autopay";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Runs every due autopay schedule. Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET`. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return json({ error: "Unauthorized" }, 401);
  }
  const results = await runDue();
  return json({ ran: results.length, results });
}
