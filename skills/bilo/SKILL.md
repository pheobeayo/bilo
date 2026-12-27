---
name: bilo
description: Pay Nigerian airtime, data and electricity bills with tUSD8 through Bilo, once or on capped autopay. Use when someone wants to top up a Nigerian phone line, buy a data bundle or prepaid meter token, set up, run or cancel Bilo autopay, check a Bilo order, or integrate the Bilo API or BiloPay contract.
license: MIT
compatibility: Needs network access to bilo-tan.vercel.app and rpc-test.qday.info, and an EVM wallet. Code samples use Node.js 20+ and viem 2.
---

# Bilo

Bilo pays Nigerian bills from a stablecoin wallet. Its server prices the bill in naira and signs a quote, the user's wallet pays the `BiloPay` contract, and the server checks the payment on-chain before it delivers the bill.

**Bilo runs on a testnet.** tUSD8 has no real value, and bills are only really delivered when `deliveryMode` is `live`. Tell the user this before they pay.

## Choose a task

| The user wants to | Do this |
|---|---|
| Pay one bill now | [Pay one bill](#pay-one-bill) |
| Pay the same bill regularly, pay it early, or stop it | [references/autopay.md](references/autopay.md) |
| Look up an endpoint, field, limit or error | [references/api.md](references/api.md) |
| Call or read the contract directly | [references/contract.md](references/contract.md) |

## Network

| | |
|---|---|
| App and API | `https://bilo-tan.vercel.app` |
| Chain | Aevum testnet (QDay), chain ID `44005` |
| RPC | `https://rpc-test.qday.info` |
| Explorer | `https://explorer-test.qday.info` |
| Faucet (gas and tUSD8) | `https://faucet.qday.info/en` |
| BiloPay | `0xf274614C4806300B43e29Cb8639Afd20dB5cEDDB` |
| tUSD8, 6 decimals | `0x456569838f1d43009A91ebA4263147Afd7233483` |

The wallet needs tUSD8 for the bill and tQDAY for gas.

## Rules

1. **Get a clear yes before any signature.** Show the bill, phone or meter, naira amount, tUSD8 amount and delivery mode. For autopay, also show the caps and end date. One yes covers one payment or one mandate.
2. **Never ask for a private key or seed phrase in chat.** Use the user's connected wallet, or a testnet key already set in the environment.
3. **Confirm the meter owner.** Electricity orders return `customerName`. Ask the user whether it is the right person before paying.
4. **Approve exact amounts, never unlimited.** Every Bilo payment and mandate draws on one shared allowance, so add to the current allowance instead of replacing it.
5. **Never pay twice for one bill.** After a transaction is sent, keep its hash and submit that same hash again if anything times out. Do not create a new order.
6. **Keep order IDs private.** Anyone with an order ID can see its phone number, meter owner and electricity token.
7. **Only trust the contract and token addresses above.** Stop if `payment.contract` or `payment.token` in an API response differs.

## Pay one bill

### 1. Check the delivery mode

Call `GET /api/config` and read `deliveryMode`:

| Mode | What happens | Numbers to use |
|---|---|---|
| `live` | Real top-ups and meter tokens | The user's own |
| `sandbox` | VTPass test system, nothing real is delivered | Phone `08011111111`, prepaid meter `1111111111111`, postpaid meter `1010101010101` |
| `simulated` | Bilo mocks the delivery | Any valid number |

In `sandbox`, any other number can take the payment and then fail delivery. Do not send one.

Stop if `contractsConfigured` is `false`.

### 2. Collect the bill details

| Bill | Fields | Limits |
|---|---|---|
| Airtime | `provider`, `phone`, `amountNgn` | ₦50 to ₦10,000 |
| Data | `provider`, `phone`, `variationCode` | Price comes from the plan |
| Electricity | `provider`, `phone`, `meterNumber`, `meterType`, `amountNgn` | ₦1,000 to ₦100,000 |

- Phone networks are `mtn`, `airtel`, `glo` and `9mobile`. Ask which one if you are unsure, because the API does not check that the number belongs to that network.
- Amounts are whole naira.
- For data, call `GET /api/plans?network=mtn` and let the user choose a plan. Pass its `code` as `variationCode`.
- Electricity company IDs are in [references/api.md](references/api.md#electricity-companies).

### 3. Create the order, confirm, then pay

`POST /api/orders` returns the price and a signed quote that is valid for 15 minutes. Creating an order costs nothing.

```js
// npm install viem
import { createPublicClient, createWalletClient, defineChain, erc20Abi, formatUnits, http, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const APP = "https://bilo-tan.vercel.app";
const BILO_PAY = "0xf274614C4806300B43e29Cb8639Afd20dB5cEDDB";
const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
const aevum = defineChain({
  id: 44005,
  name: "Aevum testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc-test.qday.info"] } },
});
const biloPayAbi = parseAbi([
  "struct Quote { bytes32 orderId; address payer; uint256 amount; uint64 expiry; }",
  "function pay(Quote q, bytes signature)",
  "error NotPayer()",
  "error QuoteExpired()",
  "error BadSignature()",
  "error OrderAlreadyPaid()",
  "error ZeroAmount()",
  "error EnforcedPause()",
]);

const account = privateKeyToAccount(process.env.BILO_WALLET_KEY); // testnet wallet only
const wallet = createWalletClient({ account, chain: aevum, transport: http() });
const chain = createPublicClient({ chain: aevum, transport: http() });

async function api(path, body) {
  const res = await fetch(APP + path, body && {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

async function confirmed(hash) {
  const receipt = await chain.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Transaction failed: ${hash}`);
}

// Create the order
const { order, payment } = await api("/api/orders", {
  kind: "airtime",
  wallet: account.address,
  provider: "mtn",
  phone: "08011111111",
  amountNgn: 500,
});
if (payment.contract !== BILO_PAY || payment.token !== TUSD8) throw new Error("Unexpected contract or token");
console.log(`${order.providerName} ${order.phone}: ₦${order.amountNgn} = ${formatUnits(BigInt(order.units), order.decimals)} tUSD8`);

// STOP: show the user this summary and wait for a yes.

// Add this bill to the allowance, so any autopay allowance is left intact
const amount = BigInt(payment.quote.amount);
const allowance = await chain.readContract({
  address: TUSD8, abi: erc20Abi, functionName: "allowance", args: [account.address, BILO_PAY],
});
await confirmed(await wallet.writeContract({
  address: TUSD8, abi: erc20Abi, functionName: "approve", args: [BILO_PAY, allowance + amount],
}));

// Pay, and keep the hash
const { orderId, payer, expiry } = payment.quote;
const txHash = await wallet.writeContract({
  address: BILO_PAY, abi: biloPayAbi, functionName: "pay",
  args: [{ orderId, payer, amount, expiry: BigInt(expiry) }, payment.signature],
});
console.log(`Paid in ${txHash}`);
await confirmed(txHash);

// Hand the payment to Bilo, then wait for delivery
let result = (await api(`/api/orders/${order.id}/pay`, { txHash })).order;
for (let i = 0; i < 40 && ["verifying", "delivering"].includes(result.status); i++) {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  result = (await api(`/api/orders/${order.id}`)).order;
}
console.log(result.status, result.token ?? result.error ?? "");
```

With a browser wallet, make the same three calls: `approve`, `pay`, then `POST /api/orders/:id/pay`.

### 4. Report the result

| Status | Meaning | What to do |
|---|---|---|
| `awaiting_payment` | No payment attached yet | Pay it, or submit the hash if it is already paid |
| `verifying` | Waiting for the transaction to confirm | Keep polling every 3 seconds |
| `delivering` | Paid, waiting for the provider | Keep polling. Do not pay again |
| `delivered` | Done | Share the receipt, and `token` for prepaid electricity |
| `failed` | Payment check or delivery failed | Share `error` and the hash. Do not retry on your own |
| `expired` | No payment was attached within 15 minutes | If a payment was sent, submit its hash. Otherwise create a new order |

If delivery fails after payment, there is no automatic refund. Give the user the order ID and transaction hash for the Bilo team.

Link the receipt as `https://explorer-test.qday.info/tx/<txHash>`. If `deliveryMode` was not `live`, say that no real airtime, data or electricity was delivered.
