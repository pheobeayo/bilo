# Autopay

Autopay lets Bilo's agent pay one bill on a schedule. The user creates a **mandate** on-chain: a permission locked to one phone line, data bundle or meter, with a limit per payment, a limit per 30 days and an end date. The contract rejects any charge outside those limits.

- [Set it up](#set-it-up)
- [Check it](#check-it)
- [Pay it now](#pay-it-now)
- [Turn it off](#turn-it-off)
- [When a charge fails](#when-a-charge-fails)

## Set it up

Check `GET /api/config` first. Autopay needs `autopayAgentConfigured: true`, and the `sandbox` test numbers in [SKILL.md](../SKILL.md#1-check-the-delivery-mode) apply here too.

1. `POST /api/autopay/prepare` with the bill and `everyDays` (1 to 31). It returns the target hash and suggested limits.
2. Show the user the terms below and wait for a yes.
3. Raise the tUSD8 allowance by `periodCap × months`.
4. Call `createMandate` and read the mandate ID from its `MandateCreated` event.
5. Sign the amount and frequency, then `POST /api/autopay` to register the schedule.

**Terms to show:** the exact line, bundle or meter (and `customerName`), naira amount, how often, `maxPerCharge`, `periodCap` per 30 days, and the end date.

This continues from the setup code in [SKILL.md](../SKILL.md#3-create-the-order-confirm-then-pay), and reuses `api`, `chain`, `wallet`, `account` and `confirmed`.

```js
import { parseEventLogs } from "viem";

const mandateAbi = parseAbi([
  "function createMandate(bytes32 target, uint128 maxPerCharge, uint128 periodCap, uint64 period, uint64 expiry) returns (uint256 id)",
  "function revokeMandate(uint256 id)",
  "function remaining(address user, uint256 id) view returns (uint256)",
  "event MandateCreated(address indexed user, uint256 indexed id, bytes32 target, uint128 maxPerCharge, uint128 periodCap, uint64 period, uint64 expiry)",
  "error InvalidMandate()",
  "error MandateInactive()",
  "error EnforcedPause()",
]);

const bill = { kind: "airtime", provider: "mtn", phone: "08011111111", amountNgn: 1000, everyDays: 7 };
const months = 3;

const plan = await api("/api/autopay/prepare", bill);
const endsAt = Math.floor(Date.now() / 1000) + months * plan.periodSeconds;
console.log(plan.target, plan.maxPerCharge, plan.periodCap, new Date(endsAt * 1000).toISOString());

// STOP: show the user the terms and wait for a yes.

const current = await chain.readContract({
  address: TUSD8, abi: erc20Abi, functionName: "allowance", args: [account.address, BILO_PAY],
});
await confirmed(await wallet.writeContract({
  address: TUSD8, abi: erc20Abi, functionName: "approve",
  args: [BILO_PAY, current + BigInt(plan.periodCap) * BigInt(months)],
}));

const mandateTx = await wallet.writeContract({
  address: BILO_PAY, abi: mandateAbi, functionName: "createMandate",
  args: [plan.targetHash, BigInt(plan.maxPerCharge), BigInt(plan.periodCap), BigInt(plan.periodSeconds), BigInt(endsAt)],
});
await confirmed(mandateTx);
const { logs } = await chain.getTransactionReceipt({ hash: mandateTx });
const [created] = parseEventLogs({ abi: mandateAbi, logs, eventName: "MandateCreated" });
const mandateId = Number(created.args.id);

const registeredAt = Date.now();
const terms = [
  `Bilo autopay: turn on mandate #${mandateId}.`,
  `Bill: ${plan.target}`,
  `Amount: NGN ${plan.amountNgn}`,
  `Every: ${bill.everyDays} day(s)`,
  `Issued at: ${new Date(registeredAt).toISOString()}`,
].join("\n");
const { schedule } = await api("/api/autopay", {
  ...bill, wallet: account.address, mandateId, txHash: mandateTx,
  issuedAt: registeredAt, signature: await account.signMessage({ message: terms }),
});
console.log(`Autopay on: ${schedule.id}`);
```

The first payment goes out on the agent's next daily run, scheduled for 08:00 UTC (09:00 in Lagos). To pay sooner, use [Pay it now](#pay-it-now).

If registration fails after the mandate is created, sign again and repeat `POST /api/autopay`. Do not create a second mandate. Repeating a registration is safe and does not bring a payment forward.

### How the limits work

- `maxPerCharge` is today's tUSD8 price plus 10%, to absorb exchange-rate moves.
- `periodCap` is `maxPerCharge` × the most payments that can fall in 30 days. Weekly gives 5.
- The 30-day periods are fixed and count from the day the mandate was created.
- Limits, target and end date cannot be edited. To change them, revoke the mandate and create a new one.

## Check it

Bill details are private, so the wallet owner signs a message to see them. The signature works for one hour and cannot move money.

```js
const viewedAt = Date.now();
const view = [
  `Bilo autopay: show the autopay details for ${account.address.toLowerCase()}.`,
  "This only shows details for one hour. It cannot move money.",
  `Issued at: ${new Date(viewedAt).toISOString()}`,
].join("\n");
const { schedules } = await api("/api/autopay/list", {
  wallet: account.address, issuedAt: viewedAt, signature: await account.signMessage({ message: view }),
});
```

Schedules are listed newest first. Useful fields are `active`, `nextRunAt` (milliseconds), `amountNgn`, `everyDays` and `lastRun`. For just the mandate IDs and whether they are on, `GET /api/autopay?wallet=0x…` needs no signature.

To see how much the agent could still charge:

```js
const left = await chain.readContract({
  address: BILO_PAY, abi: mandateAbi, functionName: "remaining", args: [account.address, BigInt(mandateId)],
});
```

`remaining` is the most the agent could charge right now. It does not check the wallet's balance or allowance.

## Pay it now

The mandate owner signs a message, and the agent pays straight away. This costs the user no gas. Get a yes first, because it spends tUSD8 and moves the next payment to `everyDays` from now.

```js
const issuedAt = Date.now();
const message = `Bilo autopay: run schedule ${schedule.id} now.\nIssued at: ${new Date(issuedAt).toISOString()}`;
const signature = await account.signMessage({ message });
const run = await api(`/api/autopay/${schedule.id}/run`, { wallet: account.address, issuedAt, signature });
console.log(run.order.id, run.order.status, run.order.txHash);
```

The message must match exactly, and each signature works once, within 5 minutes. Poll `GET /api/orders/:id` while the order is `verifying` or `delivering`. If the request times out, check `lastRun` before trying again, because the payment may have gone through.

## Turn it off

```js
await confirmed(await wallet.writeContract({
  address: BILO_PAY, abi: mandateAbi, functionName: "revokeMandate", args: [BigInt(mandateId)],
}));
```

This takes effect as soon as it confirms, even if the contract is paused. No API call is needed.

Revoking does not clear the tUSD8 allowance. If the user has no other active mandate, offer to set it to zero with `approve(BILO_PAY, 0n)`.

## When a charge fails

A failed scheduled payment is tried again a day later. The reason is in `lastRun.message`.

| Message | Fix |
|---|---|
| This month's autopay limit has been reached. | Wait for the next 30-day period |
| This top-up is above the per-payment limit you set. | The naira price rose past the 10% margin. Revoke and set up again |
| This autopay permission has expired. | Set up again |
| Autopay was switched off for this bill. | The mandate was revoked. Set up again if wanted |
| Bilo's spending approval ran out. Approve more tUSD8 to keep autopay going. | Raise the allowance |
| Not enough tUSD8 in the wallet. | Add tUSD8 |
| The autopay agent is out of gas (tQDAY). Top it up from the faucet. | The Bilo team needs to fund the agent |
| Payments are paused for maintenance. | Wait |
