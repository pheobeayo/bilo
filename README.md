# Bilo

**Pay Nigerian bills with USDC on Solana.** Connect Phantom, Solflare or Backpack, pick airtime, a data bundle or an electricity meter, sign one transaction, and the bill is paid. Electricity tokens come back on screen within seconds.

![Bilo](docs/screenshot-desktop.png)

Built for the **Dev3pack Global Hackathon (Solana), 27–29 November 2026**.

## The problem

Nigerians holding stablecoins still have to sell to naira on a P2P desk, wait for the bank transfer, then open another app to buy airtime or a meter token. Small, frequent bills make that friction painful. Bilo turns it into one wallet signature.

## How it works

```
Wallet ──(1 tx: USDC transfer + memo "bilo:<orderId>")──▶ Bilo treasury USDC account
                                                                │
                      server reads the tx from Solana and checks │ signer · memo · amount · mint · time
                                                                ▼
                                                    VTPass ──▶ airtime / data / meter token
```

1. **Quote.** The server prices the bill in USDC using the live USD/NGN rate plus a small fee. Data-plan prices always come from the provider's catalogue, never from the browser. The quote holds for 15 minutes.
2. **Pay.** The wallet signs a single transaction with three instructions: create the treasury's USDC account if needed (idempotent), `transferChecked` the exact USDC amount, and an SPL Memo that ties the transfer to one order.
3. **Verify.** The server fetches the transaction at `confirmed` and accepts it only if all of these hold:
   - it succeeded
   - the ordering wallet signed it
   - the memo matches the order
   - the treasury's USDC balance rose by at least the quote
   - it happened after the order was created
4. **Deliver.** The server calls VTPass. It saves the `request_id` before the call, so a retry re-queries VTPass instead of paying twice.

**Safety rails**
- Each transaction signature can be claimed by only one order.
- A lock on each order stops two requests from delivering the same order.
- Amounts are bigint base units, rounded up so the treasury is never short.
- Per-IP rate limits on every endpoint.

There are no custom programs to audit. Bilo uses SPL Token and SPL Memo, which already run on every Solana cluster.

## Run it

```bash
npm install
cp .env.example .env.local     # set NEXT_PUBLIC_TREASURY_WALLET at minimum
npm run dev                     # http://localhost:3000
```

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_TREASURY_WALLET` | Wallet that receives USDC (its token account is derived) |
| `NEXT_PUBLIC_USDC_MINT` | Defaults to Circle devnet USDC `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| `NEXT_PUBLIC_SOLANA_RPC` / `SOLANA_RPC` | Public and server RPC URLs |
| `VTPASS_API_KEY`, `VTPASS_PUBLIC_KEY`, `VTPASS_SECRET_KEY` | VTPass sandbox keys. Leave these blank to run in **simulated delivery** mode. |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | Optional persistence. Needed on Vercel, because the in-memory store resets between function calls. |
| `NGN_PER_USDC`, `FEE_BPS` | Fallback rate and fee (100 = 1%) |

**Testing on devnet**
- Get devnet SOL: `solana airdrop 1` or faucet.solana.com
- Get devnet USDC: faucet.circle.com (pick Solana Devnet)
- VTPass sandbox test values: phone `08011111111` (success), prepaid meter `1111111111111`

```bash
npm test          # unit tests: pricing, phone/network detection, VTPass parsing, on-chain verification rules
npm run typecheck
```

## Deploy

On Vercel: import the repo, add the env vars, and add an Upstash Redis integration (free tier) for `UPSTASH_*`.

## Stack

Next.js 15 (App Router) · @solana/web3.js · @solana/spl-token · Solana Wallet Adapter (Wallet Standard) · Tailwind · Zod · VTPass

## Roadmap

- Solana Pay QR codes, so mobile wallets can pay without connecting
- Jupiter swap-in, to pay with SOL or any SPL token
- Mainnet launch with a USDC-to-naira settlement partner
- Bill reminders and scheduled payments
- Cable TV (DStv, GOtv) and exam PINs (WAEC, JAMB)

## License

MIT © 2026 Ifeoluwa Ayo Sanni
