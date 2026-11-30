// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title BiloPay
/// @notice Pays Nigerian bills (airtime, data, electricity) in tUSD8 on Aevum.
///
/// Two ways to pay:
///  1. `pay`    – the user pays one bill with a quote signed by Bilo's server.
///                The signature fixes the amount, payer and expiry, so the browser cannot change them.
///  2. `charge` – Bilo's autopay agent pays a recurring bill from a *mandate* the user created.
///                A mandate is a least-privilege permission: it is locked to one bill target (a phone
///                line or meter), has a per-charge cap, a per-period cap and an expiry, and the user
///                can revoke it at any time. The agent can never move more than the mandate allows.
///
/// Every order id can be paid once, and every payment emits `OrderPaid`, which Bilo's server reads
/// before delivering the bill.
contract BiloPay is EIP712, Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------- types

    struct Quote {
        bytes32 orderId;
        address payer;
        uint256 amount;
        uint64 expiry;
    }

    struct Mandate {
        bytes32 target; // keccak256 of the bill target, e.g. "airtime:mtn:08031234567"
        uint128 maxPerCharge;
        uint128 periodCap;
        uint128 spentInPeriod;
        uint64 period; // seconds
        uint64 periodStart;
        uint64 expiry;
        bool active;
    }

    // ---------------------------------------------------------------- storage

    bytes32 public constant QUOTE_TYPEHASH =
        keccak256("Quote(bytes32 orderId,address payer,uint256 amount,uint64 expiry)");
    uint64 public constant MIN_PERIOD = 1 hours;

    IERC20 public immutable token;
    address public treasury;
    address public quoteSigner;
    address public agent;

    mapping(bytes32 orderId => bool) public orderUsed;
    mapping(address user => mapping(uint256 id => Mandate)) private _mandates;
    mapping(address user => uint256) public mandateCount;

    // ---------------------------------------------------------------- events

    event OrderPaid(
        bytes32 indexed orderId, address indexed payer, uint256 amount, uint256 indexed mandateId, bool viaMandate
    );
    event MandateCreated(
        address indexed user,
        uint256 indexed id,
        bytes32 target,
        uint128 maxPerCharge,
        uint128 periodCap,
        uint64 period,
        uint64 expiry
    );
    event MandateRevoked(address indexed user, uint256 indexed id);
    event TreasuryUpdated(address treasury);
    event QuoteSignerUpdated(address signer);
    event AgentUpdated(address agent);

    // ---------------------------------------------------------------- errors

    error ZeroAddress();
    error NotPayer();
    error QuoteExpired();
    error BadSignature();
    error OrderAlreadyPaid();
    error ZeroAmount();
    error NotAgent();
    error InvalidMandate();
    error MandateInactive();
    error MandateExpired();
    error OverChargeCap();
    error OverPeriodCap();

    constructor(IERC20 token_, address treasury_, address quoteSigner_, address agent_, address owner_)
        EIP712("BiloPay", "1")
        Ownable(owner_)
    {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
        _setTreasury(treasury_);
        _setQuoteSigner(quoteSigner_);
        _setAgent(agent_);
    }

    // ---------------------------------------------------------------- one-off payments

    /// @notice Pay one bill using a quote signed by Bilo's server.
    /// @dev The payer must have approved this contract for at least `q.amount`.
    function pay(Quote calldata q, bytes calldata signature) external whenNotPaused nonReentrant {
        if (msg.sender != q.payer) revert NotPayer();
        if (block.timestamp > q.expiry) revert QuoteExpired();
        if (q.amount == 0) revert ZeroAmount();
        if (orderUsed[q.orderId]) revert OrderAlreadyPaid();
        if (ECDSA.recover(quoteDigest(q), signature) != quoteSigner) revert BadSignature();

        orderUsed[q.orderId] = true;
        token.safeTransferFrom(q.payer, treasury, q.amount);
        emit OrderPaid(q.orderId, q.payer, q.amount, 0, false);
    }

    function quoteDigest(Quote calldata q) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(QUOTE_TYPEHASH, q.orderId, q.payer, q.amount, q.expiry)));
    }

    // ---------------------------------------------------------------- autopay mandates

    /// @notice Let Bilo's agent pay one bill target on a schedule, within limits you set.
    /// @dev Mandate ids start at 1 so that 0 can mean "not a mandate" in `OrderPaid`.
    function createMandate(bytes32 target, uint128 maxPerCharge, uint128 periodCap, uint64 period, uint64 expiry)
        external
        whenNotPaused
        returns (uint256 id)
    {
        if (
            target == bytes32(0) || maxPerCharge == 0 || maxPerCharge > periodCap || period < MIN_PERIOD
                || expiry <= block.timestamp
        ) revert InvalidMandate();

        id = ++mandateCount[msg.sender];
        _mandates[msg.sender][id] = Mandate({
            target: target,
            maxPerCharge: maxPerCharge,
            periodCap: periodCap,
            spentInPeriod: 0,
            period: period,
            periodStart: uint64(block.timestamp),
            expiry: expiry,
            active: true
        });
        emit MandateCreated(msg.sender, id, target, maxPerCharge, periodCap, period, expiry);
    }

    /// @notice Stop a mandate immediately. Works even while the contract is paused.
    function revokeMandate(uint256 id) external {
        Mandate storage m = _mandates[msg.sender][id];
        if (!m.active) revert MandateInactive();
        m.active = false;
        emit MandateRevoked(msg.sender, id);
    }

    /// @notice Charge a mandate for one bill. Only Bilo's agent can call this.
    function charge(address user, uint256 id, bytes32 orderId, uint256 amount) external whenNotPaused nonReentrant {
        if (msg.sender != agent) revert NotAgent();
        if (amount == 0) revert ZeroAmount();
        if (orderUsed[orderId]) revert OrderAlreadyPaid();

        Mandate storage m = _mandates[user][id];
        if (!m.active) revert MandateInactive();
        if (block.timestamp > m.expiry) revert MandateExpired();
        if (amount > m.maxPerCharge) revert OverChargeCap();

        _rollPeriod(m);
        if (m.spentInPeriod + amount > m.periodCap) revert OverPeriodCap();

        m.spentInPeriod += uint128(amount);
        orderUsed[orderId] = true;
        token.safeTransferFrom(user, treasury, amount);
        emit OrderPaid(orderId, user, amount, id, true);
    }

    function getMandate(address user, uint256 id) public view returns (Mandate memory m) {
        m = _mandates[user][id];
        // Report the spend for the current period, as `charge` would see it.
        if (m.period != 0 && block.timestamp >= uint256(m.periodStart) + m.period) {
            uint256 elapsed = (block.timestamp - m.periodStart) / m.period;
            m.periodStart += uint64(elapsed * m.period);
            m.spentInPeriod = 0;
        }
    }

    /// @notice How much the agent could still charge on this mandate right now.
    function remaining(address user, uint256 id) external view returns (uint256) {
        Mandate memory m = getMandate(user, id);
        if (!m.active || block.timestamp > m.expiry) return 0;
        uint256 left = m.periodCap - m.spentInPeriod;
        return left < m.maxPerCharge ? left : m.maxPerCharge;
    }

    function _rollPeriod(Mandate storage m) private {
        if (block.timestamp >= uint256(m.periodStart) + m.period) {
            uint256 elapsed = (block.timestamp - m.periodStart) / m.period;
            m.periodStart += uint64(elapsed * m.period);
            m.spentInPeriod = 0;
        }
    }

    // ---------------------------------------------------------------- admin

    function setTreasury(address t) external onlyOwner {
        _setTreasury(t);
    }

    function setQuoteSigner(address s) external onlyOwner {
        _setQuoteSigner(s);
    }

    /// @notice Rotate (or, with a dead address, disable) the autopay agent key.
    function setAgent(address a) external onlyOwner {
        _setAgent(a);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function _setTreasury(address t) private {
        if (t == address(0)) revert ZeroAddress();
        treasury = t;
        emit TreasuryUpdated(t);
    }

    function _setQuoteSigner(address s) private {
        if (s == address(0)) revert ZeroAddress();
        quoteSigner = s;
        emit QuoteSignerUpdated(s);
    }

    function _setAgent(address a) private {
        if (a == address(0)) revert ZeroAddress();
        agent = a;
        emit AgentUpdated(a);
    }
}
