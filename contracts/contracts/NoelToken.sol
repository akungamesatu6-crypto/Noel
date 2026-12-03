// SPDX-License-Identifier: MIT
// NOEL — NoelToken (BEP-20).
// Generic ERC20 + Ownable. Constructor mints BOTH tranches to the owner:
//   poolAmount (claim/bonus pool) + treasuryAmount.
// Single minter role: minter() + setMinter() which REPLACES the minter.
//   *** NEVER call setMinter on a live token whose minter is an NFT ***
//   setMinter REPLACES the minter — calling it again breaks that NFT's
//   bonus accrual (see TEMPLATE.md, lesson a). Set the minter ONCE,
//   post-deploy, to the NFT contract.
// accrue() mints new tokens (supply grows beyond the two tranches) and is
// callable ONLY by the minter, enforcing a per-wallet cap on TOTAL ACCRUED
// tokens (maxPerWallet). The cap counts accrued tokens only, not tokens a
// wallet bought, received by transfer, or held from the initial tranches.
// Claims themselves do NOT live here — the Desk / Claim contracts pay
// claims by direct ERC20 transfer from their own balance, never via
// accrue() (see TEMPLATE.md, lesson b).
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

contract NoelToken is ERC20, Ownable {
    address public minter;
    uint256 public maxPerWallet;
    mapping(address => uint256) public accruedOf;

    event MinterSet(address indexed minter);
    event Accrued(address indexed to, uint256 amount);
    event MaxPerWalletSet(uint256 maxPerWallet);

    error NotMinter();
    error CapExceeded(uint256 accrued, uint256 attempted, uint256 maxPerWallet);

    constructor(
        string memory name_,
        string memory symbol_,
        uint256 poolAmount,
        uint256 treasuryAmount,
        uint256 maxPerWallet_,
        address owner_
    ) ERC20(name_, symbol_) Ownable(owner_) {
        _mint(owner_, poolAmount);
        _mint(owner_, treasuryAmount);
        maxPerWallet = maxPerWallet_;
        minter = owner_; // owner is the initial minter; replaced post-deploy by setMinter(NFT).
        emit MinterSet(owner_);
    }

    /// @notice Replaces the minter. There is only ONE minter at a time.
    function setMinter(address minter_) external onlyOwner {
        minter = minter_;
        emit MinterSet(minter_);
    }

    function setMaxPerWallet(uint256 maxPerWallet_) external onlyOwner {
        maxPerWallet = maxPerWallet_;
        emit MaxPerWalletSet(maxPerWallet_);
    }

    /// @notice Mint `amount` tokens to `to`. Only the minter may call.
    /// Enforces the per-wallet accrued cap.
    function accrue(address to, uint256 amount) external {
        if (msg.sender != minter) revert NotMinter();
        uint256 newAccrued = accruedOf[to] + amount;
        if (newAccrued > maxPerWallet) {
            revert CapExceeded(accruedOf[to], amount, maxPerWallet);
        }
        accruedOf[to] = newAccrued;
        _mint(to, amount);
        emit Accrued(to, amount);
    }

    /// @notice Burn `amount` of the caller's own tokens.
    function burn(uint256 amount) external {
        _burn(msg.sender, amount);
    }
}
