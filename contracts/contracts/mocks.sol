// SPDX-License-Identifier: MIT
// Test-only mocks for the NOEL.
// The real SPACE ID Agent ID registry lives at
// 0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F on BSC mainnet; on the local
// Hardhat network that address holds no code, so tests deploy this mock
// and pass its address as the registry constructor parameter of
// NoelNFT / NoelDesk (the registry is NEVER hardcoded in the
// template contracts — that is a deliberate difference from Docket/BNTB).
pragma solidity ^0.8.24;

contract MockAgentRegistry {
    mapping(address => uint256) public balances;

    function setBalance(address account, uint256 amount) external {
        balances[account] = amount;
    }

    function setBalances(address[] calldata accounts, uint256 amount) external {
        for (uint256 i = 0; i < accounts.length; i++) {
            balances[accounts[i]] = amount;
        }
    }

    function balanceOf(address account) external view returns (uint256) {
        return balances[account];
    }
}

// Test-only helper: a contract that forwards mint() calls to NoelNFT,
// used to prove the EOA gate (msg.sender == tx.origin) rejects contract
// callers with NotEOA.
interface INftLike {
    function mint() external payable returns (uint256);
}

contract NftCaller {
    function mint(address nft) external payable returns (uint256) {
        return INftLike(nft).mint{value: msg.value}();
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }
}

// Test-only helper: a contract that forwards fileFinding / claim calls to
// NoelDesk, used to prove the EOA gate rejects contract callers.
interface IDeskLike {
    function fileFinding(uint256 caseId) external payable returns (uint256);
    function claim(uint256 tokenId) external payable;
}

contract DeskCaller {
    function file(address desk, uint256 caseId) external payable returns (uint256) {
        return IDeskLike(desk).fileFinding{value: msg.value}(caseId);
    }

    function claim(address desk, uint256 tokenId) external payable {
        IDeskLike(desk).claim{value: msg.value}(tokenId);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }
}
