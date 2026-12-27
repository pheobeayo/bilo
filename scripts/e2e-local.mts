// End-to-end check against a running Bilo app and a local Hardhat chain.
//
//   cd contracts && npm run node            # terminal 1
//   cd contracts && npm run deploy:local    # terminal 2, then copy addresses into .env.local
//   npm run build && npm start               # terminal 3
//   npm run e2e                              # terminal 4
//
// Acts as a real user wallet (Hardhat test account #4): pays a bill, tries a replay, sets up
// autopay, has the agent pay, tries a tampered target, revokes, and confirms the agent is locked out.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, decodeEventLog, erc20Abi, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";
import { biloPayAbi } from "../lib/abi/biloPay";
import { registerMessage, runNowMessage, viewMessage } from "../lib/autopay-message";

const APP = process.env.APP_URL ?? "http://localhost:3123";
const dep = JSON.parse(readFileSync(new URL("../contracts/deployments/local.json", import.meta.url), "utf8"));
const USER_KEY = "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a" as const; // Hardhat #4 (public test key)

const account = privateKeyToAccount(USER_KEY);
const wallet = createWalletClient({ account, chain: hardhat, transport: http() });
const pc = createPublicClient({ chain: hardhat, transport: http() });

async function api<T = any>(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: T }> {
  const r = await fetch(APP + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as T };
}

async function waitFor(orderId: string, want: string) {
  for (let i = 0; i < 30; i++) {
    const { body } = await api(`/api/orders/${orderId}`);
    if (body.order.status === want) return body.order;
    if (body.order.status === "failed") throw new Error(`Order failed: ${body.order.error}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Order ${orderId} never reached ${want}`);
}

async function send(hash: Hex) {
  const r = await pc.waitForTransactionReceipt({ hash });
  assert.equal(r.status, "success");
  return r;
}

const treasuryBalance = () =>
  pc.readContract({ address: dep.tusd8, abi: erc20Abi, functionName: "balanceOf", args: [dep.treasury] });

const step = (s: string) => console.log(`\n▶ ${s}`);

// ------------------------------------------------------------------ 1. one-off payment
step("One-off: ₦500 MTN airtime");
const before = await treasuryBalance();
const created = await api("/api/orders", { kind: "airtime", wallet: account.address, provider: "mtn", phone: "08031234567", amountNgn: 500 });
assert.equal(created.status, 200, JSON.stringify(created.body));
const { order, payment } = created.body;
const amount = BigInt(payment.quote.amount);
console.log(`  quote ${order.id}: ${amount} units, signed by server`);

await send(await wallet.writeContract({ address: dep.tusd8, abi: erc20Abi, functionName: "approve", args: [dep.biloPay, amount] }));
const payHash = await wallet.writeContract({
  address: dep.biloPay,
  abi: biloPayAbi,
  functionName: "pay",
  args: [{ ...payment.quote, amount, expiry: BigInt(payment.quote.expiry) }, payment.signature],
});
await send(payHash);
console.log(`  paid on-chain: ${payHash}`);
await api(`/api/orders/${order.id}/pay`, { txHash: payHash });
const delivered = await waitFor(order.id, "delivered");
assert.equal((await treasuryBalance()) - before, amount);
console.log(`  ✓ delivered (${delivered.simulated ? "simulated" : "VTPass"}), treasury +${amount}`);

// ------------------------------------------------------------------ 2. replay
step("Replay: reuse that transaction for a new order");
const second = await api("/api/orders", { kind: "airtime", wallet: account.address, provider: "mtn", phone: "08031234567", amountNgn: 500 });
const replay = await api(`/api/orders/${second.body.order.id}/pay`, { txHash: payHash });
assert.equal(replay.status, 400);
console.log(`  ✓ rejected: ${replay.body.error}`);

// ------------------------------------------------------------------ 3. autopay setup
step("Autopay: ₦1,000 Airtel airtime weekly, 6 months");
const bill = { kind: "airtime", provider: "airtel", phone: "08021234567", amountNgn: 1000, everyDays: 7 };
const plan = (await api("/api/autopay/prepare", bill)).body;
console.log(`  target "${plan.target}", max/charge ${plan.maxPerCharge}, cap/30d ${plan.periodCap}`);
await send(
  await wallet.writeContract({ address: dep.tusd8, abi: erc20Abi, functionName: "approve", args: [dep.biloPay, BigInt(plan.periodCap) * 6n] }),
);
const expiry = BigInt(Math.floor(Date.now() / 1000) + 180 * 86400);
const mHash = await wallet.writeContract({
  address: dep.biloPay,
  abi: biloPayAbi,
  functionName: "createMandate",
  args: [plan.targetHash, BigInt(plan.maxPerCharge), BigInt(plan.periodCap), BigInt(plan.periodSeconds), expiry],
});
const mReceipt = await send(mHash);
let mandateId = 0;
for (const log of mReceipt.logs) {
  try {
    const ev = decodeEventLog({ abi: biloPayAbi, data: log.data, topics: log.topics });
    if (ev.eventName === "MandateCreated") mandateId = Number(ev.args.id);
  } catch {}
}
assert.ok(mandateId > 0);
console.log(`  mandate #${mandateId} created: ${mHash}`);

const signTerms = async (terms: { target: string; amountNgn: number; everyDays: number }, signer = account) => {
  const issuedAt = Date.now();
  return { issuedAt, signature: await signer.signMessage({ message: registerMessage({ mandateId, ...terms }, issuedAt) }) };
};
const stranger = privateKeyToAccount("0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6"); // Hardhat #2
const terms = { target: plan.target as string, amountNgn: 1000, everyDays: 7 };

step("Tampered target: register the mandate for a different phone");
const tampered = await api("/api/autopay", {
  ...bill,
  phone: "08029999999",
  wallet: account.address,
  mandateId,
  txHash: mHash,
  ...(await signTerms({ ...terms, target: "airtime:airtel:08029999999" })),
});
assert.equal(tampered.status, 400);
console.log(`  ✓ rejected: ${tampered.body.error}`);

step("Registering needs the owner's signature");
const mandate = { ...bill, wallet: account.address, mandateId, txHash: mHash };
assert.equal((await api("/api/autopay", mandate)).status, 400);
assert.equal((await api("/api/autopay", { ...mandate, ...(await signTerms(terms, stranger)) })).status, 400);
console.log("  ✓ unsigned and stranger-signed registrations rejected");

const reg = await api("/api/autopay", { ...mandate, ...(await signTerms(terms)) });
assert.equal(reg.status, 200, JSON.stringify(reg.body));
const scheduleId = reg.body.schedule.id;
console.log(`  ✓ registered schedule ${scheduleId}`);

// ------------------------------------------------------------------ 4. agent pays
step("Agent: run the schedule now (wallet-signed request)");
const issuedAt = Date.now();
const forged = await api(`/api/autopay/${scheduleId}/run`, {
  wallet: account.address,
  issuedAt,
  signature: await privateKeyToAccount("0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6").signMessage({
    message: runNowMessage(scheduleId, issuedAt),
  }),
});
assert.equal(forged.status, 400);
console.log(`  ✓ someone else's signature rejected: ${forged.body.error}`);

const run = await api(`/api/autopay/${scheduleId}/run`, {
  wallet: account.address,
  issuedAt,
  signature: await account.signMessage({ message: runNowMessage(scheduleId, issuedAt) }),
});
assert.equal(run.status, 200, JSON.stringify(run.body));
const auto = await waitFor(run.body.order.id, "delivered");
assert.equal(auto.mandateId, mandateId);
console.log(`  ✓ agent paid via charge() in ${auto.txHash} and the bill was delivered`);

const replayed = await api(`/api/autopay/${scheduleId}/run`, {
  wallet: account.address,
  issuedAt,
  signature: await account.signMessage({ message: runNowMessage(scheduleId, issuedAt) }),
});
assert.equal(replayed.status, 400);
console.log(`  ✓ replayed request rejected: ${replayed.body.error}`);

step("Registration can't be changed or brought forward");
const viewAt = Date.now();
const proof = { wallet: account.address, issuedAt: viewAt, signature: await account.signMessage({ message: viewMessage(account.address, viewAt) }) };
const details = async () => (await api("/api/autopay/list", proof)).body.schedules[0];
const due = (await details()).nextRunAt;
const oldSig = await signTerms(terms);
assert.equal((await api("/api/autopay", { ...mandate, amountNgn: 1090, everyDays: 1, ...oldSig })).status, 400);
assert.equal((await api("/api/autopay", { ...mandate, ...(await signTerms(terms)) })).status, 200);
const kept = await details();
assert.deepEqual([kept.nextRunAt, kept.amountNgn, kept.everyDays], [due, 1000, 7]);
console.log("  ✓ altered terms rejected; repeating a registration keeps the next payment date");

step("Bill details are private");
const open = (await api(`/api/autopay?wallet=${account.address}`)).body.schedules[0];
assert.deepEqual(Object.keys(open).sort(), ["active", "createdTx", "id", "mandateId", "wallet"]);
const spy = { ...proof, signature: await stranger.signMessage({ message: viewMessage(account.address, viewAt) }) };
assert.equal((await api("/api/autopay/list", spy)).status, 400);
const staleAt = Date.now() - 61 * 60 * 1000;
const stale = { ...proof, issuedAt: staleAt, signature: await account.signMessage({ message: viewMessage(account.address, staleAt) }) };
assert.equal((await api("/api/autopay/list", stale)).status, 400);
assert.equal(kept.phone, "08021234567");
console.log("  ✓ only the owner sees the phone number, and only for an hour");

const cron = await api("/api/cron/autopay", undefined, { Authorization: "Bearer local-cron-secret" });
assert.equal(cron.status, 200);
console.log(`  cron run: ${cron.body.ran} due (next top-up is in 7 days) ✓`);
const noAuth = await api("/api/cron/autopay");
assert.equal(noAuth.status, 401);
console.log("  ✓ cron refuses calls without the secret");

// ------------------------------------------------------------------ 5. revoke
step("Revoke: user turns autopay off");
await send(await wallet.writeContract({ address: dep.biloPay, abi: biloPayAbi, functionName: "revokeMandate", args: [BigInt(mandateId)] }));
const list = (await api(`/api/autopay?wallet=${account.address}`)).body.schedules;
assert.equal(list[0].active, false);
const t2 = Date.now();
const after = await api(`/api/autopay/${scheduleId}/run`, {
  wallet: account.address,
  issuedAt: t2,
  signature: await account.signMessage({ message: runNowMessage(scheduleId, t2) }),
});
assert.equal(after.status, 400);
console.log(`  ✓ schedule shows off; agent refused: ${after.body.error}`);

console.log("\nAll end-to-end checks passed ✅");
