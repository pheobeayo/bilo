<p align="center">
  <img src="docs/banner.png" alt="Bilo: pay Nigerian bills with tUSD8 on Aevum" width="100%" />
</p>

<h1 align="center">Bilo</h1>

<p align="center">
  <b>Pay Nigerian airtime, data and electricity bills with tUSD8 on Aevum, once or on autopay, inside limits you set on-chain.</b>
</p>

<p align="center">
  <img alt="Aevum" src="https://img.shields.io/badge/Aevum-QDay%20testnet-C6F24E" />
  <img alt="tUSD8" src="https://img.shields.io/badge/stablecoin-tUSD8-2775CA" />
  <img alt="Solidity" src="https://img.shields.io/badge/Solidity-0.8.28-363636?logo=solidity" />
  <img alt="Contract tests" src="https://img.shields.io/badge/contract%20tests-21%20passing-C6F24E" />
  <img alt="App tests" src="https://img.shields.io/badge/app%20tests-21%20passing-C6F24E" />
  <img alt="E2E" src="https://img.shields.io/badge/end--to--end-passing-C6F24E" />
  <img alt="Tailwind" src="https://img.shields.io/badge/Tailwind%20CSS-v4.3-38BDF8?logo=tailwindcss&logoColor=white" />
</p>

<p align="center">
  <b>Aevum Builder Challenge #1 · QDay · 16 Nov – 11 Dec 2026</b><br/>
  <a href="#-the-user-journey">Journey</a> ·
  <a href="#-architecture">Architecture</a> ·
  <a href="#-the-bilopay-contract">Contract</a> ·
  <a href="#-safety-trust-and-controls">Safety</a> ·
  <a href="#-run-it-yourself">Run it</a> ·
  <a href="#-testnet-deployment">Testnet addresses</a>
</p>

---

## ⚡ TL;DR

Nigeria runs on prepaid: airtime, data and electricity units are bought **often and in small amounts**. People who hold dollar stablecoins still have to sell to a P2P trader, wait for naira, then open another app to buy the bill.

**Bilo** makes stablecoins pay real bills:

- **Pay now.** Pick a bill, approve the exact amount, pay once. Bilo's server signs the tUSD8 price (EIP-712), so the amount can't be changed after the quote.
- **Autopay.** Grant Bilo's agent a **mandate**: an on-chain permission locked to **one phone line or meter**, with a **per-payment cap**, a **30-day cap**, an **expiry**, and **instant revoke**. The agent tops you up on schedule and can never move more than you allowed.

| | |
|---|---|
| 🌐 **Live app** |https://bilo-tan.vercel.app/|
| 🎬 **Demo video** |https://www.loom.com/share/9266b5c96993421e9cf50d36fd6c320d|
| ⛓ **Network** | Aevum, the QDay post-quantum EVM testnet · tUSD8 |
| 📜 **Contract** | [BiloPay, verified on the Aevum explorer](https://explorer-test.qday.info/address/0xf274614C4806300B43e29Cb8639Afd20dB5cEDDB?tab=contract) |

> **Origin, stated openly.** Bilo began on 28 Nov 2026, inside this challenge's build window, as a Solana entry for the Dev3pack hackathon. This Aevum version is a rebuild. The Solidity contract, the EIP-712 quote flow, the autopay mandates and agent, the EVM wallet flow and the tests are all new and were written for Aevum during the build window. The bill catalogue, VTPass delivery and design carry over.

---

## 🧭 The user journey

<table>
  <tr>
    <td align="center"><img src="docs/screenshot-wallets.png" width="260" alt="Connect wallet" /><br/><sub>1 · Connect any EVM wallet</sub></td>
    <td align="center"><img src="docs/screenshot-desktop.png" width="260" alt="Pick a bill" /><br/><sub>2 · Pick a bill, see the tUSD8 price</sub></td>
    <td align="center"><img src="docs/screenshot-token.png" width="260" alt="Token delivered" /><br/><sub>3 · Token delivered, tx linked</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshot-autopay.png" width="420" alt="Autopay setup and list" /><br/>
  <sub>Autopay: plain-language limits before you sign; each mandate shows what's left, the next payment, "Pay it now" and "Turn off".</sub>
</p>

**Pay now**
1. Choose **Airtime**, **Data** or **Electricity**. The phone network is detected from the number; a meter's owner name is shown before you pay.
2. Tap **Pay**. The wallet asks you to **approve exactly** that amount of tUSD8 (never "unlimited"), then to confirm `pay()`.
3. The tracker moves through **Paid → Confirmed on Aevum → Delivering → Done** and links the transaction on the explorer. Electricity tokens appear on screen.

**Autopay**
1. Switch to **Autopay**, set up the bill, then pick **how often** (weekly, fortnightly, monthly) and **how long** (3, 6 or 12 months).
2. Before you sign, Bilo shows the limits in plain words: locked to this line or meter only, max per top-up, max per 30 days, end date.
3. Sign `createMandate`. The agent pays on schedule (Vercel Cron), or straight away when you tap **Pay it now**, which asks your wallet to sign a message.
4. **Turn off** calls `revokeMandate`, which takes effect on-chain immediately and works even if the contract is paused.

---

## 🏗 Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js app<br/>wagmi + viem]
  end
  subgraph Server[Bilo server · Next.js API]
    Q[Quote signer<br/>EIP-712 key, no funds]
    A[Autopay agent<br/>gas-only key]
    V[Receipt verifier]
    D[VTPass delivery]
    S[(Orders + schedules<br/>Upstash / memory)]
  end
  subgraph Aevum[Aevum · QDay testnet]
    BP[BiloPay.sol]
    T[tUSD8 ERC-20]
  end
  UI -- bill details --> Q
  Q -- signed quote --> UI
  UI -- approve, pay, createMandate, revokeMandate --> BP
  BP -- transferFrom --> T
  A -- charge within mandate --> BP
  V -- reads OrderPaid / MandateCreated --> BP
  V --> D
  D -- airtime / data / meter token --> UI
  Q & A & V & D --- S
```

### One-off payment

```mermaid
sequenceDiagram
  autonumber
  actor U as User wallet
  participant B as Bilo server
  participant C as BiloPay (Aevum)
  participant V as VTPass
  U->>B: POST /api/orders (bill, wallet)
  B->>B: Validate, price in tUSD8 (live USD/NGN + fee), sign EIP-712 Quote
  B-->>U: quote {orderId, payer, amount, expiry} + signature
  U->>C: approve(BiloPay, amount)  — exact amount
  U->>C: pay(quote, signature)
  C->>C: check payer, expiry, signature, order unused
  C-->>U: OrderPaid(orderId, payer, amount)
  U->>B: POST /api/orders/:id/pay {txHash}
  B->>C: getTransactionReceipt → decode OrderPaid (from BiloPay only)
  B->>V: pay (request_id saved first)
  V-->>B: delivered (+ token)
```

### Autopay

```mermaid
sequenceDiagram
  autonumber
  actor U as User wallet
  participant B as Bilo server / agent
  participant C as BiloPay (Aevum)
  U->>B: POST /api/autopay/prepare (bill, frequency)
  B-->>U: target string + keccak256, maxPerCharge, periodCap
  U->>C: approve(BiloPay, periodCap × months)
  U->>C: createMandate(targetHash, maxPerCharge, periodCap, 30 days, expiry)
  U->>B: POST /api/autopay (mandateId, txHash, bill, signed amount and frequency)
  B->>C: verify MandateCreated(user, id, targetHash) in that tx
  loop on schedule (cron) or "Pay it now" (wallet-signed)
    B->>C: getMandate → target must match, still active
    B->>C: charge(user, id, orderId, amount)
    C->>C: agent only · ≤ maxPerCharge · ≤ periodCap · not expired · not revoked
    C-->>B: OrderPaid(…, viaMandate = true)
    B->>B: deliver the bill to the locked target only
  end
  U->>C: revokeMandate(id) — instant
```

---

## 📜 The BiloPay contract

[`contracts/src/BiloPay.sol`](contracts/src/BiloPay.sol) · Solidity 0.8.28 · OpenZeppelin 5.0.2 · EVM target `paris`

| Function | Who | What it does |
|---|---|---|
| `pay(Quote q, bytes sig)` | payer | Pays one bill. Checks `msg.sender == q.payer`, the quote hasn't expired, the amount isn't zero, the order id is unused, and the EIP-712 signature is from `quoteSigner`. Pulls tUSD8 to the treasury and emits `OrderPaid`. |
| `createMandate(target, maxPerCharge, periodCap, period, expiry)` | user | Grants autopay for **one** bill target (`keccak256("airtime:mtn:0803…")`). Validates caps, a minimum period of 1 hour, and a future expiry. Mandate ids start at 1. |
| `charge(user, id, orderId, amount)` | agent only | Pays from a mandate. Enforces active, not expired, `amount ≤ maxPerCharge`, rolling 30-day `periodCap`, and an unused order id. Emits `OrderPaid(…, viaMandate=true)`. |
| `revokeMandate(id)` | user | Stops a mandate immediately, **even while paused**. |
| `getMandate`, `remaining` | anyone | Current-period spend and how much the agent could still charge now. |
| `setAgent`, `setQuoteSigner`, `setTreasury`, `pause`, `unpause` | owner | Key rotation and emergency stop. `Ownable2Step` ownership. |

**EIP-712 quote** (domain `BiloPay` / `1` / chainId / contract):

```solidity
Quote(bytes32 orderId,address payer,uint256 amount,uint64 expiry)
```

**Calling it with viem**, which is what the app does in [`lib/client/chain-actions.ts`](lib/client/chain-actions.ts):

```ts
await writeContract(config, { address: TUSD8, abi: erc20Abi, functionName: "approve", args: [BILO_PAY, amount] });
await writeContract(config, {
  address: BILO_PAY, abi: biloPayAbi, functionName: "pay",
  args: [{ orderId, payer, amount, expiry }, signature],
});

// Autopay: lock to one meter, ≤ 3.70 tUSD8 per charge and per 30 days, for 6 months
await writeContract(config, {
  address: BILO_PAY, abi: biloPayAbi, functionName: "createMandate",
  args: [keccak256(toBytes("electricity:ikeja-electric:prepaid:1111111111111")), 3_703_334n, 3_703_334n, 2_592_000n, expiry],
});
```

**Server-side check** in [`lib/server/evm.ts`](lib/server/evm.ts). A payment counts only if the transaction succeeded **and** `BiloPay` itself emitted `OrderPaid` for this order, this payer, and at least the quoted amount. Look-alike events from other contracts are ignored. Autopay orders must also come from the expected mandate.

---

## 🛡 Safety, trust and controls

| Control | How Bilo does it | Stops |
|---|---|---|
| **Least privilege** | Mandates are locked to one bill target hash; the agent key can only call `charge` | The agent paying anything other than what you approved |
| **Spend caps** | `maxPerCharge` + rolling 30-day `periodCap`, enforced on-chain | Runaway or compromised-agent spending |
| **Expiry** | Every mandate has an end date (3, 6 or 12 months) | Forgotten permissions living forever |
| **Instant revoke** | `revokeMandate` is never blocked by `pause` | Being unable to stop autopay |
| **Exact approvals** | One-off: approve the exact amount. Autopay: `periodCap × months` only, never unlimited | Allowance drain |
| **Tamper-proof prices** | EIP-712 quote fixes amount, payer and expiry; the contract verifies it | Paying less than quoted, paying someone else's quote |
| **No replays** | `orderUsed` on-chain + each tx hash claimed by one order (atomic `SET NX`) | Double-spending one payment |
| **No double delivery** | A lock on each order + VTPass `request_id` saved before the call, then re-checked | Charging the provider twice after a timeout |
| **Owner-signed schedules** | Registering needs a `personal_sign` covering the bill, amount and frequency. Repeating it never brings a payment forward | Others changing your amount or schedule |
| **Wallet-signed agent triggers** | "Pay it now" needs a fresh `personal_sign` from the mandate owner (5-minute window, single use) | Others triggering your autopay early |
| **Private bill details** | Phone, meter and customer name are only returned to the wallet owner, who signs to see them | Looking up someone's number from their wallet |
| **Target re-check** | The agent reads `getMandate` and compares target hashes before every charge | A tampered schedule record |
| **Separated keys** | Quote signer holds no funds; agent key holds only gas; owner can rotate both | One leaked key compromising everything |
| **Emergency stop** | `pause()` halts `pay`/`charge` | Incidents |
| **Audit trail** | Every payment and mandate is an on-chain event linked in the UI | "Did the agent really do that?" |
| **Plain-language errors** | Reverts like `OverPeriodCap` are shown as "This month's autopay limit has been reached." | Confused users |

---

## 🧪 Tests

```bash
cd contracts && npm test        # 21 Solidity tests incl. fuzzing (Hardhat 3; also runs under `forge test`)
cd .. && npm test               # 21 app tests: pricing, targets, receipt/mandate checks, VTPass (against a fake sandbox)
npm run e2e                     # full end-to-end against a local chain + the running app
```

**The contract tests cover:** happy paths, replays, tampered amounts, wrong signer, someone else's quote, expiry, zero amounts, mandate validation, per-charge and period caps with period rollover, revoke, expiry, reusing an order id, cross-user mandates, pause (with revoke still working), owner-only admin, agent rotation, and a **fuzz test showing the agent can never exceed the period cap**.

**The end-to-end script** ([`scripts/e2e-local.mts`](scripts/e2e-local.mts)) acts as a real wallet:

```
▶ One-off: ₦500 MTN airtime                     ✓ delivered, treasury +336668
▶ Replay: reuse that transaction                ✓ rejected
▶ Autopay: ₦1,000 Airtel airtime weekly         mandate #1 created
▶ Tampered target: different phone              ✓ rejected
▶ Agent: someone else's signature               ✓ rejected
▶ Agent: run the schedule now                   ✓ paid via charge() and delivered
▶ Cron without the secret                       ✓ refused
▶ Revoke                                        ✓ schedule off; agent refused
All end-to-end checks passed ✅
```

---

## 🚀 Run it yourself

### A. Local, in 5 minutes (no testnet needed)

```bash
npm install && (cd contracts && npm install)

# terminal 1: local chain
cd contracts && npm run node
# terminal 2: mock tUSD8 + BiloPay, writes contracts/deployments/local.json
cd contracts && npm run deploy:local
```

Create `.env.local` from `.env.example`. Use chain id `31337`, RPC `http://127.0.0.1:8545`, the two addresses from `deployments/local.json`, and Hardhat's test keys #1 (quote signer) and #2 (agent) as printed by `npm run node`. Then:

```bash
npm run build && npm start      # http://localhost:3000
npm run e2e                     # APP_URL=http://localhost:3000 if not 3123
```

### B. Aevum testnet

1. Add Aevum to your wallet (chain `44005`, RPC `https://rpc-test.qday.info`) and get tQDAY and tUSD8 from the [faucet](https://faucet.qday.info/en).
2. Create two fresh keys for the server: a **quote signer** and an **agent**. Fund the agent with a little tQDAY for gas.
3. Deploy (tUSD8 and the RPC default to the published Aevum values):
   ```bash
   cd contracts
   DEPLOYER_PRIVATE_KEY=… TREASURY=… QUOTE_SIGNER=<signer address> AGENT=<agent address> \
   npm run deploy:aevum
   ```
4. Verify the source. The script prints a `forge verify-contract … --verifier blockscout` command.
5. Fill in `.env.local` (or Vercel env vars) and deploy the app. Set `CRON_SECRET`; [`vercel.json`](vercel.json) runs `/api/cron/autopay` daily.

### Environment

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_CHAIN_ID`, `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_EXPLORER_URL`, `NEXT_PUBLIC_FAUCET_URL`, `NEXT_PUBLIC_CHAIN_NAME`, `NEXT_PUBLIC_NATIVE_SYMBOL` | Aevum network settings |
| `NEXT_PUBLIC_TUSD8_ADDRESS`, `NEXT_PUBLIC_TUSD8_DECIMALS` | tUSD8 token |
| `NEXT_PUBLIC_BILO_PAY_ADDRESS` | Deployed BiloPay |
| `BILO_QUOTE_SIGNER_KEY` | Signs quotes; must match `BiloPay.quoteSigner`. No funds. |
| `BILO_AGENT_KEY` | Sends `charge`; must match `BiloPay.agent`. Gas only. |
| `CRON_SECRET` | Protects `/api/cron/autopay` |
| `AEVUM_RPC_URL` | Optional private RPC for the server |
| `VTPASS_BASE_URL`, `VTPASS_API_KEY`, `VTPASS_PUBLIC_KEY`, `VTPASS_SECRET_KEY` | VTPass delivery (see below). Blank keys mean simulated delivery; everything on-chain is still real. |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` (or, from the Vercel integration, `KV_REST_API_URL` / `KV_REST_API_TOKEN`) | **Required on Vercel.** Keeps orders and autopay schedules between requests; without it each serverless instance has its own memory |
| `NGN_PER_USD`, `FEE_BPS` | Fallback FX rate and fee (100 = 1%) |

### VTPass delivery

Bilo delivers airtime, data and electricity through the [VTPass API](https://www.vtpass.com/documentation/). Delivery runs in one of three modes:

| Mode | When | Behaviour |
|---|---|---|
| Simulated | No VTPass keys | Delivery is mocked and labelled in the UI; payments are real on-chain |
| Sandbox | `VTPASS_BASE_URL=https://sandbox.vtpass.com/api` | Real API calls. Only VTPass test values succeed: phone `08011111111` (airtime/data), prepaid meter `1111111111111`, postpaid meter `1010101010101`. The UI shows a one-tap "use test number" button. |
| Live | `VTPASS_BASE_URL=https://vtpass.com/api` + funded VTPass wallet | Real top-ups and tokens |

How the integration stays safe:
- `request_id` is in VTPass's required `YYYYMMDDHHmm` Africa/Lagos format, and is saved **before** calling `/pay`.
- Every call has a timeout. A timeout, "no response" or non-JSON answer leaves the order **pending**, and Bilo re-checks the same `request_id` with `/requery`. It never pays twice.
- Tokens are read from `purchased_code`, `token`, `mainToken`, or `/requery`'s `content.transactions.extras`.
- Meters are verified with `/merchant-verify` before payment, and data prices come from `/service-variations`.

---

## ⛓ Testnet deployment

**Network** (from [qday.io/build](https://qday.io/build))

| | |
|---|---|
| Network | Aevum Testnet (QDay) |
| Chain ID | `44005` (`0xABE5`) |
| RPC | `https://rpc-test.qday.info` |
| Explorer | [explorer-test.qday.info](https://explorer-test.qday.info) |
| Faucet | [faucet.qday.info](https://faucet.qday.info/en) (tQDAY gas + tUSD8) |
| Gas token | tQDAY (18 decimals) |

**Contracts**

| Contract | Address |
|---|---|
| tUSD8 (6 decimals) | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |
| **BiloPay** ✅ verified | [`0xf274614C4806300B43e29Cb8639Afd20dB5cEDDB`](https://explorer-test.qday.info/address/0xf274614C4806300B43e29Cb8639Afd20dB5cEDDB?tab=contract) |
| Quote signer (signs prices, holds no funds) | [`0x6Fb001662e6f382ba94795a1D2e14172A0981190`](https://explorer-test.qday.info/address/0x6Fb001662e6f382ba94795a1D2e14172A0981190) |
| Autopay agent (gas only) | [`0x7Cf6BC065a17a3bAC35da5B2f2480096fB0bbE3d`](https://explorer-test.qday.info/address/0x7Cf6BC065a17a3bAC35da5B2f2480096fB0bbE3d) |
| Owner & treasury | [`0x63E5a246937549b3ECcBB410AF42da54F999D172`](https://explorer-test.qday.info/address/0x63E5a246937549b3ECcBB410AF42da54F999D172) |
| Example payment tx (₦500 MTN airtime, delivered via VTPass sandbox) | [`0x9dadc700…21c763`](https://explorer-test.qday.info/tx/0x9dadc700929e404fa996e317939818b6408d0da89136d35afc5244db7321c763) |
| Example autopay `charge` tx (agent pays mandate #5 within its caps) | [`0xb0021ec0…decf9ba`](https://explorer-test.qday.info/tx/0xb0021ec0e313db09797075deb2fceac126dbe6aa0718317f14064e339decf9ba) |
| Agent key rotation (`setAgent`, owner only) | [`0x7e7b2fa2…eb633`](https://explorer-test.qday.info/tx/0x7e7b2fa2715c9236bf062960bd91af0c4435c973e72dff845a8b2d8ba00eb633) |

---

## 🔌 API

| Method & path | Purpose |
|---|---|
| `GET /api/config` | Rate, fee, delivery mode, whether contracts and agent are configured |
| `GET /api/plans?network=mtn` | Data bundles (server-priced) |
| `POST /api/meter` | Verify a meter and return the owner's name |
| `POST /api/orders` | Create an order. Returns `payment.quote` + `payment.signature` for `BiloPay.pay` |
| `POST /api/orders/:id/pay` `{ txHash }` | Attach and verify the on-chain payment, then deliver |
| `GET /api/orders/:id` | Order status (re-checks and re-queries as needed) |
| `POST /api/autopay/prepare` | Target string + hash and suggested caps for a mandate |
| `POST /api/autopay` | Register a mandate (verified against `MandateCreated`). Needs `issuedAt` and the owner's `signature` |
| `GET /api/autopay?wallet=` | Mandate IDs and on/off status for a wallet. No bill details |
| `POST /api/autopay/list` | Full schedules for the owner. Needs `{ wallet, issuedAt, signature }` |
| `POST /api/autopay/:id/run` | "Pay it now". Needs `{ wallet, issuedAt, signature }` |
| `GET /api/cron/autopay` | Runs due schedules (`Authorization: Bearer $CRON_SECRET`) |

---

## ⚠️ Known constraints

- **FX:** tUSD8 is treated as $1 and naira are priced from the official USD/NGN rate. Mandates include a 10% buffer per top-up for rate moves.
- **Delivery:** without VTPass keys, delivery is simulated (clearly labelled in the UI). Payments and mandates are real on-chain.
- **Refunds:** if a provider fails after payment, the order is marked failed with an on-chain receipt. Refunds are handled manually for now.
- **Gas:** users pay gas (tQDAY) for `approve`, `pay`, `createMandate` and `revokeMandate`; the agent pays gas for `charge`.
- **EVM target:** compiled for `paris` (no `PUSH0`/`MCOPY`) for the widest EVM compatibility.

## 🗺 Roadmap

- [x] One-off tUSD8 payments with EIP-712 quotes
- [x] Target-locked, capped, expiring, revocable autopay mandates and agent
- [x] Responsive UI, plain-language errors, explorer links
- [ ] **ERC-8004** agent identity and reputation for the Bilo agent, so users can check who is paying on their behalf
- [ ] **Smart accounts and scoped session keys** for gasless autopay setup
- [ ] Low-balance triggers ("top up when airtime < ₦200") through carrier balance APIs
- [ ] Cable TV (DStv, GOtv) and exam PINs (WAEC, JAMB); merchant payouts for bill agents
- [ ] Mainnet with a licensed stablecoin-to-naira settlement partner

## 💼 Business model

A small service fee (1% by default, `FEE_BPS`) on each bill, plus margin from VTPass commission. Distribution: crypto-native Nigerians and diaspora families paying bills for relatives back home, through wallets and community channels. Autopay turns one-off users into recurring revenue.

---

## Project structure

```
contracts/          BiloPay.sol, MockTUSD8.sol, Solidity tests, deploy scripts (Hardhat 3 + Foundry layout)
app/api/            orders · autopay · cron · plans · meter · config
components/         BiloApp, AutopayList, OrderTracker, WalletButton, Providers
lib/                chain config, ABI, money maths, bill targets
lib/server/         evm (quotes, receipts, mandates), orders, autopay agent, vtpass, store, rates
lib/client/         wallet actions (approve, pay, createMandate, revoke) + friendly errors
scripts/            local end-to-end check
tests/              app unit tests
```

## 👩🏾‍💻 Team

Ifeoluwa Sanni and Oluwakemi Atoyebi

## 📄 License

[MIT](LICENSE) © 2026
