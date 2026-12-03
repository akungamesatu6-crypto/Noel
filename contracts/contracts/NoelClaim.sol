// SPDX-License-Identifier: MIT
// NOEL — NoelClaim (per-NFT token claim).
// Each NFT tokenId claims exactly once. Caller must own the NFT at claim
// time, pays `claimFee` in BNB to the owner, and receives
// `claimAmountPerNft` tokens from this contract's balance.
//   claimAmountPerNft is owner-settable via setClaimAmount (default
//   25,000 tokens); claimFee is owner-settable via setClaimFee.
//   *** FUNDING: the owner must transfer tokens to this contract BEFORE
//   claims open. claim() pays from this contract's own token balance; if
//   it holds too few tokens, claims revert with InsufficientPool —
//   by design, never silently. The owner can recover leftover tokens
//   via withdrawTokens().
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IERC20Minimal {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}

interface IERC721Minimal {
    function ownerOf(uint256 tokenId) external view returns (address);
}

contract NoelClaim is Ownable, ReentrancyGuard {
    IERC20Minimal public immutable TOKEN;
    IERC721Minimal public immutable NFT;

    uint256 public claimFee;
    uint256 public claimAmountPerNft = 25_000 ether;

    mapping(uint256 => bool) public claimed;
    uint256 public totalClaimed;

    error NotNFTOwner();
    error AlreadyClaimed();
    error WrongValue(uint256 expected);
    error InsufficientPool();

    event Claimed(uint256 indexed tokenId, address indexed claimer, uint256 amount, uint256 fee);
    event ClaimAmountSet(uint256 claimAmountPerNft);
    event ClaimFeeSet(uint256 claimFee);

    constructor(address token_, address nft_, uint256 claimFee_, address owner_) Ownable(owner_) {
        TOKEN = IERC20Minimal(token_);
        NFT = IERC721Minimal(nft_);
        claimFee = claimFee_;
    }

    function setClaimAmount(uint256 claimAmountPerNft_) external onlyOwner {
        claimAmountPerNft = claimAmountPerNft_;
        emit ClaimAmountSet(claimAmountPerNft_);
    }

    function setClaimFee(uint256 claimFee_) external onlyOwner {
        claimFee = claimFee_;
        emit ClaimFeeSet(claimFee_);
    }

    function claim(uint256 tokenId) external payable nonReentrant {
        if (NFT.ownerOf(tokenId) != msg.sender) revert NotNFTOwner();
        if (claimed[tokenId]) revert AlreadyClaimed();
        if (msg.value != claimFee) revert WrongValue(claimFee);
        if (TOKEN.balanceOf(address(this)) < claimAmountPerNft) revert InsufficientPool();

        claimed[tokenId] = true;
        totalClaimed++;

        require(TOKEN.transfer(msg.sender, claimAmountPerNft), "claim transfer failed");
        if (claimFee > 0) {
            (bool ok, ) = owner().call{value: claimFee}("");
            require(ok, "fee forward failed");
        }

        emit Claimed(tokenId, msg.sender, claimAmountPerNft, claimFee);
    }

    /// @notice Owner withdraws BNB fees accumulated in this contract.
    function withdrawBNB() external onlyOwner {
        uint256 bal = address(this).balance;
        require(bal > 0, "nothing to withdraw");
        (bool ok, ) = owner().call{value: bal}("");
        require(ok, "withdraw failed");
    }

    /// @notice Owner recovers leftover / unclaimed tokens.
    function withdrawTokens(uint256 amount) external onlyOwner {
        require(TOKEN.transfer(owner(), amount), "withdraw transfer failed");
    }
}
