import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import { detectNetwork, normalisePhone } from "../lib/catalog";
import { formatUsdc, ngnToUsdcUnits } from "../lib/money";
import { checkTransfer, type Expectation } from "../lib/server/verify";
import { interpret, makeRequestId } from "../lib/server/vtpass";
import { allow } from "../lib/server/limits";

test("phone normalisation", () => {
  assert.equal(normalisePhone("+234 803 123 4567"), "08031234567");
  assert.equal(normalisePhone("8031234567"), "08031234567");
  assert.equal(normalisePhone("0803123456"), null);
  assert.equal(normalisePhone("06031234567"), null);
});

test("network detection prefers longest prefix", () => {
  assert.equal(detectNetwork("08031234567")?.id, "mtn");
  assert.equal(detectNetwork("08021234567")?.id, "airtel");
  assert.equal(detectNetwork("08051234567")?.id, "glo");
  assert.equal(detectNetwork("09091234567")?.id, "9mobile");
});

test("naira to USDC rounds up and applies fee", () => {
  assert.equal(ngnToUsdcUnits(1500, 1500), 1_000_000n);
  assert.equal(ngnToUsdcUnits(1500, 1500, 100), 1_010_000n);
  assert.equal(ngnToUsdcUnits(100, 1600), 62_500n);
  assert.equal(ngnToUsdcUnits(1, 3), 333_334n); // never short
  assert.equal(formatUsdc(1_010_000n), "1.01");
  assert.equal(formatUsdc(62_500n), "0.0625");
  assert.throws(() => ngnToUsdcUnits(0, 1500));
});

test("VTPass request id starts with Lagos YYYYMMDDHHmm", () => {
  const id = makeRequestId(new Date("2026-11-28T23:30:00Z"), "abc123");
  assert.equal(id, "202611290030abc123"); // UTC+1
});

test("VTPass response interpretation", () => {
  assert.deepEqual(interpret({ code: "000", content: { transactions: { status: "delivered" } }, purchased_code: "Token : 1234-5678" }), {
    state: "delivered",
    token: "1234-5678",
  });
  assert.deepEqual(interpret({ code: "099" }), { state: "pending" });
  assert.equal(interpret({ code: "016", response_description: "TRANSACTION FAILED" }).state, "failed");
});

test("rate limiter", () => {
  const t = 1_000;
  assert.ok(allow("k", 2, 1000, t));
  assert.ok(allow("k", 2, 1000, t));
  assert.ok(!allow("k", 2, 1000, t + 10));
  assert.ok(allow("k", 2, 1000, t + 1000));
});

// --- on-chain verification against a hand-built parsed transaction ---
const payer = Keypair.generate().publicKey;
const treasuryAta = Keypair.generate().publicKey;
const mint = Keypair.generate().publicKey.toBase58();
const memoProgram = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const exp: Expectation = {
  wallet: payer.toBase58(),
  memo: "bilo:abc",
  treasuryTokenAccount: treasuryAta.toBase58(),
  mint,
  minUnits: 1_000_000n,
  notBeforeUnix: 100,
};

function fakeTx(o: { err?: unknown; memo?: string; pre?: string; post?: string; signer?: PublicKey; blockTime?: number } = {}) {
  return {
    blockTime: o.blockTime ?? 200,
    slot: 1,
    meta: {
      err: o.err ?? null,
      fee: 5000,
      preBalances: [],
      postBalances: [],
      preTokenBalances: o.pre === undefined ? [] : [{ accountIndex: 1, mint, uiTokenAmount: { amount: o.pre, decimals: 6, uiAmount: null } }],
      postTokenBalances: [{ accountIndex: 1, mint, uiTokenAmount: { amount: o.post ?? "1000000", decimals: 6, uiAmount: null } }],
    },
    transaction: {
      signatures: ["x"],
      message: {
        accountKeys: [
          { pubkey: o.signer ?? payer, signer: true, writable: true },
          { pubkey: treasuryAta, signer: false, writable: true },
        ],
        instructions: [{ program: "spl-memo", programId: memoProgram, parsed: o.memo ?? "bilo:abc" }],
        recentBlockhash: "x",
      },
    },
  } as never;
}

test("verify accepts a correct payment, including first-time treasury account", () => {
  assert.deepEqual(checkTransfer(fakeTx(), exp), { ok: true, receivedUnits: 1_000_000n });
  assert.equal(checkTransfer(fakeTx({ pre: "5", post: "1000005" }), exp).ok, true);
});

test("verify rejects bad payments", () => {
  const reason = (tx: never) => {
    const r = checkTransfer(tx, exp);
    return r.ok ? "ok" : r.reason;
  };
  assert.match(reason(fakeTx({ err: { InstructionError: [0, "x"] } })), /failed/);
  assert.match(reason(fakeTx({ memo: "bilo:other" })), /Memo/);
  assert.match(reason(fakeTx({ post: "999999" })), /Underpaid/);
  assert.match(reason(fakeTx({ signer: Keypair.generate().publicKey })), /signed/);
  assert.match(reason(fakeTx({ blockTime: 50 })), /predates/);
  const missing = checkTransfer(null, exp);
  assert.equal(!missing.ok && missing.retryable, true);
});
