<p align="center">
  <img src="docs/banner.png" alt="Bilo: pay Nigerian bills with USDC on Solana" width="100%" />
</p>

<h1 align="center">Bilo</h1>

<p align="center">
  <b>Pay Nigerian airtime, data and electricity bills with USDC on Solana, in one wallet signature.</b>
</p>

<p align="center">
  <img alt="Solana" src="https://img.shields.io/badge/Solana-devnet-9945FF?logo=solana&logoColor=white" />
  <img alt="USDC" src="https://img.shields.io/badge/USDC-SPL%20Token-2775CA" />
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" />
  <img alt="Tests" src="https://img.shields.io/badge/tests-8%20passing-C6F24E" />
  <img alt="License" src="https://img.shields.io/badge/license-MIT-lightgrey" />
</p>

<p align="center">
  <b>Dev3pack Global Hackathon · Solana · 27–29 November 2026</b><br/>
  <a href="https://bilo-tan.vercel.app/"><b>Live app</b></a> ·
  <a href="https://www.loom.com/share/ecf9ec3211ca4612b5b9a801cc42faf7"><b>Demo video</b></a> ·
  <a href="#-try-it-in-2-minutes">Try it</a> ·
  <a href="#-how-it-works">How it works</a> ·
  <a href="#-why-solana">Why Solana</a> ·
  <a href="#-security-model">Security</a> ·
  <a href="#-for-judges">For judges</a>
</p>

---

## ⚡ TL;DR

You hold USDC. You need airtime, a data bundle or electricity units. With **Bilo** you connect a Solana wallet, pick the bill and sign **once**. Bilo checks the payment on-chain and delivers the bill within seconds. A prepaid meter token appears right on the page.

There's no P2P desk, no waiting for naira to reach your bank, and no second app.

| | |
|---|---|
| 🌐 **Live app** | **[bilo-tan.vercel.app](https://bilo-tan.vercel.app/)** |
| 🎬 **Demo video** | **[Watch the walkthrough on Loom](https://www.loom.com/share/ecf9ec3211ca4612b5b9a801cc42faf7)** |
| 🧾 **Network** | Solana devnet · Circle devnet USDC |

---

## 🔥 The problem

Nigeria runs on prepaid. Airtime, data and electricity units are bought **often and in small amounts**, sometimes several times a week.

A growing number of Nigerians keep their savings in stablecoins. Spending them on an everyday bill still means:

1. selling USDC to a P2P trader
2. waiting for the naira transfer, and hoping it arrives
3. opening a banking or bill app to finally buy the airtime or meter token

That's three apps, a counterparty risk and a wait, all for a ₦500 top-up. That much friction for a small bill keeps stablecoins from being used day to day.

## 💡 The solution

**Bilo turns "crypto to bill paid" into one signature.**

<p align="center">
  <img src="docs/screenshot-desktop.png" alt="Bilo on desktop" width="72%" />
</p>

<table>
  <tr>
    <td align="center"><img src="docs/screenshot-mobile.png" width="230" alt="Bilo on mobile" /><br/><sub>Pick a bill</sub></td>
    <td align="center"><img src="docs/screenshot-wallets.png" width="230" alt="Wallet picker" /><br/><sub>Connect any Solana wallet</sub></td>
    <td align="center"><img src="docs/screenshot-token.png" width="230" alt="Delivered electricity token" /><br/><sub>Token delivered</sub></td>
  </tr>
</table>

- 📱 **Airtime** for MTN, Airtel, Glo and 9mobile, with the network detected from the phone number
- 📶 **Data bundles**, priced from the provider's live catalogue
- ⚡ **Electricity** for all **12** Nigerian distributors, prepaid and postpaid, with the **meter owner checked before you pay**
- 👛 **Any Wallet Standard wallet**: Phantom, Solflare, Backpack and others
- 🔎 **Live order tracker**: Signed → Confirmed on Solana → Delivering → Done, linked to Solana Explorer
- 📲 **Works on any screen**, from a 320px phone to a wide desktop

---

## 🛠 How it works

```mermaid
sequenceDiagram
    autonumber
    actor U as User (Phantom / Solflare)
    participant B as Bilo app (Next.js)
    participant S as Solana
    participant V as VTPass

    U->>B: Pick bill (airtime / data / meter)
    B->>B: Validate + price in USDC (live USD/NGN + fee)
    B-->>U: Quote locked for 15 min + memo bilo:orderId
    U->>S: ONE tx: create treasury ATA (idempotent) + transferChecked USDC + SPL Memo
    U->>B: Submit tx signature
    B->>S: getParsedTransaction(signature, "confirmed")
    B->>B: Verify signer · memo · mint · amount · time · not reused
    B->>V: Pay bill (request_id saved first, so no double charge)
    V-->>B: Delivered (+ meter token)
    B-->>U: ✅ Done, with the token on screen
```

**1. Quote.** The server prices the bill in USDC from the live USD/NGN rate plus a small fee. It never trusts a price sent by the browser: data-plan prices come from the provider's catalogue, and all money maths uses whole-number `bigint` amounts, **rounded up** so the treasury is never short.

**2. Pay.** The wallet signs one transaction with three instructions:

| # | Instruction | Why |
|---|---|---|
| 1 | `createAssociatedTokenAccountIdempotent` | Payment works even if the treasury's USDC account doesn't exist yet |
| 2 | SPL Token `transferChecked` | Exact USDC amount, with mint and decimals checked by the token program |
| 3 | SPL Memo `bilo:<orderId>` | Ties this transfer to exactly one order, on-chain and publicly checkable |

**3. Verify.** The server reads the transaction from Solana and checks it ([`lib/server/verify.ts`](lib/server/verify.ts)).

**4. Deliver.** Bilo calls VTPass to top up the line or issue the meter token. It saves the `request_id` **before** calling VTPass, so a retry looks up the existing order rather than paying twice.

> **No custom program needed.** Bilo uses SPL Token and SPL Memo, which already run on every Solana cluster, so there's no new contract to audit.

---

## 🟣 Why Solana

| Need | What Solana gives Bilo |
|---|---|
| Payments of a few hundred naira | Fees well under a cent, so the bill isn't eaten by gas |
| "My token, now" | Confirmation in under a second, so the token appears while the user is still on the page |
| Stablecoin people actually hold | USDC is native on Solana, with no bridging step for the user |
| Easy wallet onboarding | Wallet Standard support: Phantom, Solflare and Backpack work with no extra setup |
| Payments the server can match to orders | Each SPL Memo is a publicly checkable link from a transfer to an order |

---

## 🔐 Security model

A payment is accepted **only if all of these hold**:

| Check | Stops |
|---|---|
| Transaction landed with no error at `confirmed` | Failed or dropped transactions |
| The **ordering wallet signed** it | Someone claiming another person's payment |
| The memo is exactly `bilo:<orderId>` | Reusing one transfer for a different order |
| The treasury's **USDC balance went up** by at least the quote (from pre/post token balances) | Underpaying, wrong token, or paying a different account |
| `blockTime` is after the order was created | Replaying an old transaction |
| Each **signature can be claimed by one order only** (atomic `SET NX`) | Double-spending one payment |
| A **lock on each order** during verify and deliver | Two tabs or retries delivering twice |
| VTPass `request_id` saved before the call, then looked up again | Being charged twice by the provider after a network error |
| Per-IP rate limits on every endpoint | Spam and abuse |
| Zod validation; prices and meter checks done on the server | Tampered requests from the browser |

---

## 🚀 Try it in 2 minutes

```bash
git clone https://github.com/pheobeayo/bilo.git && cd bilo
npm install
cp .env.example .env.local        # set NEXT_PUBLIC_TREASURY_WALLET
npm run dev                        # → http://localhost:3000
```

**Get devnet funds**
1. In Phantom, turn on **Settings → Developer Settings → Testnet mode** and choose **Solana Devnet**.
2. Create two accounts: a **Treasury** (paste its address into `.env.local`) and a **Customer**.
3. Fund the Customer with devnet SOL from [faucet.solana.com](https://faucet.solana.com) and devnet USDC from [faucet.circle.com](https://faucet.circle.com).

**Demo path**
1. Choose **Electricity**, then **Abuja Electric**. Enter meter `1111111111111` and tap **Verify** to see the customer name.
2. Enter **₦5,000**, tap **Pay**, and approve in Phantom.
3. Watch the tracker reach ✅ and the token appear.
4. Open the Explorer link to see the USDC transfer and the `bilo:<orderId>` memo.

> With no VTPass keys set, Bilo runs in **simulated delivery mode**. Everything on-chain is real, and only the final airtime or token step is mocked, so anyone can run the full flow.

### Environment

| Variable | Required | Purpose |
|---|:---:|---|
| `NEXT_PUBLIC_TREASURY_WALLET` | ✅ | Wallet that receives USDC (its token account is derived automatically) |
| `NEXT_PUBLIC_USDC_MINT` | | Defaults to Circle devnet USDC `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| `NEXT_PUBLIC_SOLANA_RPC` | | Browser RPC. Defaults to `https://api.devnet.solana.com` |
| `SOLANA_RPC` | | Server RPC for verification (use a private Helius or QuickNode URL here) |
| `VTPASS_API_KEY` / `VTPASS_PUBLIC_KEY` / `VTPASS_SECRET_KEY` | | VTPass sandbox keys for real delivery. Leave blank for simulated mode. |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | on Vercel | Saves orders between requests. Without it, Bilo uses an in-memory store. |
| `NGN_PER_USDC` / `FEE_BPS` | | Backup rate if the live rate fails, and fee in basis points (100 = 1%) |

VTPass sandbox test values: phone `08011111111`, prepaid meter `1111111111111`.

### Deploy to Vercel
1. Import the repo at vercel.com/new and add the environment variables.
2. Add the **Upstash Redis** integration (free tier).
3. Deploy.

---

## 🧪 Tests

```bash
npm test          # 8 tests
npm run typecheck # strict TypeScript
```

The tests cover:
- naira-to-USDC conversion with fee and round-up
- phone number cleanup and network detection
- the VTPass request-ID format and response handling
- the rate limiter
- **every on-chain verification rule** against hand-built parsed transactions: correct payment, failed transaction, wrong memo, underpayment, wrong signer, old transaction, and transaction not found yet

---

## 🧭 For judges

The parts most worth reading:

| What | Where |
|---|---|
| On-chain payment verification | [`lib/server/verify.ts`](lib/server/verify.ts) |
| Order lifecycle, replay protection, no double delivery | [`lib/server/orders.ts`](lib/server/orders.ts) |
| Building the transaction (ATA + transferChecked + memo) | [`components/BiloApp.tsx`](components/BiloApp.tsx) (the `pay()` function) |
| Whole-number USDC pricing | [`lib/money.ts`](lib/money.ts) |
| VTPass integration and simulated mode | [`lib/server/vtpass.ts`](lib/server/vtpass.ts) |
| Tests for the verification rules | [`tests/core.test.ts`](tests/core.test.ts) |

### Project structure

```
app/
  api/            config · plans · meter · orders · orders/[id] · orders/[id]/pay
  page.tsx        landing + payment flow
components/
  BiloApp.tsx     bill forms, quote, wallet transaction
  OrderTracker.tsx live status, token, explorer link
  WalletProviders.tsx  Wallet Standard / Wallet Adapter
lib/
  catalog.ts      networks, prefixes, 12 distributors
  money.ts        bigint USDC maths
  solana.ts       mint, treasury ATA, memo helpers
  server/         verify · orders · vtpass · rates · store · limits
tests/
```

---

## 🗺 Roadmap

- [x] Airtime, data and electricity, paid in USDC on devnet
- [x] On-chain verification with replay protection
- [x] Wallet Standard support and a responsive UI
- [ ] **Solana Pay** QR codes, so any mobile wallet can pay without connecting
- [ ] **Jupiter** swap-in, to pay with SOL, BONK or any SPL token
- [ ] Cable TV (DStv, GOtv, StarTimes) and exam PINs (WAEC, NECO, JAMB)
- [ ] Recurring bills and low-balance reminders
- [ ] Mainnet launch with a licensed USDC-to-naira settlement partner

---

## 👩🏾‍💻 Team

**Ifeoluwa (Phoebe) Ayo Sanni**, full-stack and blockchain engineer, Abuja 🇳🇬
GitHub [@pheobeayo](https://github.com/pheobeayo) · [Portfolio](https://ifeoluwaayosanni.vercel.app) · [LinkedIn](https://linkedin.com/in/ifeoluwa-sanni)

## 📄 License

[MIT](LICENSE) © 2026 Ifeoluwa Ayo Sanni
