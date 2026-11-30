import { createConfig, http, injected } from "wagmi";
import { aevum, RPC_URL } from "./chain";

// Browser wallets (MetaMask, Rabby, OKX, Coinbase extension, …) are discovered via EIP-6963,
// so each installed wallet shows up by name in the connect dialog.
export const wagmiConfig = createConfig({
  chains: [aevum],
  connectors: [injected()],
  multiInjectedProviderDiscovery: true,
  transports: { [aevum.id]: http(RPC_URL) },
  ssr: true,
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
