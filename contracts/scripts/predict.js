// NOEL — CREATE2 prediction ONLY. No mainnet transaction is
// sent by this script.
// Computes predicted addresses through the Arachnid deterministic proxy
// (0x4e59b44847b379578588920cA78FbF26c0B4956C), salt 0, in deploy order:
//   1) NoelToken(name, symbol, pool, treasury, maxPerWallet, owner)
//   2) NoelNFT(name, symbol, maxSupply, baseURI, token, royaltyReceiver, registry, owner)
//   3) NoelMarketplace(nft, royaltyReceiver, owner)
//   4) NoelDesk(token, registry, royaltyReceiver, owner)
//   5) NoelPresale(token, rate, hardcapTokens, durationSeconds, owner)
//   6) NoelClaim(token, nft, claimFee, owner)
// Writes <name>_inputdata.txt (salt 32 zero bytes + creation bytecode) for
// each contract and predictions.md with the 6 addresses, deploy order,
// post-deploy wiring steps and a gas estimate at 0.05 gwei.
// RE-RUN after EVERY source edit — any edit shifts the predictions.
// The OWNER below is a PLACEHOLDER (Hardhat account #0) — replace it with
// the real project owner wallet before deploying for a real project.
// Run: npx hardhat run scripts/predict.js
const { ethers } = require("hardhat");
const fs = require("fs");
const path = require("path");

// PLACEHOLDER owner — replace per project with the real owner wallet.
const OWNER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"; // Hardhat account #0
const PROXY = "0x4e59b44847b379578588920cA78FbF26c0B4956C"; // Arachnid deterministic proxy
const REGISTRY = "0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F"; // SPACE ID Agent ID registry (BSC mainnet)
const PROXY_CREATION =
  "0x604580600e600039806000f350fe7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";

// NOEL values used for the prediction — re-run after every source edit.
const TOKEN_NAME = "NOEL";
const TOKEN_SYMBOL = "NOEL";
const POOL_AMOUNT = ethers.parseEther("540000000");
const TREASURY_AMOUNT = ethers.parseEther("460000000");
const MAX_PER_WALLET = ethers.parseEther("600000");
const NFT_NAME = "NOEL";
const NFT_SYMBOL = "NOEL";
const MAX_SUPPLY = 2222;
const BASE_URI = "https://noel-nft.vercel.app/metadata/"; // placeholder — replace per project
const PRESALE_RATE = ethers.parseEther("20000000"); // tokens per 1 BNB
const PRESALE_HARDCAP = ethers.parseEther("100000000");
const PRESALE_DURATION = 7 * 24 * 3600;
const CLAIM_FEE = ethers.parseEther("0.0001");

function predict(artifact, argTypes, argValues) {
  const args = ethers.AbiCoder.defaultAbiCoder().encode(argTypes, argValues);
  const creation = artifact.bytecode + args.slice(2);
  const predicted = ethers.getCreate2Address(PROXY, ethers.ZeroHash, ethers.keccak256(creation));
  return { creation, predicted };
}

async function estimateViaProxy(signer, inputData) {
  const proxyDeployTx = await signer.sendTransaction({ data: PROXY_CREATION });
  const proxyReceipt = await proxyDeployTx.wait();
  const localProxy = proxyReceipt.contractAddress;
  const gasViaProxy = await ethers.provider.estimateGas({ to: localProxy, data: inputData });
  return { localProxy, gasViaProxy };
}

async function main() {
  const [signer] = await ethers.getSigners();
  const gasPriceWei = 50_000_000n; // 0.05 gwei, as measured on BSC
  const outDir = path.join(__dirname, "..");
  const results = {};

  async function step(key, artifactName, argTypes, argValues, fileBase) {
    const artifact = await hre.artifacts.readArtifact(artifactName);
    const r = predict(artifact, argTypes, argValues);
    const input = ethers.concat([ethers.ZeroHash, r.creation]);
    const est = await estimateViaProxy(signer, input);
    fs.writeFileSync(path.join(outDir, `${fileBase}_inputdata.txt`), ethers.hexlify(input));
    results[key] = {
      predicted: r.predicted,
      gasViaProxy: est.gasViaProxy.toString(),
      costBnb: Number(est.gasViaProxy * gasPriceWei) / 1e18,
    };
    console.log(
      `${artifactName.padEnd(20)} predicted: ${r.predicted} | gas: ${est.gasViaProxy} | cost: ${results[key].costBnb} BNB`
    );
  }

  // 1) NoelToken
  await step("token", "NoelToken",
    ["string", "string", "uint256", "uint256", "uint256", "address"],
    [TOKEN_NAME, TOKEN_SYMBOL, POOL_AMOUNT, TREASURY_AMOUNT, MAX_PER_WALLET, OWNER], "token");

  // 2) NoelNFT — needs the predicted token address
  await step("nft", "NoelNFT",
    ["string", "string", "uint256", "string", "address", "address", "address", "address"],
    [NFT_NAME, NFT_SYMBOL, MAX_SUPPLY, BASE_URI, results.token.predicted, OWNER, REGISTRY, OWNER],
    "nft");

  // 3) NoelMarketplace — needs the predicted NFT address
  await step("market", "NoelMarketplace",
    ["address", "address", "address"],
    [results.nft.predicted, OWNER, OWNER], "market");

  // 4) NoelDesk — needs the predicted token address
  await step("desk", "NoelDesk",
    ["address", "address", "address", "address"],
    [results.token.predicted, REGISTRY, OWNER, OWNER], "desk");

  // 5) NoelPresale — needs the predicted token address
  await step("presale", "NoelPresale",
    ["address", "uint256", "uint256", "uint256", "address"],
    [results.token.predicted, PRESALE_RATE, PRESALE_HARDCAP, PRESALE_DURATION, OWNER], "presale");

  // 6) NoelClaim — needs the predicted token + NFT addresses
  await step("claim", "NoelClaim",
    ["address", "address", "uint256", "address"],
    [results.token.predicted, results.nft.predicted, CLAIM_FEE, OWNER], "claim");

  results.proxy = PROXY;
  results.salt = ethers.ZeroHash;
  results.owner = OWNER;
  results.registry = REGISTRY;
  results.totalCostBnb =
    results.token.costBnb + results.nft.costBnb + results.market.costBnb +
    results.desk.costBnb + results.presale.costBnb + results.claim.costBnb;
  results.totalGas =
    Number(results.token.gasViaProxy) + Number(results.nft.gasViaProxy) +
    Number(results.market.gasViaProxy) + Number(results.desk.gasViaProxy) +
    Number(results.presale.gasViaProxy) + Number(results.claim.gasViaProxy);
  results.note =
    "PREDICTION ONLY — nothing deployed to mainnet. Gas estimated on local Hardhat network with identical proxy bytecode. Re-run after EVERY source edit; any edit shifts predictions.";

  const md = `# NOEL — CREATE2 predictions

> Prediction only — nothing deployed to mainnet. Generated by \`npx hardhat run scripts/predict.js\`.
> Re-run after EVERY source edit; any edit shifts the predictions.
> OWNER below is a PLACEHOLDER (Hardhat account #0) — replace it with the real project owner wallet and re-run before deploying for a real project.

- Proxy: \`${PROXY}\` (Arachnid deterministic deployment proxy)
- Salt: \`0x0000000000000000000000000000000000000000000000000000000000000000\` (32 zero bytes)
- Owner / royalty receiver / revenue recipient (placeholder): \`${OWNER}\`
- SPACE ID Agent ID registry (production value): \`${REGISTRY}\`

## Constructor args used for the prediction

| Contract | Constructor args |
|----------|------------------|
| NoelToken | name=\`${TOKEN_NAME}\`, symbol=\`${TOKEN_SYMBOL}\`, pool=540,000,000, treasury=460,000,000, maxPerWallet=600,000 (18 decimals), owner=\`${OWNER}\` |
| NoelNFT | name=\`${NFT_NAME}\`, symbol=\`${NFT_SYMBOL}\`, maxSupply=${MAX_SUPPLY}, baseURI=\`${BASE_URI}\`, token=\`${results.token.predicted}\`, royaltyReceiver=\`${OWNER}\`, registry=\`${REGISTRY}\`, owner=\`${OWNER}\` |
| NoelMarketplace | nft=\`${results.nft.predicted}\`, royaltyReceiver=\`${OWNER}\`, owner=\`${OWNER}\` |
| NoelDesk | token=\`${results.token.predicted}\`, registry=\`${REGISTRY}\`, royaltyReceiver=\`${OWNER}\`, owner=\`${OWNER}\` |
| NoelPresale | token=\`${results.token.predicted}\`, rate=20,000,000 tokens per 1 BNB, hardcapTokens=100,000,000, durationSeconds=${PRESALE_DURATION} (7 days), owner=\`${OWNER}\` |
| NoelClaim | token=\`${results.token.predicted}\`, nft=\`${results.nft.predicted}\`, claimFee=0.0001 BNB, owner=\`${OWNER}\` |

## Predicted addresses (deploy order)

| # | Contract | Predicted address |
|---|----------|-------------------|
| 1 | NoelToken | \`${results.token.predicted}\` |
| 2 | NoelNFT | \`${results.nft.predicted}\` |
| 3 | NoelMarketplace | \`${results.market.predicted}\` |
| 4 | NoelDesk | \`${results.desk.predicted}\` |
| 5 | NoelPresale | \`${results.presale.predicted}\` |
| 6 | NoelClaim | \`${results.claim.predicted}\` |

Estimated deploy gas (local, via proxy): token ${results.token.gasViaProxy}, NFT ${results.nft.gasViaProxy}, Market ${results.market.gasViaProxy}, Desk ${results.desk.gasViaProxy}, Presale ${results.presale.gasViaProxy}, Claim ${results.claim.gasViaProxy}; total ${results.totalGas} gas, ~${results.totalCostBnb} BNB @ 0.05 gwei.

BNB price note: at 0.05 gwei the gas cost is ~${results.totalCostBnb} BNB regardless of BNB price; in USD that is ~$${(results.totalCostBnb * 600).toFixed(4)} at $600/BNB and ~$${(results.totalCostBnb * 1000).toFixed(4)} at $1,000/BNB (illustrative only — check the live BNB price before deploying).

## Deploy order

1. Deploy \`NoelToken\` via the proxy with inputdata \`token_inputdata.txt\`.
2. Deploy \`NoelNFT\` via the proxy with inputdata \`nft_inputdata.txt\`.
3. Deploy \`NoelMarketplace\` via the proxy with inputdata \`market_inputdata.txt\`.
4. Deploy \`NoelDesk\` via the proxy with inputdata \`desk_inputdata.txt\`.
5. Deploy \`NoelPresale\` via the proxy with inputdata \`presale_inputdata.txt\`.
6. Deploy \`NoelClaim\` via the proxy with inputdata \`claim_inputdata.txt\`.

Each \`*_inputdata.txt\` is salt (32 zero bytes) + creation bytecode, sent as the
data of a transaction to the proxy.

## Post-deploy wiring (in this order — do not skip steps)

1. **Fund the Desk claim pool:** \`token.transfer(desk, poolAmount)\` — e.g. 540,000,000 tokens for the template split (or the project's pool amount). The token constructor mints BOTH tranches (pool + treasury) to the owner — this is deliberate: the token cannot take the Desk address in its constructor because of a CREATE2 circular dependency (the Desk's creation code embeds the token address, so the token must deploy before the Desk exists). Until this transfer lands, Desk claims revert with InsufficientPool.
2. **Set the NFT as the token minter:** \`token.setMinter(nft)\`. Do this ONCE. NEVER call \`setMinter\` again afterwards — it REPLACES the minter and breaks NFT bonus accrual (see TEMPLATE.md, lesson a).
3. **Fund the Presale:** \`token.transfer(presale, saleAllocation)\` — at least the hardcap (100,000,000 tokens for the template defaults) — BEFORE the sale starts. Claims pay from the Presale's own balance.
4. **Fund the Claim contract:** \`token.transfer(claim, claimFunding)\` — enough to cover expected claims (claimAmountPerNft × expected claims) — BEFORE claims open.
5. **Open the mint:** \`nft.setMintOpen(true)\`.
6. (Optional) Set Desk case subjects: \`desk.setCaseSubject(caseId, "subject")\` per case as they open. Filing opens automatically at deploy (GENESIS = Desk deployment block); cases roll every 3 hours from there.

## NEVER do this

- **NEVER call \`token.setMinter(...)\` a second time** on a live token whose minter is the NFT. setMinter REPLACES the minter — calling it again breaks bonus accrual.
- **NEVER fund Desk claims via \`token.accrue()\`.** The Desk pays claims by direct ERC20 transfer from its own token balance. The Desk must NOT be made the token minter.
`;

  fs.writeFileSync(path.join(outDir, "predictions.md"), md);

  console.log("Total est. gas:", results.totalGas, "| Total est. cost @0.05 gwei:", results.totalCostBnb, "BNB");
  console.log("Files written: token/nft/market/desk/presale/claim *_inputdata.txt, predictions.md");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
