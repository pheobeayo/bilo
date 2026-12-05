import { json } from "@/lib/server/http";
import { feeBps, getNgnPerUsd } from "@/lib/server/rates";
import { vtpassConfigured, vtpassMode } from "@/lib/server/vtpass";
import { configured } from "@/lib/chain";
import { persistentStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const { rate, source } = await getNgnPerUsd();
  return json({
    ngnPerUsd: rate,
    rateSource: source,
    feeBps: feeBps(),
    simulatedDelivery: !vtpassConfigured(),
    deliveryMode: vtpassMode(),
    contractsConfigured: configured,
    autopayAgentConfigured: Boolean(process.env.BILO_AGENT_KEY),
    persistentStore,
  });
}
