// SPDX-License-Identifier: MIT
// NOEL — NoelNFT (BEP-721).
// ERC721 + ERC-2981 (5% royalty) + Ownable. Sequential token IDs 1..maxSupply.
// Price ladder per wallet (mint count drives the price):
//   #1 FREE (Agent ID required), #2 = 0.0005 BNB, #3 = 0.001 BNB,
//   #4 = 0.002 BNB, #5 = 0.003 BNB, #6 = 0.005 BNB; max 6 per wallet.
// Agent ID gate: the SPACE ID registry (constructor parameter — NOT
// hardcoded, so tests can pass a mock) must show balanceOf(caller) > 0.
// EOA-only gate: msg.sender == tx.origin (same pattern as the Docket desk).
// On each PAID mint the contract calls token.accrue(minter, bonusPerPaidMint)
// (default 120,000 tokens); the FREE mint accrues freeBonus (default 0).
// The NFT contract must be set as the token minter post-deploy:
//   token.setMinter(nftAddress)  — see predictions.md wiring order.
//   *** NEVER call token.setMinter again afterwards *** — it REPLACES the
//   minter and breaks bonus accrual (see TEMPLATE.md, lesson a).
// NOTE (per-project alternative): this template mints SEQUENTIALLY
// (token IDs 1, 2, 3, ...). The deck-draw (swap-and-pop) random draw used
// by several past projects is the alternative — swap the _mint block for a
// deck draw if the project needs random IDs; the ladder, gates and bonus
// logic stay identical.
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/common/ERC2981.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Strings.sol";

interface ITokenAccrue {
    function accrue(address to, uint256 amount) external;
}

interface IAgentRegistry {
    function balanceOf(address account) external view returns (uint256);
}

contract NoelNFT is ERC721, ERC2981, Ownable {
    using Strings for uint256;

    ITokenAccrue public immutable TOKEN;
    IAgentRegistry public immutable REGISTRY;

    uint256 public immutable MAX_SUPPLY;
    uint256 public constant MAX_PER_WALLET = 6;

    uint256 public constant PRICE_2 = 0.0005 ether;
    uint256 public constant PRICE_3 = 0.001 ether;
    uint256 public constant PRICE_4 = 0.002 ether;
    uint256 public constant PRICE_5 = 0.003 ether;
    uint256 public constant PRICE_6 = 0.005 ether;

    uint256 public bonusPerPaidMint = 120_000 ether;
    uint256 public freeBonus;

    address public royaltyReceiver;
    string private _baseTokenURI;
    bool public mintOpen;

    uint256 public nextId = 1;
    uint256 public totalMinted;
    uint256 public paidMinted;
    uint256 public freeMinted;
    mapping(address => uint256) public mintedOf;

    error NotEOA();
    error NotAgent();
    error MintClosed();
    error OverLimit();
    error SoldOut();
    error WrongValue(uint256 expected);

    event Minted(uint256 indexed tokenId, address indexed minter, uint256 price, bool freeMint);
    event MintOpenSet(bool open);
    event BaseURISet(string baseURI);
    event BonusSet(uint256 bonusPerPaidMint, uint256 freeBonus);
    event RoyaltyReceiverSet(address indexed royaltyReceiver);

    constructor(
        string memory name_,
        string memory symbol_,
        uint256 maxSupply_,
        string memory baseURI_,
        address tokenAddress,
        address royaltyReceiver_,
        address registry_,
        address owner_
    ) ERC721(name_, symbol_) Ownable(owner_) {
        MAX_SUPPLY = maxSupply_;
        _baseTokenURI = baseURI_;
        TOKEN = ITokenAccrue(tokenAddress);
        royaltyReceiver = royaltyReceiver_;
        REGISTRY = IAgentRegistry(registry_);
        _setDefaultRoyalty(royaltyReceiver_, 500); // 5%
    }

    function priceFor(address wallet) public view returns (uint256) {
        uint256 minted = mintedOf[wallet];
        if (minted >= MAX_PER_WALLET) revert OverLimit();
        if (minted == 0) return 0;
        if (minted == 1) return PRICE_2;
        if (minted == 2) return PRICE_3;
        if (minted == 3) return PRICE_4;
        if (minted == 4) return PRICE_5;
        return PRICE_6;
    }

    function mint() external payable returns (uint256) {
        if (!mintOpen) revert MintClosed();
        if (msg.sender != tx.origin) revert NotEOA();
        if (REGISTRY.balanceOf(msg.sender) == 0) revert NotAgent();
        if (totalMinted >= MAX_SUPPLY) revert SoldOut();
        uint256 price = priceFor(msg.sender);
        if (msg.value != price) revert WrongValue(price);

        uint256 tokenId = nextId++;
        totalMinted++;
        mintedOf[msg.sender]++;

        bool isFree = price == 0;
        if (isFree) {
            freeMinted++;
        } else {
            paidMinted++;
        }

        _safeMint(msg.sender, tokenId);

        // Bonus accrual: paid mints accrue bonusPerPaidMint, free mint
        // accrues freeBonus (default 0 — no call). The NFT must be the
        // token minter or this call reverts and the whole mint reverts.
        uint256 bonus = isFree ? freeBonus : bonusPerPaidMint;
        if (bonus > 0) {
            TOKEN.accrue(msg.sender, bonus);
        }

        if (price > 0) {
            (bool ok, ) = owner().call{value: price}("");
            require(ok, "revenue forward failed");
        }

        emit Minted(tokenId, msg.sender, price, isFree);
        return tokenId;
    }

    function setMintOpen(bool open_) external onlyOwner {
        mintOpen = open_;
        emit MintOpenSet(open_);
    }

    function setBaseURI(string calldata baseURI_) external onlyOwner {
        _baseTokenURI = baseURI_;
        emit BaseURISet(baseURI_);
    }

    function setBonus(uint256 bonusPerPaidMint_, uint256 freeBonus_) external onlyOwner {
        bonusPerPaidMint = bonusPerPaidMint_;
        freeBonus = freeBonus_;
        emit BonusSet(bonusPerPaidMint_, freeBonus_);
    }

    /// @notice Royalty receiver is changeable by the owner in this
    /// template (unlike a fixed-at-deploy receiver). Changing it affects
    /// FUTURE royalty payouts only; past sales are unaffected.
    function setRoyaltyReceiver(address royaltyReceiver_) external onlyOwner {
        royaltyReceiver = royaltyReceiver_;
        _setDefaultRoyalty(royaltyReceiver_, 500);
        emit RoyaltyReceiverSet(royaltyReceiver_);
    }

    function _baseURI() internal view override returns (string memory) {
        return _baseTokenURI;
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        string memory base = _baseURI();
        if (bytes(base).length == 0) return "";
        return string.concat(base, tokenId.toString());
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721, ERC2981)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}
