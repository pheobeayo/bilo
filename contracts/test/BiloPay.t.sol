// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {BiloPay} from "../src/BiloPay.sol";
import {MockTUSD8} from "../src/MockTUSD8.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

contract BiloPayTest is Test {
    BiloPay pay;
    MockTUSD8 token;

    uint256 signerPk = 0xA11CE;
    address signer;
    address agent = makeAddr("agent");
    address treasury = makeAddr("treasury");
    address owner = makeAddr("owner");
    address alice = makeAddr("alice");
    address mallory = makeAddr("mallory");

    uint256 constant UNIT = 1e6; // tUSD8 assumed 6 decimals in tests
    bytes32 constant TARGET = keccak256("airtime:mtn:08031234567");

    function setUp() public {
        signer = vm.addr(signerPk);
        token = new MockTUSD8(6);
        pay = new BiloPay(IERC20(address(token)), treasury, signer, agent, owner);
        token.mint(alice, 1_000 * UNIT);
        vm.prank(alice);
        token.approve(address(pay), type(uint256).max);
    }

    // ------------------------------------------------------------ helpers

    function _quote(bytes32 id, address payer, uint256 amount) internal view returns (BiloPay.Quote memory) {
        return BiloPay.Quote({orderId: id, payer: payer, amount: amount, expiry: uint64(block.timestamp + 15 minutes)});
    }

    function _sign(BiloPay.Quote memory q, uint256 pk) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, pay.quoteDigest(q));
        return abi.encodePacked(r, s, v);
    }

    function _mandate() internal returns (uint256 id) {
        vm.prank(alice);
        id = pay.createMandate(TARGET, uint128(5 * UNIT), uint128(12 * UNIT), 30 days, uint64(block.timestamp + 180 days));
    }

    // ------------------------------------------------------------ one-off payments

    function test_pay_movesFundsAndEmits() public {
        BiloPay.Quote memory q = _quote("order-1", alice, 3 * UNIT);
        bytes memory sig = _sign(q, signerPk);
        vm.expectEmit(true, true, true, true);
        emit BiloPay.OrderPaid("order-1", alice, 3 * UNIT, 0, false);
        vm.prank(alice);
        pay.pay(q, sig);
        assertEq(token.balanceOf(treasury), 3 * UNIT);
        assertTrue(pay.orderUsed("order-1"));
    }

    function test_pay_rejectsReplay() public {
        BiloPay.Quote memory q = _quote("order-1", alice, UNIT);
        bytes memory sig = _sign(q, signerPk);
        vm.startPrank(alice);
        pay.pay(q, sig);
        vm.expectRevert(BiloPay.OrderAlreadyPaid.selector);
        pay.pay(q, sig);
        vm.stopPrank();
    }

    function test_pay_rejectsTamperedAmount() public {
        BiloPay.Quote memory q = _quote("order-1", alice, 3 * UNIT);
        bytes memory sig = _sign(q, signerPk);
        q.amount = 1; // try to pay less than quoted
        vm.prank(alice);
        vm.expectRevert(BiloPay.BadSignature.selector);
        pay.pay(q, sig);
    }

    function test_pay_rejectsWrongSigner() public {
        BiloPay.Quote memory q = _quote("order-1", alice, UNIT);
        bytes memory sig = _sign(q, 0xBAD);
        vm.prank(alice);
        vm.expectRevert(BiloPay.BadSignature.selector);
        pay.pay(q, sig);
    }

    function test_pay_rejectsSomeoneElsesQuote() public {
        BiloPay.Quote memory q = _quote("order-1", alice, UNIT);
        bytes memory sig = _sign(q, signerPk);
        vm.prank(mallory);
        vm.expectRevert(BiloPay.NotPayer.selector);
        pay.pay(q, sig);
    }

    function test_pay_rejectsExpiredQuote() public {
        BiloPay.Quote memory q = _quote("order-1", alice, UNIT);
        bytes memory sig = _sign(q, signerPk);
        vm.warp(q.expiry + 1);
        vm.prank(alice);
        vm.expectRevert(BiloPay.QuoteExpired.selector);
        pay.pay(q, sig);
    }

    function test_pay_rejectsZeroAmount() public {
        BiloPay.Quote memory q = _quote("order-1", alice, 0);
        bytes memory sig = _sign(q, signerPk);
        vm.prank(alice);
        vm.expectRevert(BiloPay.ZeroAmount.selector);
        pay.pay(q, sig);
    }

    // ------------------------------------------------------------ mandates

    function test_createMandate_validatesInput() public {
        uint64 exp = uint64(block.timestamp + 1 days);
        vm.startPrank(alice);
        vm.expectRevert(BiloPay.InvalidMandate.selector);
        pay.createMandate(bytes32(0), 1, 1, 1 days, exp); // no target
        vm.expectRevert(BiloPay.InvalidMandate.selector);
        pay.createMandate(TARGET, 2, 1, 1 days, exp); // per-charge above period cap
        vm.expectRevert(BiloPay.InvalidMandate.selector);
        pay.createMandate(TARGET, 1, 1, 10 minutes, exp); // period too short
        vm.expectRevert(BiloPay.InvalidMandate.selector);
        pay.createMandate(TARGET, 1, 1, 1 days, uint64(block.timestamp)); // already expired
        vm.stopPrank();
    }

    function test_charge_happyPath() public {
        uint256 id = _mandate();
        assertEq(id, 1);
        vm.expectEmit(true, true, true, true);
        emit BiloPay.OrderPaid("auto-1", alice, 4 * UNIT, id, true);
        vm.prank(agent);
        pay.charge(alice, id, "auto-1", 4 * UNIT);
        assertEq(token.balanceOf(treasury), 4 * UNIT);
        assertEq(pay.remaining(alice, id), 5 * UNIT); // 12 cap - 4 spent = 8, capped by 5 per charge
    }

    function test_charge_onlyAgent() public {
        uint256 id = _mandate();
        vm.prank(mallory);
        vm.expectRevert(BiloPay.NotAgent.selector);
        pay.charge(alice, id, "auto-1", UNIT);
    }

    function test_charge_enforcesPerChargeCap() public {
        uint256 id = _mandate();
        vm.prank(agent);
        vm.expectRevert(BiloPay.OverChargeCap.selector);
        pay.charge(alice, id, "auto-1", 5 * UNIT + 1);
    }

    function test_charge_enforcesPeriodCapAndResetsNextPeriod() public {
        uint256 id = _mandate();
        vm.startPrank(agent);
        pay.charge(alice, id, "a1", 5 * UNIT);
        pay.charge(alice, id, "a2", 5 * UNIT);
        vm.expectRevert(BiloPay.OverPeriodCap.selector);
        pay.charge(alice, id, "a3", 3 * UNIT); // 10 + 3 > 12
        pay.charge(alice, id, "a3", 2 * UNIT); // exactly 12 is fine
        assertEq(pay.remaining(alice, id), 0);

        vm.warp(block.timestamp + 30 days); // next period
        assertEq(pay.remaining(alice, id), 5 * UNIT);
        pay.charge(alice, id, "a4", 5 * UNIT);
        vm.stopPrank();
        assertEq(token.balanceOf(treasury), 17 * UNIT);
    }

    function test_charge_rejectsAfterRevoke() public {
        uint256 id = _mandate();
        vm.expectEmit(true, true, false, false);
        emit BiloPay.MandateRevoked(alice, id);
        vm.prank(alice);
        pay.revokeMandate(id);
        vm.prank(agent);
        vm.expectRevert(BiloPay.MandateInactive.selector);
        pay.charge(alice, id, "auto-1", UNIT);
        assertEq(pay.remaining(alice, id), 0);
    }

    function test_charge_rejectsAfterExpiry() public {
        uint256 id = _mandate();
        vm.warp(block.timestamp + 181 days);
        vm.prank(agent);
        vm.expectRevert(BiloPay.MandateExpired.selector);
        pay.charge(alice, id, "auto-1", UNIT);
    }

    function test_charge_cannotReuseOrderId() public {
        uint256 id = _mandate();
        vm.startPrank(agent);
        pay.charge(alice, id, "auto-1", UNIT);
        vm.expectRevert(BiloPay.OrderAlreadyPaid.selector);
        pay.charge(alice, id, "auto-1", UNIT);
        vm.stopPrank();
    }

    function test_charge_cannotUseAnotherUsersMandate() public {
        uint256 id = _mandate();
        token.mint(mallory, 100 * UNIT);
        vm.prank(agent);
        vm.expectRevert(BiloPay.MandateInactive.selector);
        pay.charge(mallory, id, "auto-1", UNIT); // mallory has no mandate #1
    }

    function test_onlyOwnerCanRevokeOwnMandate() public {
        uint256 id = _mandate();
        vm.prank(mallory);
        vm.expectRevert(BiloPay.MandateInactive.selector);
        pay.revokeMandate(id);
    }

    // ------------------------------------------------------------ pause & admin

    function test_pause_blocksPaymentsButNotRevoke() public {
        uint256 id = _mandate();
        vm.prank(owner);
        pay.pause();

        BiloPay.Quote memory q = _quote("order-1", alice, UNIT);
        bytes memory sig = _sign(q, signerPk);
        vm.prank(alice);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        pay.pay(q, sig);

        vm.prank(agent);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        pay.charge(alice, id, "auto-1", UNIT);

        vm.prank(alice);
        pay.revokeMandate(id); // users can always switch autopay off
    }

    function test_admin_onlyOwner() public {
        vm.startPrank(mallory);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, mallory));
        pay.setAgent(mallory);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, mallory));
        pay.setTreasury(mallory);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, mallory));
        pay.pause();
        vm.stopPrank();
    }

    function test_rotatedAgentLosesAccess() public {
        uint256 id = _mandate();
        address newAgent = makeAddr("newAgent");
        vm.prank(owner);
        pay.setAgent(newAgent);
        vm.prank(agent);
        vm.expectRevert(BiloPay.NotAgent.selector);
        pay.charge(alice, id, "auto-1", UNIT);
        vm.prank(newAgent);
        pay.charge(alice, id, "auto-1", UNIT);
    }

    // ------------------------------------------------------------ fuzz

    /// The agent can never take more than the period cap within one period, whatever it tries.
    function testFuzz_agentNeverExceedsPeriodCap(uint96[8] memory amounts) public {
        uint256 id = _mandate();
        uint256 taken;
        for (uint256 i; i < amounts.length; i++) {
            uint256 amt = bound(amounts[i], 1, 6 * UNIT);
            vm.prank(agent);
            try pay.charge(alice, id, keccak256(abi.encode(i)), amt) {
                taken += amt;
            } catch {}
        }
        assertLe(taken, 12 * UNIT);
        assertEq(token.balanceOf(treasury), taken);
    }
}
