// Solana constants and transaction building shared by client and server.
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

export const CLUSTER = (process.env.NEXT_PUBLIC_SOLANA_CLUSTER || "devnet") as "devnet" | "mainnet-beta";
export const PUBLIC_RPC = process.env.NEXT_PUBLIC_SOLANA_RPC || "https://api.devnet.solana.com";

export function usdcMint(): PublicKey {
  return new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT || DEVNET_USDC);
}

export function treasuryWallet(): PublicKey | null {
  const v = process.env.NEXT_PUBLIC_TREASURY_WALLET;
  if (!v) return null;
  try {
    return new PublicKey(v);
  } catch {
    return null;
  }
}

export function treasuryTokenAccount(): PublicKey | null {
  const owner = treasuryWallet();
  return owner ? getAssociatedTokenAddressSync(usdcMint(), owner, true) : null;
}

/** The memo every Bilo payment carries; ties an on-chain transfer to exactly one order. */
export function orderMemo(orderId: string) {
  return `bilo:${orderId}`;
}

export function memoInstruction(text: string, signer: PublicKey) {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
    data: Buffer.from(text, "utf8"),
  });
}

export function explorerTx(sig: string) {
  const q = CLUSTER === "mainnet-beta" ? "" : `?cluster=${CLUSTER}`;
  return `https://explorer.solana.com/tx/${sig}${q}`;
}
