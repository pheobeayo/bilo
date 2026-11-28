import { json } from "@/lib/server/http";
import { feeBps, getNgnPerUsdc } from "@/lib/server/rates";
import { vtpassConfigured } from "@/lib/server/vtpass";
import { treasuryWallet } from "@/lib/solana";

export const dynamic = "force-dynamic";

export async function GET() {
  const { rate, source } = await getNgnPerUsdc();
  return json({
    ngnPerUsdc: rate,
    rateSource: source,
    feeBps: feeBps(),
    simulatedDelivery: !vtpassConfigured(),
    treasuryConfigured: Boolean(treasuryWallet()),
  });
}
