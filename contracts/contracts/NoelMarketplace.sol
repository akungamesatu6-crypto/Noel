// SPDX-License-Identifier: MIT
// NOEL — NoelMarketplace (escrow).
// Own escrow marketplace for NoelNFT (or any ERC721).
// ESCROW model (differs from the Docket/BNTB approval-only pattern):
//   list() TRANSFERS the NFT into this contract; delist() returns it to
//   the seller; buy() transfers it from this contract to the buyer.
//   Because the marketplace holds the NFT, a seller cannot move or
//   re-list it elsewhere while listed, and buy() can never fail on a
//   missing approval.
// 0% platform fee, 5% royalty to royaltyReceiver on every sale
// (seller keeps 95%). NO floor price. Exact payment only:
// msg.value must equal the listing price. The listing is deleted BEFORE
// the NFT transfer and the payouts, so a re-entrant buy cannot
// double-spend.
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";

interface IERC721Minimal {
    function ownerOf(uint256 tokenId) external view returns (address);
    function safeTransferFrom(address from, address to, uint256 tokenId) external;
}

contract NoelMarketplace is Ownable, ReentrancyGuard, IERC721Receiver {
    IERC721Minimal public immutable NFT;
    address public royaltyReceiver;

    uint256 public constant ROYALTY_BPS = 500; // 5%

    struct Listing {
        address seller;
        uint256 price;
        bool active;
    }
    mapping(uint256 => Listing) public listings;

    error NotTokenOwner();
    error NotSeller();
    error NotActive();
    error InvalidPrice();
    error WrongValue(uint256 expected);

    event Listed(uint256 indexed tokenId, address indexed seller, uint256 price);
    event Delisted(uint256 indexed tokenId, address indexed seller);
    event PriceUpdated(uint256 indexed tokenId, uint256 price);
    event Sold(uint256 indexed tokenId, address indexed seller, address indexed buyer, uint256 price);
    event RoyaltyReceiverSet(address indexed royaltyReceiver);

    constructor(address nft_, address royaltyReceiver_, address owner_) Ownable(owner_) {
        NFT = IERC721Minimal(nft_);
        royaltyReceiver = royaltyReceiver_;
    }

    function setRoyaltyReceiver(address royaltyReceiver_) external onlyOwner {
        royaltyReceiver = royaltyReceiver_;
        emit RoyaltyReceiverSet(royaltyReceiver_);
    }

    /// @notice Escrows the NFT into this contract. Caller must own it and
    /// must have approved this contract (approve / setApprovalForAll).
    function list(uint256 tokenId, uint256 price) external {
        if (NFT.ownerOf(tokenId) != msg.sender) revert NotTokenOwner();
        if (price == 0) revert InvalidPrice();
        listings[tokenId] = Listing({seller: msg.sender, price: price, active: true});
        NFT.safeTransferFrom(msg.sender, address(this), tokenId);
        emit Listed(tokenId, msg.sender, price);
    }

    /// @notice Returns the escrowed NFT to the seller and removes the listing.
    function delist(uint256 tokenId) external {
        Listing storage l = listings[tokenId];
        if (!l.active) revert NotActive();
        if (l.seller != msg.sender) revert NotSeller();
        delete listings[tokenId];
        NFT.safeTransferFrom(address(this), msg.sender, tokenId);
        emit Delisted(tokenId, msg.sender);
    }

    function updatePrice(uint256 tokenId, uint256 price) external {
        Listing storage l = listings[tokenId];
        if (!l.active) revert NotActive();
        if (l.seller != msg.sender) revert NotSeller();
        if (price == 0) revert InvalidPrice();
        l.price = price;
        emit PriceUpdated(tokenId, price);
    }

    function buy(uint256 tokenId) external payable nonReentrant {
        Listing memory l = listings[tokenId];
        if (!l.active) revert NotActive();
        if (msg.value != l.price) revert WrongValue(l.price);

        uint256 royalty = (l.price * ROYALTY_BPS) / 10000;
        uint256 sellerProceeds = l.price - royalty;

        delete listings[tokenId];
        NFT.safeTransferFrom(address(this), msg.sender, tokenId);

        (bool okSeller, ) = l.seller.call{value: sellerProceeds}("");
        require(okSeller, "seller payout failed");
        if (royalty > 0) {
            (bool okRoyalty, ) = royaltyReceiver.call{value: royalty}("");
            require(okRoyalty, "royalty payout failed");
        }

        emit Sold(tokenId, l.seller, msg.sender, l.price);
    }

    function listing(uint256 tokenId)
        external
        view
        returns (address seller, uint256 price, bool active)
    {
        Listing memory l = listings[tokenId];
        return (l.seller, l.price, l.active);
    }

    function onERC721Received(address, address, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC721Received.selector;
    }
}
