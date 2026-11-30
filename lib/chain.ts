// Aevum (QDay testnet) settings, shared by browser and server. Everything comes from env so the
// same build works on a local Hardhat chain and on Aevum.
import { defineChain, getAddress, isAddress, type Address } from "viem";

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

export const CHAIN_ID = num(process.env.NEXT_PUBLIC_CHAIN_ID, 31337);
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || "http://127.0.0.1:8545";
export const EXPLORER_URL = (process.env.NEXT_PUBLIC_EXPLORER_URL || "").replace(/\/$/, "");
export const FAUCET_URL = process.env.NEXT_PUBLIC_FAUCET_URL || "";
export const NETWORK_LABEL = process.env.NEXT_PUBLIC_CHAIN_NAME || (CHAIN_ID === 31337 ? "Local" : "Aevum testnet");

export const aevum = defineChain({
  id: CHAIN_ID,
  name: NETWORK_LABEL,
  nativeCurrency: {
    name: process.env.NEXT_PUBLIC_NATIVE_SYMBOL || "tQDAY",
    symbol: process.env.NEXT_PUBLIC_NATIVE_SYMBOL || "tQDAY",
    decimals: 18,
  },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: EXPLORER_URL ? { default: { name: "Explorer", url: EXPLORER_URL } } : undefined,
  testnet: true,
});

function address(v: string | undefined): Address | null {
  return v && isAddress(v) ? getAddress(v) : null;
}

export const TUSD8_ADDRESS = address(process.env.NEXT_PUBLIC_TUSD8_ADDRESS);
export const BILO_PAY_ADDRESS = address(process.env.NEXT_PUBLIC_BILO_PAY_ADDRESS);
export const TUSD8_DECIMALS = num(process.env.NEXT_PUBLIC_TUSD8_DECIMALS, 6);
export const TOKEN_SYMBOL = "tUSD8";

export const configured = Boolean(TUSD8_ADDRESS && BILO_PAY_ADDRESS);

export function explorerTx(hash: string) {
  return EXPLORER_URL ? `${EXPLORER_URL}/tx/${hash}` : null;
}
export function explorerAddress(a: string) {
  return EXPLORER_URL ? `${EXPLORER_URL}/address/${a}` : null;
}

export function shortAddress(a: string) {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}
