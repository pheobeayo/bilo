import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extractToken, interpret, pay, requery, vtpassMode } from "../lib/server/vtpass";
import type { Order } from "../lib/types";

// A fake VTPass that behaves like the sandbox's documented test numbers.
const seen: { path: string; headers: IncomingMessage["headers"]; body: any }[] = [];
const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  seen.push({ path: req.url ?? "", headers: req.headers, body });
  const target = body.phone === "08011111111" || body.billersCode === "1111111111111" ? "ok" : body.billersCode ?? body.phone;
  if (req.url === "/api/requery") {
    res.end(JSON.stringify({ code: "000", content: { transactions: { status: "delivered", extras: "Token : 1234 5678 9012" } } }));
  } else if (target === "ok") {
    res.end(JSON.stringify({ code: "000", purchased_code: "Token : 26362054405982757802", content: { transactions: { status: "delivered" } } }));
  } else if (target === "500000000000") {
    res.end("<html>Bad gateway</html>"); // unexpected response
  } else if (target === "400000000000") {
    req.socket.destroy(); // no response
  } else if (target === "201000000000") {
    res.end(JSON.stringify({ code: "099", response_description: "TRANSACTION IS PROCESSING" }));
  } else {
    res.end(JSON.stringify({ code: "016", response_description: "TRANSACTION FAILED", content: { transactions: { status: "failed" } } }));
  }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as AddressInfo).port;
process.env.VTPASS_BASE_URL = `http://127.0.0.1:${port}/api`;
process.env.VTPASS_API_KEY = "test-api";
process.env.VTPASS_PUBLIC_KEY = "PK_test";
process.env.VTPASS_SECRET_KEY = "SK_test";
after(() => server.close());

const order = (over: Partial<Order>): Order =>
  ({ id: "abc", kind: "airtime", provider: "mtn", phone: "08011111111", amountNgn: 500, ...over }) as Order;

test("token is read from purchased_code, token, mainToken or requery extras", () => {
  assert.equal(extractToken({ purchased_code: "Token : 26362054405982757802" }), "26362054405982757802");
  assert.equal(extractToken({ mainToken: "1111-2222-3333" }), "1111-2222-3333");
  assert.equal(extractToken({ content: { transactions: { extras: "Token : 9999 8888" } } }), "9999 8888");
  assert.equal(extractToken({ content: { transactions: { extras: { token: "Token: 4444-5555" } } } }), "4444-5555");
  assert.equal(extractToken({ content: { transactions: { extras: "n/a" } } }), undefined);
  assert.equal(extractToken({}), undefined);
});

test("mode follows the base URL", () => {
  assert.equal(vtpassMode(), "live"); // fake server URL has no 'sandbox'
  const prev = process.env.VTPASS_BASE_URL;
  process.env.VTPASS_BASE_URL = "https://sandbox.vtpass.com/api";
  assert.equal(vtpassMode(), "sandbox");
  process.env.VTPASS_BASE_URL = prev;
});

test("airtime success sends the right headers and body", async () => {
  const r = await pay(order({}), "202612050600abc");
  assert.deepEqual(r, { state: "delivered", token: "26362054405982757802" });
  const last = seen.at(-1)!;
  assert.equal(last.path, "/api/pay");
  assert.equal(last.headers["api-key"], "test-api");
  assert.equal(last.headers["secret-key"], "SK_test");
  assert.deepEqual(last.body, { request_id: "202612050600abc", serviceID: "mtn", amount: 500, phone: "08011111111" });
});

test("electricity prepaid success returns the meter token", async () => {
  const r = await pay(order({ kind: "electricity", provider: "ikeja-electric", meterNumber: "1111111111111", meterType: "prepaid", amountNgn: 2000 }), "202612050600x");
  assert.equal(r.state, "delivered");
  assert.equal((r as { token?: string }).token, "26362054405982757802");
  assert.equal(seen.at(-1)!.body.variation_code, "prepaid");
});

test("any other number fails with VTPass's reason", async () => {
  const r = await pay(order({ phone: "08032215653" }), "202612050600b");
  assert.deepEqual(r, { state: "failed", reason: "TRANSACTION FAILED" });
});

test("processing, unexpected and no-response all stay pending (never pay twice)", async () => {
  assert.deepEqual(await pay(order({ phone: "201000000000" }), "r1"), { state: "pending" });
  assert.deepEqual(await pay(order({ phone: "500000000000" }), "r2"), { state: "pending" });
  assert.deepEqual(await pay(order({ phone: "400000000000" }), "r3"), { state: "pending" });
});

test("requery picks up the token from extras", async () => {
  assert.deepEqual(await requery("r1"), { state: "delivered", token: "1234 5678 9012" });
});

test("interpret treats initiated as pending", () => {
  assert.deepEqual(interpret({ code: "000", content: { transactions: { status: "initiated" } } }), { state: "pending" });
});
