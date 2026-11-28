import "server-only";
import { Connection, type ParsedTransactionWithMeta } from "@solana/web3.js";
import { PUBLIC_RPC } from "../solana";

// On-chain payment check. A payment counts only if ALL of these hold:
//  1. the transaction landed without error at "confirmed" or better
//  2. the order's wallet signed it
//  3. it carries this order's exact memo
//  4. the treasury's USDC token account grew by at least the quoted amount
//  5. it happened after the order was created

export type Expectation = {
  wallet: string;
  memo: string;
  treasuryTokenAccount: string;
  mint: string;
  minUnits: bigint;
  notBeforeUnix: number;
};

export type CheckResult = { ok: true; receivedUnits: bigint } | { ok: false; reason: string; retryable: boolean };

export function checkTransfer(tx: ParsedTransactionWithMeta | null, exp: Expectation): CheckResult {
  if (!tx) return { ok: false, reason: "Transaction not found yet", retryable: true };
  if (!tx.meta) return { ok: false, reason: "Transaction has no metadata", retryable: true };
  if (tx.meta.err) return { ok: false, reason: "Transaction failed on-chain", retryable: false };

  const keys = tx.transaction.message.accountKeys;
  const signed = keys.some((k) => k.signer && k.pubkey.toBase58() === exp.wallet);
  if (!signed) return { ok: false, reason: "Transaction was not signed by the ordering wallet", retryable: false };

  const memos = tx.transaction.message.instructions
    .filter((ix) => "parsed" in ix && (ix.program === "spl-memo" || ix.programId.toBase58().startsWith("Memo")))
    .map((ix) => ("parsed" in ix ? String(ix.parsed) : ""));
  if (!memos.includes(exp.memo)) return { ok: false, reason: "Memo does not match this order", retryable: false };

  const idx = keys.findIndex((k) => k.pubkey.toBase58() === exp.treasuryTokenAccount);
  if (idx < 0) return { ok: false, reason: "Treasury account not touched", retryable: false };

  const bal = (list: typeof tx.meta.preTokenBalances) =>
    BigInt(list?.find((b) => b.accountIndex === idx && b.mint === exp.mint)?.uiTokenAmount.amount ?? "0");
  const received = bal(tx.meta.postTokenBalances) - bal(tx.meta.preTokenBalances);
  if (received < exp.minUnits) {
    return { ok: false, reason: `Underpaid: received ${received} of ${exp.minUnits} base units`, retryable: false };
  }

  if (tx.blockTime && tx.blockTime < exp.notBeforeUnix) {
    return { ok: false, reason: "Transaction predates the order", retryable: false };
  }
  return { ok: true, receivedUnits: received };
}

let conn: Connection | null = null;
function connection() {
  conn ??= new Connection(process.env.SOLANA_RPC || PUBLIC_RPC, "confirmed");
  return conn;
}

export async function fetchAndCheck(signature: string, exp: Expectation): Promise<CheckResult> {
  try {
    const tx = await connection().getParsedTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    return checkTransfer(tx, exp);
  } catch (e) {
    return { ok: false, reason: `RPC error: ${(e as Error).message}`, retryable: true };
  }
}
