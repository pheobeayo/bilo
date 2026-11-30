"use client";
// Wallet actions for BiloPay, written as plain async steps so the UI can show progress between them.
import { readContract, switchChain, waitForTransactionReceipt, writeContract, getAccount } from "wagmi/actions";
import { decodeEventLog, erc20Abi, type Address, type Hex } from "viem";
import { biloPayAbi } from "../abi/biloPay";
import { aevum, BILO_PAY_ADDRESS, TUSD8_ADDRESS } from "../chain";
import { wagmiConfig } from "../wagmi";

function addresses() {
  if (!BILO_PAY_ADDRESS || !TUSD8_ADDRESS) throw new Error("Bilo isn't connected to Aevum yet (contract addresses missing).");
  return { pay: BILO_PAY_ADDRESS, token: TUSD8_ADDRESS };
}

export async function ensureAevum() {
  if (getAccount(wagmiConfig).chainId !== aevum.id) {
    await switchChain(wagmiConfig, { chainId: aevum.id }); // the wallet offers to add Aevum if it's missing
  }
}

export async function tokenBalance(owner: Address): Promise<bigint> {
  const { token } = addresses();
  return readContract(wagmiConfig, { address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
}

/**
 * Make sure BiloPay may spend at least `amount`. Approves exactly what's needed, not "unlimited",
 * so a compromised contract key could never drain more than the user agreed to.
 */
export async function ensureAllowance(owner: Address, amount: bigint, onStep?: (s: string) => void) {
  const { pay, token } = addresses();
  const current = await readContract(wagmiConfig, { address: token, abi: erc20Abi, functionName: "allowance", args: [owner, pay] });
  if (current >= amount) return null;
  onStep?.("Approve tUSD8 in your wallet…");
  const hash = await writeContract(wagmiConfig, { address: token, abi: erc20Abi, functionName: "approve", args: [pay, amount] });
  onStep?.("Waiting for the approval to confirm…");
  await waitForTransactionReceipt(wagmiConfig, { hash });
  return hash;
}

export type QuotePayload = { orderId: Hex; payer: Address; amount: string; expiry: number };

export async function payQuote(quote: QuotePayload, signature: Hex): Promise<Hex> {
  const { pay } = addresses();
  return writeContract(wagmiConfig, {
    address: pay,
    abi: biloPayAbi,
    functionName: "pay",
    args: [{ orderId: quote.orderId, payer: quote.payer, amount: BigInt(quote.amount), expiry: BigInt(quote.expiry) }, signature],
  });
}

export async function createMandate(args: {
  targetHash: Hex;
  maxPerCharge: bigint;
  periodCap: bigint;
  periodSeconds: number;
  expiry: number;
}): Promise<{ hash: Hex; mandateId: number }> {
  const { pay } = addresses();
  const hash = await writeContract(wagmiConfig, {
    address: pay,
    abi: biloPayAbi,
    functionName: "createMandate",
    args: [args.targetHash, args.maxPerCharge, args.periodCap, BigInt(args.periodSeconds), BigInt(args.expiry)],
  });
  const receipt = await waitForTransactionReceipt(wagmiConfig, { hash });
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== pay.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: biloPayAbi, data: log.data, topics: log.topics });
      if (ev.eventName === "MandateCreated") return { hash, mandateId: Number(ev.args.id) };
    } catch {
      /* other event */
    }
  }
  throw new Error("Mandate transaction confirmed but no MandateCreated event was found");
}

export async function revokeMandate(id: number): Promise<Hex> {
  const { pay } = addresses();
  const hash = await writeContract(wagmiConfig, { address: pay, abi: biloPayAbi, functionName: "revokeMandate", args: [BigInt(id)] });
  await waitForTransactionReceipt(wagmiConfig, { hash });
  return hash;
}

export async function mandateRemaining(user: Address, id: number): Promise<bigint> {
  const { pay } = addresses();
  return readContract(wagmiConfig, { address: pay, abi: biloPayAbi, functionName: "remaining", args: [user, BigInt(id)] });
}

/** Turn wallet/contract errors into one plain sentence. */
export function friendlyError(e: unknown): string {
  const msg = (e as { shortMessage?: string; message?: string })?.shortMessage || (e as Error)?.message || "Something went wrong";
  if (/user (rejected|denied)|rejected the request|denied transaction/i.test(msg)) return "You cancelled the request in your wallet.";
  if (/ERC20InsufficientBalance|insufficient balance|exceeds balance/i.test(msg)) return "Not enough tUSD8 in this wallet. Top up from the Aevum faucet.";
  if (/insufficient funds/i.test(msg)) return "Not enough gas in this wallet. Get test tQDAY from the Aevum faucet.";
  if (/QuoteExpired/.test(msg)) return "This price quote expired. Start again for a fresh one.";
  if (/OrderAlreadyPaid/.test(msg)) return "This order was already paid.";
  if (/EnforcedPause/.test(msg)) return "Payments are paused for maintenance. Try again shortly.";
  if (/chain|network/i.test(msg) && /switch|unsupported|mismatch/i.test(msg)) return "Switch your wallet to the Aevum network and try again.";
  return msg.length > 160 ? msg.slice(0, 160) + "…" : msg;
}
