import { json } from "@/lib/server/http";
import { feeBps, getNgnPerUsd } from "@/lib/server/rates";
import { vtpassConfigured, vtpassMode } from "@/lib/server/vtpass";
import { configured } from "@/lib/chain";
import { persistentStore } from "@/lib/server/store";
import { keyStatus } from "@/lib/server/evm";

export const dynamic = "force-dynamic";

export async function GET() {
  const { rate, source } = await getNgnPerUsd();
  const agent = keyStatus("BILO_AGENT_KEY");
  return json({
    ngnPerUsd: rate,
    rateSource: source,
    feeBps: feeBps(),
    simulatedDelivery: !vtpassConfigured(),
    deliveryMode: vtpassMode(),
    contractsConfigured: configured,
    autopayAgentConfigured: Boolean(agent.address),
    autopayAgent: agent.address ?? null,
    autopayAgentProblem: agent.problem ?? null,
    persistentStore,
  });
}
