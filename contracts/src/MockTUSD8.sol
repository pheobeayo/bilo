// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Stand-in for tUSD8 on a local chain only. On Aevum, Bilo uses the real tUSD8 contract.
contract MockTUSD8 is ERC20 {
    uint8 private immutable _dec;

    constructor(uint8 decimals_) ERC20("Test USD8", "tUSD8") {
        _dec = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _dec;
    }

    /// @notice Anyone can mint on the local mock, like a faucet.
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
