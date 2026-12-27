import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, keccak256, toBytes, type Address, type Hex, type TransactionReceipt } from "viem";
import { detectNetwork, normalisePhone } from "../lib/catalog";
import { formatUnitsShort, ngnToUnits } from "../lib/money";
import { chainOrderId, targetHash, targetString } from "../lib/target";
import { registerMessage, runNowMessage, viewMessage } from "../lib/autopay-message";
import { biloPayAbi } from "../lib/abi/biloPay";
import { checkMandateCreated, checkReceipt, type PaymentExpectation } from "../lib/server/evm";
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

test("naira to tUSD8 units rounds up, applies fee, respects decimals", () => {
  assert.equal(ngnToUnits(1500, 1500, 0, 6), 1_000_000n);
  assert.equal(ngnToUnits(1500, 1500, 100, 6), 1_010_000n);
  assert.equal(ngnToUnits(1500, 1500, 0, 18), 10n ** 18n);
  assert.equal(ngnToUnits(1500, 1500, 0, 8), 100_000_000n);
  assert.equal(ngnToUnits(1, 3, 0, 6), 333_334n); // never short
  assert.equal(formatUnitsShort(1_010_000n, 6), "1.01");
  assert.equal(formatUnitsShort(62_500n, 6), "0.0625");
  assert.equal(formatUnitsShort(1_234_500_000n, 6), "1,234.50");
  assert.throws(() => ngnToUnits(0, 1500));
});

test("bill targets are exact and hashed with keccak256", () => {
  const t = targetString({ kind: "airtime", provider: "mtn", phone: "08031234567" });
  assert.equal(t, "airtime:mtn:08031234567");
  assert.equal(targetHash(t), keccak256(toBytes(t)));
  assert.equal(
    targetString({ kind: "electricity", provider: "abuja-electric", phone: "0803", meterNumber: "1111111111111", meterType: "prepaid" }),
    "electricity:abuja-electric:prepaid:1111111111111",
  );
  assert.notEqual(chainOrderId("abc"), chainOrderId("abd"));
});

test("run-now message is stable", () => {
  assert.equal(runNowMessage("w-1", 0), "Bilo autopay: run schedule w-1 now.\nIssued at: 1970-01-01T00:00:00.000Z");
});

test("each autopay action signs different text, and registering covers amount and frequency", () => {
  const t = { mandateId: 1, target: "airtime:mtn:08031234567", amountNgn: 1000, everyDays: 7 };
  const base = registerMessage(t, 0);
  assert.equal(
    base,
    "Bilo autopay: turn on mandate #1.\nBill: airtime:mtn:08031234567\nAmount: NGN 1000\nEvery: 7 day(s)\nIssued at: 1970-01-01T00:00:00.000Z",
  );
  assert.notEqual(registerMessage({ ...t, amountNgn: 1090 }, 0), base);
  assert.notEqual(registerMessage({ ...t, everyDays: 1 }, 0), base);
  assert.equal(new Set([base, runNowMessage("w-1", 0), viewMessage("0xAb", 0)]).size, 3);
  assert.match(viewMessage("0xAb", 0), /for 0xab\./);
});

test("VTPass request id starts with Lagos YYYYMMDDHHmm", () => {
  assert.equal(makeRequestId(new Date("2026-11-28T23:30:00Z"), "abc123"), "202611290030abc123");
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
  assert.ok(allow("k", 2, 1000, 1000));
  assert.ok(allow("k", 2, 1000, 1000));
  assert.ok(!allow("k", 2, 1000, 1010));
  assert.ok(allow("k", 2, 1000, 2000));
});

// --------------------------------------------------------------------------- receipt checks

const CONTRACT: Address = "0x1111111111111111111111111111111111111111";
const FAKE: Address = "0x2222222222222222222222222222222222222222";
const PAYER: Address = "0x3333333333333333333333333333333333333333";
const OTHER: Address = "0x4444444444444444444444444444444444444444";
const ORDER = chainOrderId("order1");

function orderPaidLog(o: { address?: Address; orderId?: Hex; payer?: Address; amount?: bigint; mandateId?: bigint; viaMandate?: boolean }) {
  return {
    address: o.address ?? CONTRACT,
    topics: encodeEventTopics({
      abi: biloPayAbi,
      eventName: "OrderPaid",
      args: { orderId: o.orderId ?? ORDER, payer: o.payer ?? PAYER, mandateId: o.mandateId ?? 0n },
    }),
    data: encodeAbiParameters([{ type: "uint256" }, { type: "bool" }], [o.amount ?? 1_000_000n, o.viaMandate ?? false]),
  };
}

function receipt(logs: ReturnType<typeof orderPaidLog>[], status: "success" | "reverted" = "success") {
  return { status, logs } as unknown as TransactionReceipt;
}

const exp: PaymentExpectation = { contract: CONTRACT, orderId: ORDER, payer: PAYER, minUnits: 1_000_000n };
const reason = (r: TransactionReceipt | null, e = exp) => {
  const res = checkReceipt(r, e);
  return res.ok ? "ok" : res.reason;
};

test("receipt check accepts a correct BiloPay payment", () => {
  assert.equal(reason(receipt([orderPaidLog({})])), "ok");
  assert.equal(reason(receipt([orderPaidLog({ amount: 2_000_000n })])), "ok");
});

test("receipt check rejects bad payments", () => {
  assert.match(reason(receipt([orderPaidLog({})], "reverted")), /failed/);
  assert.match(reason(receipt([orderPaidLog({ amount: 999_999n })])), /Underpaid/);
  assert.match(reason(receipt([orderPaidLog({ payer: OTHER })])), /different wallet/);
  assert.match(reason(receipt([orderPaidLog({ orderId: chainOrderId("other") })])), /No BiloPay payment/);
  // Same event shape from a look-alike contract must not count.
  assert.match(reason(receipt([orderPaidLog({ address: FAKE })])), /No BiloPay payment/);
  const pending = checkReceipt(null, exp);
  assert.equal(!pending.ok && pending.retryable, true);
});

test("receipt check enforces the mandate for autopay orders", () => {
  const auto = { ...exp, mandateId: 3n };
  assert.equal(reason(receipt([orderPaidLog({ mandateId: 3n, viaMandate: true })]), auto), "ok");
  assert.match(reason(receipt([orderPaidLog({})]), auto), /mandate/);
  assert.match(reason(receipt([orderPaidLog({ mandateId: 4n, viaMandate: true })]), auto), /mandate/);
});

test("mandate-created check matches user, id and target", () => {
  const target = targetHash("airtime:mtn:08031234567");
  const log = {
    address: CONTRACT,
    topics: encodeEventTopics({ abi: biloPayAbi, eventName: "MandateCreated", args: { user: PAYER, id: 1n } }),
    data: encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint128" }, { type: "uint128" }, { type: "uint64" }, { type: "uint64" }],
      [target, 5n, 10n, 2_592_000n, 9_999_999_999n],
    ),
  };
  const r = { status: "success", logs: [log] } as unknown as TransactionReceipt;
  assert.deepEqual(checkMandateCreated(r, { contract: CONTRACT, user: PAYER, id: 1n, target }), { ok: true });
  assert.equal(checkMandateCreated(r, { contract: CONTRACT, user: PAYER, id: 1n, target: targetHash("airtime:mtn:08000000000") }).ok, false);
  assert.equal(checkMandateCreated(r, { contract: CONTRACT, user: OTHER, id: 1n, target }).ok, false);
  assert.equal(checkMandateCreated(r, { contract: FAKE, user: PAYER, id: 1n, target }).ok, false);
});
