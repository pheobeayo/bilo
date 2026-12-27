# BiloPay contract

`0xf274614C4806300B43e29Cb8639Afd20dB5cEDDB` on Aevum testnet (chain ID `44005`). [Verified source](https://explorer-test.qday.info/address/0xf274614C4806300B43e29Cb8639Afd20dB5cEDDB?tab=contract).

Amounts are tUSD8 base units with 6 decimals. Times are Unix seconds.

## Functions

| Function | Who can call it | What it does |
|---|---|---|
| `pay(Quote q, bytes signature)` | The quote's payer | Pays one order with a quote signed by Bilo |
| `createMandate(bytes32 target, uint128 maxPerCharge, uint128 periodCap, uint64 period, uint64 expiry)` | Anyone, for their own wallet | Creates an autopay permission. IDs start at 1 for each wallet |
| `revokeMandate(uint256 id)` | The mandate's owner | Ends it, even while the contract is paused |
| `charge(address user, uint256 id, bytes32 orderId, uint256 amount)` | Bilo's agent only | Pays an order from a mandate |
| `getMandate(address user, uint256 id)` | Anyone | Reads a mandate and its spend this period |
| `remaining(address user, uint256 id)` | Anyone | Most the agent could charge now |
| `mandateCount(address user)` | Anyone | Number of mandates created |
| `orderUsed(bytes32 orderId)` | Anyone | Whether an order is already paid |

Both `pay` and `charge` move tUSD8 from the user to Bilo's treasury, so the user must first `approve` BiloPay on the tUSD8 contract.

`createMandate` needs `0 < maxPerCharge ≤ periodCap`, a `period` of at least one hour, and an `expiry` in the future.

## ABI

For viem's `parseAbi`:

```js
[
  "struct Quote { bytes32 orderId; address payer; uint256 amount; uint64 expiry; }",
  "struct Mandate { bytes32 target; uint128 maxPerCharge; uint128 periodCap; uint128 spentInPeriod; uint64 period; uint64 periodStart; uint64 expiry; bool active; }",
  "function pay(Quote q, bytes signature)",
  "function createMandate(bytes32 target, uint128 maxPerCharge, uint128 periodCap, uint64 period, uint64 expiry) returns (uint256 id)",
  "function revokeMandate(uint256 id)",
  "function charge(address user, uint256 id, bytes32 orderId, uint256 amount)",
  "function getMandate(address user, uint256 id) view returns (Mandate m)",
  "function remaining(address user, uint256 id) view returns (uint256)",
  "function mandateCount(address user) view returns (uint256)",
  "function orderUsed(bytes32 orderId) view returns (bool)",
  "event OrderPaid(bytes32 indexed orderId, address indexed payer, uint256 amount, uint256 indexed mandateId, bool viaMandate)",
  "event MandateCreated(address indexed user, uint256 indexed id, bytes32 target, uint128 maxPerCharge, uint128 periodCap, uint64 period, uint64 expiry)",
  "event MandateRevoked(address indexed user, uint256 indexed id)",
  "error NotPayer()",
  "error QuoteExpired()",
  "error BadSignature()",
  "error OrderAlreadyPaid()",
  "error ZeroAmount()",
  "error NotAgent()",
  "error InvalidMandate()",
  "error MandateInactive()",
  "error MandateExpired()",
  "error OverChargeCap()",
  "error OverPeriodCap()",
  "error EnforcedPause()",
]
```

## Quotes

Only Bilo's server can sign a valid quote. Get one from `POST /api/orders`, and pass its values to `pay` unchanged.

- EIP-712 domain: name `BiloPay`, version `1`, chain ID `44005`, and the BiloPay address
- Type: `Quote(bytes32 orderId,address payer,uint256 amount,uint64 expiry)`

## Bill targets

A mandate stores the `keccak256` hash of a text target. Use `targetHash` from `POST /api/autopay/prepare`. To check it yourself, hash the text in this format:

| Bill | Target |
|---|---|
| Airtime | `airtime:mtn:08011111111` |
| Data | `data:mtn:08011111111:<plan code>` |
| Electricity | `electricity:abuja-electric:prepaid:1111111111111` |

Phone numbers are in the 11-digit local format.

## Errors

| Error | Cause | What to do |
|---|---|---|
| `NotPayer` | Sent from a different wallet than the quote's | Use the wallet that created the order |
| `QuoteExpired` | More than 15 minutes since the order was created | Create a new order |
| `BadSignature` | Quote values were changed, or it is the wrong network | Pass the quote unchanged |
| `OrderAlreadyPaid` | This order was already paid | Do not pay again. Check the order |
| `InvalidMandate` | A limit, period or end date is not allowed | Use the values from `prepare` |
| `MandateInactive` | Never created, or already revoked | Check the mandate ID |
| `EnforcedPause` | Payments are paused | Try later. Revoking still works |
| `ERC20InsufficientAllowance` | The tUSD8 approval is too low | Approve the amount |
| `ERC20InsufficientBalance` | Not enough tUSD8 | Use the faucet |

`NotAgent`, `MandateExpired`, `OverChargeCap` and `OverPeriodCap` only come from `charge`. See [When a charge fails](autopay.md#when-a-charge-fails).
