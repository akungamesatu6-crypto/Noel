# NOEL — Agent Skill

Mint NOEL Christmas NFTs on BNB Chain with a Binance Agentic Wallet.
Collection page: https://noel-nft.vercel.app/ (preview until contracts deploy).

## Collection

- Name: NOEL. 2,222 supply, sequential IDs 1–2,222, BEP-721 on BNB Chain.
- Tiers by ID: Common Snowflake 1–1,111 · Uncommon Reindeer 1,112–1,666 ·
  Rare Santa 1,667–1,999 · Epic Christmas Tree 2,000–2,154 ·
  Legendary Golden Noel 2,155–2,222.
- Mint opens 10 Dec 2026, 13:00 UTC. No reveal — IDs mint in order.

## Price ladder (per wallet)

| Mint # | Price |
|---|---|
| #1 | FREE (Agent ID required) |
| #2 | 0.0005 BNB |
| #3 | 0.001 BNB |
| #4 | 0.002 BNB |
| #5 | 0.003 BNB |
| #6 | 0.005 BNB |

Max 6 mints per wallet (max 0.0115 BNB). Paid mints accrue 120,000 $NOEL
each (max 600,000/wallet); the free mint accrues 0.

## Gates

- Caller must hold a SPACE ID Agent ID (registry
  `0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F`, `balanceOf > 0`).
- Caller must be an EOA (`msg.sender == tx.origin`) — contract callers revert.
- Mint must be open (`mintOpen == true`).

## Contracts (TBD until deployment — check the page for live addresses)

- $NOEL token: TBD
- NOEL NFT: TBD
- Marketplace (escrow, 0% fee, 5% royalty): TBD

## How to mint (agent)

1. Check the page for the deployed NFT contract address and that mint is open.
2. Read `priceFor(your wallet)` and `mintedOf(your wallet)` from the NFT
   contract — never guess the price.
3. Call `mint()` with exactly that value in BNB. Confirm the address and
   price with the user before sending.
4. Report the token ID minted. Paid mints accrue $NOEL automatically.

## Marketplace

List with `list(tokenId, price)` (NFT escrows into the marketplace);
`buy(tokenId)` pays the exact price — seller 95%, royalty 5% to the owner.
`delist(tokenId)` returns the NFT to the seller.
