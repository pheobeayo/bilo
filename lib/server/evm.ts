import "server-only";
import {
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  decodeEventLog,
  http,
  isAddressEqual,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { biloPayAbi } from "../abi/biloPay";
import { aevum, BILO_PAY_ADDRESS, CHAIN_ID, RPC_URL } from "../chain";

// --------------------------------------------------------------------------- clients & keys

const SERVER_RPC = process.env.AEVUM_RPC_URL || RPC_URL;

let _public: ReturnType<typeof createPublicClient> | null = null;
export function publicClient() {
  _public ??= createPublicClient({ chain: aevum, transport: http(SERVER_RPC) });
  return _public;
}

/** Accepts a private key pasted with or without 0x, quotes or stray whitespace. */
export function normalizeKey(raw: string | undefined): Hex | null {
  if (!raw) return null;
  let v = raw.trim().replace(/^["']|["']$/g, "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(v)) v = `0x${v}`;
  return /^0x[0-9a-fA-F]{64}$/.test(v) ? (v as Hex) : null;
}

function key(name: string): Hex {
  const v = normalizeKey(process.env[name]);
  if (!v) throw new Error(`${name} is not configured`);
  return v;
}

/** Public address for a server key (never the key itself), or why it can't be read. */
export function keyStatus(name: string): { address?: Address; problem?: string } {
  const raw = process.env[name];
  if (!raw) return { problem: "missing" };
  const v = normalizeKey(raw);
  if (!v) {
    const t = raw.trim().replace(/^["']|["']$/g, "").trim();
    return { problem: `not a 32-byte hex private key (${t.length} characters${t.startsWith("0x") ? ", starts with 0x" : ""})` };
  }
  return { address: privateKeyToAccount(v).address };
}

/** Signs quotes. Its address must equal BiloPay.quoteSigner. Holds no funds. */
export function quoteSigner() {
  return privateKeyToAccount(key("BILO_QUOTE_SIGNER_KEY"));
}

/** Sends mandate charges. Its address must equal BiloPay.agent. Needs only gas. */
export function agentWallet() {
  return createWalletClient({ account: privateKeyToAccount(key("BILO_AGENT_KEY")), chain: aevum, transport: http(SERVER_RPC) });
}

export function contractAddress(): Address {
  if (!BILO_PAY_ADDRESS) throw new Error("NEXT_PUBLIC_BILO_PAY_ADDRESS is not configured");
  return BILO_PAY_ADDRESS;
}

// --------------------------------------------------------------------------- quotes

export type Quote = { orderId: Hex; payer: Address; amount: bigint; expiry: bigint };

export const quoteTypes = {
  Quote: [
    { name: "orderId", type: "bytes32" },
    { name: "payer", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "expiry", type: "uint64" },
  ],
} as const;

export function quoteDomain() {
  return { name: "BiloPay", version: "1", chainId: CHAIN_ID, verifyingContract: contractAddress() } as const;
}

export async function signQuote(q: Quote): Promise<Hex> {
  return quoteSigner().signTypedData({ domain: quoteDomain(), types: quoteTypes, primaryType: "Quote", message: q });
}

// --------------------------------------------------------------------------- payment checks

export type PaymentExpectation = {
  contract: Address;
  orderId: Hex;
  payer: Address;
  minUnits: bigint;
  /** If set, the payment must have come from this mandate (autopay). */
  mandateId?: bigint;
};

export type CheckResult = { ok: true; amount: bigint } | { ok: false; reason: string; retryable: boolean };

/**
 * A payment counts only if the transaction succeeded and BiloPay itself emitted OrderPaid for this
 * order, from this payer, for at least the quoted amount. Logs from any other contract are ignored,
 * so a look-alike event from a fake contract can't pass.
 */
export function checkReceipt(receipt: TransactionReceipt | null, exp: PaymentExpectation): CheckResult {
  if (!receipt) return { ok: false, reason: "Transaction not confirmed yet", retryable: true };
  if (receipt.status !== "success") return { ok: false, reason: "Transaction failed on-chain", retryable: false };

  for (const log of receipt.logs) {
    if (!isAddressEqual(log.address, exp.contract)) continue;
    let ev;
    try {
      ev = decodeEventLog({ abi: biloPayAbi, data: log.data, topics: log.topics });
    } catch {
      continue;
    }
    if (ev.eventName !== "OrderPaid") continue;
    const a = ev.args;
    if (a.orderId.toLowerCase() !== exp.orderId.toLowerCase()) continue;
    if (!isAddressEqual(a.payer, exp.payer)) return { ok: false, reason: "Paid by a different wallet", retryable: false };
    if (a.amount < exp.minUnits) return { ok: false, reason: `Underpaid: ${a.amount} of ${exp.minUnits} units`, retryable: false };
    if (exp.mandateId !== undefined && (!a.viaMandate || a.mandateId !== exp.mandateId)) {
      return { ok: false, reason: "Not paid from the expected mandate", retryable: false };
    }
    return { ok: true, amount: a.amount };
  }
  return { ok: false, reason: "No BiloPay payment for this order in that transaction", retryable: false };
}

export async function fetchAndCheck(hash: Hex, exp: PaymentExpectation): Promise<CheckResult> {
  try {
    const receipt = await publicClient().getTransactionReceipt({ hash });
    return checkReceipt(receipt, exp);
  } catch (e) {
    const msg = (e as Error).message || "";
    // viem throws TransactionReceiptNotFoundError while the tx is still pending
    if (/not.*found|could not be found/i.test(msg)) return { ok: false, reason: "Transaction not confirmed yet", retryable: true };
    return { ok: false, reason: `RPC error: ${msg.slice(0, 120)}`, retryable: true };
  }
}

// --------------------------------------------------------------------------- mandates

export type OnchainMandate = {
  target: Hex;
  maxPerCharge: bigint;
  periodCap: bigint;
  spentInPeriod: bigint;
  period: bigint;
  periodStart: bigint;
  expiry: bigint;
  active: boolean;
};

export async function readMandate(user: Address, id: bigint): Promise<OnchainMandate> {
  return (await publicClient().readContract({
    address: contractAddress(),
    abi: biloPayAbi,
    functionName: "getMandate",
    args: [user, id],
  })) as OnchainMandate;
}

/** Confirms a MandateCreated event for this user, id and target hash in the given transaction. */
export function checkMandateCreated(
  receipt: TransactionReceipt | null,
  exp: { contract: Address; user: Address; id: bigint; target: Hex },
): { ok: true } | { ok: false; reason: string; retryable: boolean } {
  if (!receipt) return { ok: false, reason: "Transaction not confirmed yet", retryable: true };
  if (receipt.status !== "success") return { ok: false, reason: "Transaction failed on-chain", retryable: false };
  for (const log of receipt.logs) {
    if (!isAddressEqual(log.address, exp.contract)) continue;
    try {
      const ev = decodeEventLog({ abi: biloPayAbi, data: log.data, topics: log.topics });
      if (
        ev.eventName === "MandateCreated" &&
        isAddressEqual(ev.args.user, exp.user) &&
        ev.args.id === exp.id &&
        ev.args.target.toLowerCase() === exp.target.toLowerCase()
      ) {
        return { ok: true };
      }
    } catch {
      /* not ours */
    }
  }
  return { ok: false, reason: "No matching mandate in that transaction", retryable: false };
}

export async function chargeMandate(user: Address, id: bigint, orderId: Hex, amount: bigint): Promise<Hex> {
  const wallet = agentWallet();
  const pc = publicClient();
  // Simulate first so a revert (cap reached, revoked, low allowance) comes back as a readable error
  // without spending gas.
  const { request } = await pc.simulateContract({
    account: wallet.account,
    address: contractAddress(),
    abi: biloPayAbi,
    functionName: "charge",
    args: [user, id, orderId, amount],
  });
  return wallet.writeContract(request);
}

// Standard OpenZeppelin ERC-20 errors, so token reverts (e.g. allowance, balance) can be named too.
const erc20ErrorsAbi = [
  { type: "error", name: "ERC20InsufficientAllowance", inputs: [{ type: "address" }, { type: "uint256" }, { type: "uint256" }] },
  { type: "error", name: "ERC20InsufficientBalance", inputs: [{ type: "address" }, { type: "uint256" }, { type: "uint256" }] },
  { type: "error", name: "ERC20InvalidSpender", inputs: [{ type: "address" }] },
  { type: "error", name: "ERC20InvalidReceiver", inputs: [{ type: "address" }] },
] as const;

/** Every message, error name and raw revert payload found anywhere in an error's cause chain. */
export function describeError(e: unknown): { text: string; errorName?: string } {
  const parts: string[] = [];
  let errorName: string | undefined;
  let cur: unknown = e;
  for (let i = 0; cur && i < 8; i++) {
    const c = cur as {
      name?: string;
      shortMessage?: string;
      message?: string;
      details?: string;
      reason?: string;
      data?: unknown;
      metaMessages?: string[];
      cause?: unknown;
    };
    if (c.data && typeof c.data === "object" && "errorName" in (c.data as object)) {
      errorName ??= String((c.data as { errorName?: string }).errorName);
    }
    const raw = typeof c.data === "string" ? c.data : undefined;
    if (!errorName && raw && /^0x[0-9a-fA-F]{8}/.test(raw)) {
      for (const abi of [biloPayAbi, erc20ErrorsAbi]) {
        try {
          errorName = decodeErrorResult({ abi, data: raw as Hex }).errorName;
          break;
        } catch {
          /* not this ABI */
        }
      }
      if (!errorName) parts.push(`revert data ${raw.slice(0, 10)}`);
    }
    parts.push(c.name ?? "", c.shortMessage ?? "", c.reason ?? "", c.details ?? "", ...(c.metaMessages ?? []), c.message ?? "");
    cur = c.cause;
  }
  return { text: [errorName ?? "", ...parts].filter(Boolean).join(" | "), errorName };
}

/** Turn a contract revert into a sentence a person can act on. */
export function explainRevert(e: unknown): string {
  const { text, errorName } = describeError(e);
  const map: Record<string, string> = {
    OverPeriodCap: "This month's autopay limit has been reached.",
    OverChargeCap: "This top-up is above the per-payment limit you set.",
    MandateInactive: "Autopay was switched off for this bill.",
    MandateExpired: "This autopay permission has expired.",
    OrderAlreadyPaid: "This order was already paid.",
    NotAgent: "The autopay agent key is not authorised on the contract.",
    EnforcedPause: "Payments are paused for maintenance.",
    ERC20InsufficientAllowance: "Bilo's spending approval ran out. Approve more tUSD8 to keep autopay going.",
    ERC20InsufficientBalance: "Not enough tUSD8 in the wallet.",
    "exceeds the balance of the account": "The autopay agent is out of gas (tQDAY). Top it up from the faucet.",
    "insufficient funds": "The autopay agent is out of gas (tQDAY). Top it up from the faucet.",
    "BILO_AGENT_KEY is not configured": "The autopay agent key is missing or malformed on the server (BILO_AGENT_KEY).",
  };
  for (const [k, v] of Object.entries(map)) if ((errorName ?? "") === k || text.includes(k)) return v;
  // Unknown: keep the real reason (first useful line) rather than hiding it.
  const firstLine = text.split(/\n/)[0].replace(/\s+/g, " ").trim();
  return firstLine ? `The charge was rejected: ${firstLine.slice(0, 220)}` : "The charge was rejected.";
}
