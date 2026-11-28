# Dev3pack Global Hackathon: submission notes

**Project:** Bilo
**Tagline:** Pay Nigerian airtime, data and electricity bills with USDC on Solana, in one signature.
**Track:** Payments / real-world utility on Solana

## Short description (about 50 words)
Bilo lets anyone holding USDC on Solana pay Nigerian bills directly: airtime, data bundles and prepaid electricity tokens. Connect a wallet, pick a bill, sign one transaction. The server checks the payment on-chain (signer, memo, amount, mint) and delivers through VTPass in seconds. There's no P2P desk and no waiting for a bank transfer.

## Why Solana
- Payments are worth fractions of a cent to a few dollars, so fees have to be close to zero
- Confirmation takes under a second, so a meter token can show up while the user is still on the page
- USDC is native on Solana, and Wallet Standard covers Phantom, Solflare and Backpack
- The SPL Memo program links each payment to one order on-chain, so there's no custom program to deploy or audit

## What works today
- Airtime for all four networks, with the network detected from the phone number
- Data bundles, priced from the provider catalogue
- Electricity for all 12 distributors, with meter-owner verification before payment
- USDC payments on devnet, with on-chain checks and protection against replays and double-delivery
- Live order tracking with a Solana Explorer link
- 8 unit tests covering pricing and the verification rules

## Demo script (2 minutes)
1. Open Bilo and connect Phantom on devnet.
2. Choose Electricity, then Abuja Electric. Enter meter `1111111111111` and tap Verify; the customer name appears.
3. Enter ₦5,000. The USDC price appears.
4. Tap Pay and approve in Phantom. The tracker moves through Signed, Confirmed on Solana, Delivering and Done, and the token appears.
5. Open the Explorer link and point out the USDC transfer and the `bilo:<orderId>` memo.

## Team
Ifeoluwa (Phoebe) Ayo Sanni. Full-stack and blockchain developer, Abuja, Nigeria. GitHub @pheobeayo
