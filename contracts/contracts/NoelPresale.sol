// SPDX-License-Identifier: MIT
// NOEL — NoelPresale (fixed-rate token sale).
// Fixed rate: `rate` tokens per 1 BNB (e.g. 20,000,000 * 1e18).
//   tokens = msg.value * rate / 1 ether.
// Sale runs start..end (start = block.timestamp at construction,
// end = start + durationSeconds). buy() is PUBLIC by default —
// NO Agent ID gate (documented choice: a presale is a public sale;
// add a registry gate per project if the sale must be agent-only).
// Allocations are recorded on buy() and claimable ONLY AFTER end via
// claim(). The owner withdraws raised BNB AFTER end via withdrawBNB().
//   *** FUNDING: the owner must transfer `hardcapTokens` (or the intended
//   sale allocation) of the token to this contract BEFORE the sale
//   starts. claim() pays from this contract's own token balance; if it
//   holds too few tokens, claims revert — by design, never silently.
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IERC20Minimal {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}

contract NoelPresale is Ownable, ReentrancyGuard {
    IERC20Minimal public immutable TOKEN;
    uint256 public immutable RATE; // tokens per 1 BNB (18 decimals)
    uint256 public immutable HARDCAP_TOKENS;
    uint256 public immutable START;
    uint256 public immutable END;

    mapping(address => uint256) public allocations;
    uint256 public totalAllocated;
    uint256 public totalRaised;

    error NotActive();
    error SaleNotEnded();
    error SaleEnded();
    error HardcapExceeded(uint256 requested, uint256 available);
    error NothingToClaim();
    error InsufficientSaleBalance();

    event Bought(address indexed buyer, uint256 bnbAmount, uint256 tokenAmount);
    event Claimed(address indexed buyer, uint256 tokenAmount);
    event Withdrawn(address indexed owner, uint256 bnbAmount);

    constructor(
        address token_,
        uint256 rate_,
        uint256 hardcapTokens_,
        uint256 durationSeconds_,
        address owner_
    ) Ownable(owner_) {
        TOKEN = IERC20Minimal(token_);
        RATE = rate_;
        HARDCAP_TOKENS = hardcapTokens_;
        START = block.timestamp;
        END = block.timestamp + durationSeconds_;
    }

    function isActive() public view returns (bool) {
        return block.timestamp >= START && block.timestamp < END;
    }

    function buy() external payable nonReentrant {
        if (!isActive()) revert NotActive();
        if (msg.value == 0) revert NotActive();
        uint256 tokenAmount = (msg.value * RATE) / 1 ether;
        if (totalAllocated + tokenAmount > HARDCAP_TOKENS) {
            revert HardcapExceeded(tokenAmount, HARDCAP_TOKENS - totalAllocated);
        }
        allocations[msg.sender] += tokenAmount;
        totalAllocated += tokenAmount;
        totalRaised += msg.value;
        emit Bought(msg.sender, msg.value, tokenAmount);
    }

    /// @notice Claim allocated tokens AFTER the sale ends. Pays from this
    /// contract's own token balance (funded by the owner pre-sale).
    function claim() external nonReentrant {
        if (block.timestamp < END) revert SaleNotEnded();
        uint256 amount = allocations[msg.sender];
        if (amount == 0) revert NothingToClaim();
        if (TOKEN.balanceOf(address(this)) < amount) revert InsufficientSaleBalance();
        allocations[msg.sender] = 0;
        require(TOKEN.transfer(msg.sender, amount), "claim transfer failed");
        emit Claimed(msg.sender, amount);
    }

    /// @notice Owner withdraws raised BNB AFTER the sale ends.
    function withdrawBNB() external onlyOwner nonReentrant {
        if (block.timestamp < END) revert SaleNotEnded();
        uint256 bal = address(this).balance;
        require(bal > 0, "nothing to withdraw");
        (bool ok, ) = owner().call{value: bal}("");
        require(ok, "withdraw failed");
        emit Withdrawn(owner(), bal);
    }
}
