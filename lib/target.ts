// The "bill target" a mandate is locked to. Its keccak256 hash is stored on-chain, so the agent
// can only ever pay the exact line, bundle or meter the user approved.
import { keccak256, toBytes } from "viem";
import type { ServiceKind } from "./catalog";

export type TargetInput = {
  kind: ServiceKind;
  provider: string;
  phone: string;
  meterNumber?: string;
  meterType?: "prepaid" | "postpaid";
  variationCode?: string;
};

export function targetString(t: TargetInput): string {
  if (t.kind === "electricity") return `electricity:${t.provider}:${t.meterType}:${t.meterNumber}`;
  if (t.kind === "data") return `data:${t.provider}:${t.phone}:${t.variationCode}`;
  return `airtime:${t.provider}:${t.phone}`;
}

export function targetHash(target: string): `0x${string}` {
  return keccak256(toBytes(target));
}

export function chainOrderId(shortId: string): `0x${string}` {
  return keccak256(toBytes(`bilo:${shortId}`));
}
