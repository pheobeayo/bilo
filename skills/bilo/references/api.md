# API reference

Base URL: `https://bilo-tan.vercel.app`. Requests and responses are JSON. No API key is needed.

Errors return `{ "error": "message" }`. The message is written for people, so show it to the user as it is.

| Code | Meaning |
|---|---|
| `400` | Invalid input, or a rule was not met |
| `404` | Order not found |
| `429` | Too many requests. Wait a minute |
| `500` | Server error. Also returned by `/api/plans` for an unknown network |

## Endpoints

| Endpoint | Purpose | Requests per minute, per IP |
|---|---|---|
| `GET /api/config` | Rate, fee, delivery mode and setup status | No limit |
| `GET /api/plans?network=` | Data bundles | 60 |
| `POST /api/meter` | Check a meter and get its owner's name | 20 |
| `POST /api/orders` | Create an order and get a signed quote | 10 |
| `POST /api/orders/:id/pay` | Submit a payment and start delivery | 30 |
| `GET /api/orders/:id` | Order status | 120 |
| `POST /api/autopay/prepare` | Target and limits for a mandate | 20 |
| `POST /api/autopay` | Register a mandate | 10 |
| `GET /api/autopay?wallet=` | Mandate IDs and on/off status | 60 |
| `POST /api/autopay/list` | Full schedules, for the owner | 60 |
| `POST /api/autopay/:id/run` | Pay a schedule now | 6 |

`GET /api/cron/autopay` is for Bilo's own scheduler and needs a server secret.

### GET /api/config

| Field | Meaning |
|---|---|
| `ngnPerUsd`, `rateSource` | Naira per dollar, and where the rate came from |
| `feeBps` | Bilo's fee. `100` is 1% |
| `deliveryMode` | `live`, `sandbox` or `simulated` |
| `contractsConfigured` | Whether payments can work |
| `autopayAgentConfigured`, `autopayAgent` | Whether autopay can work, and the agent's address |

### GET /api/plans

`network` is `mtn`, `airtel`, `glo` or `9mobile`.

```json
{ "plans": [{ "code": "mtn-10mb-100", "name": "…", "amountNgn": 100 }], "simulated": false }
```

Plan codes change, so fetch them each time.

### POST /api/meter

```json
{ "disco": "abuja-electric", "meterNumber": "1111111111111", "meterType": "prepaid" }
```

Returns `{ "ok": true, "customerName": "…", "address": "…" }`. A meter that cannot be verified returns `{ "ok": false, "reason": "…" }` with code `200`, so check `ok`.

### POST /api/orders

Send one of these, with whole-naira amounts:

```json
{ "kind": "airtime", "wallet": "0x…", "provider": "mtn", "phone": "08011111111", "amountNgn": 500 }
```
```json
{ "kind": "data", "wallet": "0x…", "provider": "mtn", "phone": "08011111111", "variationCode": "<plan code>" }
```
```json
{ "kind": "electricity", "wallet": "0x…", "provider": "abuja-electric", "phone": "08011111111", "meterNumber": "1111111111111", "meterType": "prepaid", "amountNgn": 2000 }
```

- `phone` accepts `0803…`, `803…` and `+234803…`. For electricity it is the contact number.
- `meterNumber` is 6 to 13 digits. `meterType` is `prepaid` or `postpaid`.
- The wallet that pays must be the `wallet` in the request.

The response has the [order](#order-fields) and what the wallet needs to pay it:

```json
{
  "order": { "id": "…", "status": "awaiting_payment", "units": "361937" },
  "payment": {
    "contract": "0xf274614C4806300B43e29Cb8639Afd20dB5cEDDB",
    "token": "0x456569838f1d43009A91ebA4263147Afd7233483",
    "quote": { "orderId": "0x…", "payer": "0x…", "amount": "361937", "expiry": 1798400000 },
    "signature": "0x…"
  }
}
```

### POST /api/orders/:id/pay

Send `{ "txHash": "0x…" }`. Returns `{ "order": … }`.

- Sending the same hash again is safe.
- A hash can only be used for one order, and an order accepts only one hash.
- An `expired` order is still accepted if its payment went through on-chain.

### POST /api/autopay/prepare

Send the bill fields from `POST /api/orders` without `wallet`, plus `everyDays` (1 to 31).

| Field | Meaning |
|---|---|
| `target`, `targetHash` | The bill the mandate is locked to, and its hash for `createMandate` |
| `unitsPerCharge` | Today's price in tUSD8 base units |
| `maxPerCharge`, `periodCap` | Suggested limits, in base units |
| `periodSeconds` | `2592000` (30 days) |
| `chargesPerPeriod` | Most payments in one period |
| `amountNgn`, `customerName`, `variationName` | Details to show the user |

### POST /api/autopay

Send the same bill fields and `everyDays`, plus `wallet`, `mandateId`, `txHash` (the `createMandate` transaction), `issuedAt` and `signature`. The bill must match the mandate's target, and the signature must cover the amount and frequency. See [Set it up](autopay.md#set-it-up) for the message to sign, which is valid for 5 minutes. Returns `{ "schedule": … }`, with an `id` of `<wallet in lowercase>-<mandateId>`.

### GET /api/autopay

Returns `{ "schedules": [{ "id", "wallet", "mandateId", "active", "createdTx" }] }`. It leaves out bill details, because anyone can call it.

### POST /api/autopay/list

Send `{ "wallet": "0x…", "issuedAt": 1798400000000, "signature": "0x…" }`. See [Check it](autopay.md#check-it) for the message to sign, which is valid for one hour. Returns `{ "schedules": [ … ] }` with full details.

### POST /api/autopay/:id/run

Send `{ "wallet": "0x…", "issuedAt": 1798400000000, "signature": "0x…" }`. See [Pay it now](autopay.md#pay-it-now) for the message to sign. Returns `{ "order": … }`.

## Order fields

| Field | Meaning |
|---|---|
| `id`, `chainOrderId` | Short ID for people, and the ID used on-chain |
| `status` | See the [status table](../SKILL.md#4-report-the-result) |
| `amountNgn`, `rateNgnPerUsd`, `feeBps` | How the price was worked out |
| `units`, `decimals` | tUSD8 price in base units. `361937` with 6 decimals is 0.361937 |
| `providerName`, `customerName`, `variationName` | Names to show the user |
| `txHash` | The payment |
| `token` | Prepaid electricity token |
| `simulated` | `true` if delivery was mocked. It is `false` in `sandbox`, so use `deliveryMode` to tell whether delivery is real |
| `mandateId`, `scheduleId` | Set when autopay paid the order |
| `error` | Why it failed |
| `quoteExpiry` | Unix time in **seconds** |
| `createdAt`, `expiresAt`, `updatedAt` | Unix time in **milliseconds** |

## Electricity companies

| ID | Company | Area |
|---|---|---|
| `ikeja-electric` | Ikeja Electric | Lagos (IKEDC) |
| `eko-electric` | Eko Electric | Lagos (EKEDC) |
| `abuja-electric` | Abuja Electric | FCT, Niger, Kogi, Nasarawa |
| `kano-electric` | Kano Electric | Kano, Katsina, Jigawa |
| `portharcourt-electric` | Port Harcourt Electric | Rivers, Bayelsa, Cross River, Akwa Ibom |
| `jos-electric` | Jos Electric | Plateau, Bauchi, Benue, Gombe |
| `kaduna-electric` | Kaduna Electric | Kaduna, Kebbi, Sokoto, Zamfara |
| `enugu-electric` | Enugu Electric | Enugu, Abia, Anambra, Ebonyi, Imo |
| `ibadan-electric` | Ibadan Electric | Oyo, Ogun, Osun, Kwara |
| `benin-electric` | Benin Electric | Edo, Delta, Ondo, Ekiti |
| `aba-electric` | Aba Electric | Aba |
| `yola-electric` | Yola Electric | Adamawa, Borno, Taraba, Yobe |
