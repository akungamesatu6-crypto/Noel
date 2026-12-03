// NOEL — comprehensive test suite (Hardhat/ethers + chai).
// Local Hardhat network only. No live chain, no mainnet.
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const POOL = ethers.parseEther("540000000");
const TREASURY = ethers.parseEther("460000000");
const MAX_PER_WALLET = ethers.parseEther("600000");
const BONUS = ethers.parseEther("120000");
const RATE = ethers.parseEther("20000000"); // tokens per 1 BNB
const HARDCAP = ethers.parseEther("100000000");
const DURATION = 7 * 24 * 3600;
const CLAIM_FEE = ethers.parseEther("0.0001");
const ONE_DAY = 24 * 3600;

function seedOfJs(caseId) {
  const h = ethers.solidityPackedKeccak256(["uint256"], [caseId]);
  return Number(BigInt(h) % 1000n);
}

async function deployToken(owner, pool = POOL, treasury = TREASURY, cap = MAX_PER_WALLET) {
  const Token = await ethers.getContractFactory("NoelToken");
  return Token.deploy("NOEL", "NOEL", pool, treasury, cap, owner.address);
}

async function deployNft(owner, tokenAddr, registryAddr, maxSupply = 2222) {
  const Nft = await ethers.getContractFactory("NoelNFT");
  return Nft.deploy(
    "NOEL",
    "NOEL",
    maxSupply,
    "https://noel-nft.vercel.app/metadata/",
    tokenAddr,
    owner.address, // royaltyReceiver
    registryAddr,
    owner.address
  );
}

async function fullDeploy() {
  const [owner, alice, bob, carol, royalty] = await ethers.getSigners();
  const Registry = await ethers.getContractFactory("MockAgentRegistry");
  const registry = await Registry.deploy();
  const token = await deployToken(owner);
  const nft = await deployNft(owner, await token.getAddress(), await registry.getAddress());
  await token.setMinter(await nft.getAddress());
  await nft.setMintOpen(true);
  const Market = await ethers.getContractFactory("NoelMarketplace");
  const market = await Market.deploy(await nft.getAddress(), royalty.address, owner.address);
  const Desk = await ethers.getContractFactory("NoelDesk");
  const desk = await Desk.deploy(
    await token.getAddress(),
    await registry.getAddress(),
    owner.address,
    owner.address
  );
  await token.transfer(await desk.getAddress(), ethers.parseEther("10000000"));
  const Presale = await ethers.getContractFactory("NoelPresale");
  const presale = await Presale.deploy(
    await token.getAddress(),
    RATE,
    HARDCAP,
    DURATION,
    owner.address
  );
  await token.transfer(await presale.getAddress(), HARDCAP);
  const Claim = await ethers.getContractFactory("NoelClaim");
  const claimC = await Claim.deploy(
    await token.getAddress(),
    await nft.getAddress(),
    CLAIM_FEE,
    owner.address
  );
  await token.transfer(await claimC.getAddress(), ethers.parseEther("1000000"));
  // Agent IDs for the named signers.
  await registry.setBalances(
    [owner.address, alice.address, bob.address, carol.address, royalty.address],
    1
  );
  return { owner, alice, bob, carol, royalty, registry, token, nft, market, desk, presale, claimC };
}

/// Fund + register N fresh random wallets as Agent ID holders.
async function makeResearchers(owner, registry, n) {
  const wallets = [];
  for (let i = 0; i < n; i++) wallets.push(ethers.Wallet.createRandom().connect(ethers.provider));
  await registry.setBalances(wallets.map((w) => w.address), 1);
  for (const w of wallets) {
    await owner.sendTransaction({ to: w.address, value: ethers.parseEther("0.01") });
  }
  return wallets;
}

describe("NoelToken", function () {
  it("mints pool + treasury tranches to the owner", async function () {
    const [owner] = await ethers.getSigners();
    const token = await deployToken(owner);
    expect(await token.balanceOf(owner.address)).to.equal(POOL + TREASURY);
    expect(await token.totalSupply()).to.equal(POOL + TREASURY);
    expect(await token.name()).to.equal("NOEL");
    expect(await token.symbol()).to.equal("NOEL");
    expect(await token.decimals()).to.equal(18);
  });

  it("setMinter REPLACES the minter; only owner can call it", async function () {
    const [owner, alice, bob] = await ethers.getSigners();
    const token = await deployToken(owner);
    expect(await token.minter()).to.equal(owner.address);
    await expect(token.connect(alice).setMinter(bob.address)).to.be.revertedWithCustomError(
      token,
      "OwnableUnauthorizedAccount"
    );
    await token.setMinter(bob.address);
    expect(await token.minter()).to.equal(bob.address);
    // Old minter can no longer accrue.
    await expect(token.accrue(alice.address, 100n)).to.be.revertedWithCustomError(token, "NotMinter");
    // New minter can.
    await token.connect(bob).accrue(alice.address, ethers.parseEther("100"));
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("100"));
  });

  it("accrue enforces the per-wallet cap", async function () {
    const [owner, alice] = await ethers.getSigners();
    const token = await deployToken(owner);
    await token.accrue(alice.address, MAX_PER_WALLET);
    expect(await token.accruedOf(alice.address)).to.equal(MAX_PER_WALLET);
    await expect(token.accrue(alice.address, 1n)).to.be.revertedWithCustomError(
      token,
      "CapExceeded"
    );
    // A different wallet still has its own full cap.
    await token.accrue(owner.address, ethers.parseEther("100"));
    expect(await token.accruedOf(owner.address)).to.equal(ethers.parseEther("100"));
  });

  it("burn reduces balance and supply", async function () {
    const [owner, alice] = await ethers.getSigners();
    const token = await deployToken(owner);
    await token.accrue(alice.address, ethers.parseEther("500"));
    const supplyBefore = await token.totalSupply();
    await token.connect(alice).burn(ethers.parseEther("200"));
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("300"));
    expect(await token.totalSupply()).to.equal(supplyBefore - ethers.parseEther("200"));
  });
});

describe("NoelNFT", function () {
  it("mint #1 FREE, #2..#6 at exact ladder prices, #7 reverts OverLimit", async function () {
    const { alice, nft } = await fullDeploy();
    const prices = [
      0n,
      ethers.parseEther("0.0005"),
      ethers.parseEther("0.001"),
      ethers.parseEther("0.002"),
      ethers.parseEther("0.003"),
      ethers.parseEther("0.005"),
    ];
    for (let i = 0; i < 6; i++) {
      expect(await nft.priceFor(alice.address)).to.equal(prices[i]);
      await nft.connect(alice).mint({ value: prices[i] });
      expect(await nft.mintedOf(alice.address)).to.equal(i + 1);
      expect(await nft.ownerOf(i + 1)).to.equal(alice.address);
    }
    expect(await nft.totalMinted()).to.equal(6);
    expect(await nft.freeMinted()).to.equal(1);
    expect(await nft.paidMinted()).to.equal(5);
    await expect(nft.priceFor(alice.address)).to.be.revertedWithCustomError(nft, "OverLimit");
    await expect(nft.connect(alice).mint({ value: ethers.parseEther("0.005") })).to.be.revertedWithCustomError(
      nft,
      "OverLimit"
    );
  });

  it("wrong value reverts WrongValue (free mint with value, paid mint underpaid)", async function () {
    const { alice, bob, nft } = await fullDeploy();
    await expect(
      nft.connect(alice).mint({ value: ethers.parseEther("0.0005") })
    ).to.be.revertedWithCustomError(nft, "WrongValue");
    await nft.connect(alice).mint({ value: 0 });
    await expect(
      nft.connect(alice).mint({ value: ethers.parseEther("0.001") })
    ).to.be.revertedWithCustomError(nft, "WrongValue").withArgs(ethers.parseEther("0.0005"));
    await expect(nft.connect(bob).mint({ value: 0 })).to.not.be.reverted; // bob #1 free ok
  });

  it("reverts without an Agent ID (NotAgent)", async function () {
    const { nft } = await fullDeploy();
    const noId = ethers.Wallet.createRandom().connect(ethers.provider);
    await expect(nft.connect(noId).mint()).to.be.revertedWithCustomError(nft, "NotAgent");
  });

  it("reverts when called from another contract (NotEOA)", async function () {
    const { owner, registry, nft } = await fullDeploy();
    const Caller = await ethers.getContractFactory("NftCaller");
    const caller = await Caller.deploy();
    await registry.setBalance(await caller.getAddress(), 1);
    await expect(caller.mint(await nft.getAddress())).to.be.revertedWithCustomError(
      nft,
      "NotEOA"
    );
    void owner;
  });

  it("reverts when mintOpen is false, mints again after reopening", async function () {
    const { alice, nft } = await fullDeploy();
    await nft.setMintOpen(false);
    await expect(nft.connect(alice).mint()).to.be.revertedWithCustomError(nft, "MintClosed");
    await nft.setMintOpen(true);
    await expect(nft.connect(alice).mint()).to.not.be.reverted;
  });

  it("royaltyInfo is 5% to the receiver, and the receiver is owner-settable", async function () {
    const { owner, royalty, nft } = await fullDeploy();
    const [receiver, amount] = await nft.royaltyInfo(1, 10000);
    expect(receiver).to.equal(owner.address);
    expect(amount).to.equal(500);
    await nft.setRoyaltyReceiver(royalty.address);
    const [receiver2, amount2] = await nft.royaltyInfo(1, 10000);
    expect(receiver2).to.equal(royalty.address);
    expect(amount2).to.equal(500);
    expect(await nft.royaltyReceiver()).to.equal(royalty.address);
  });

  it("baseURI is used in tokenURI and is owner-settable", async function () {
    const { alice, nft } = await fullDeploy();
    await nft.connect(alice).mint();
    expect(await nft.tokenURI(1)).to.equal("https://noel-nft.vercel.app/metadata/1");
    await nft.setBaseURI("https://new.example/meta/");
    expect(await nft.tokenURI(1)).to.equal("https://new.example/meta/1");
  });

  it("paid mints accrue 120,000 tokens each; free mint accrues 0", async function () {
    const { alice, token, nft } = await fullDeploy();
    await nft.connect(alice).mint(); // free
    expect(await token.balanceOf(alice.address)).to.equal(0);
    await nft.connect(alice).mint({ value: ethers.parseEther("0.0005") });
    expect(await token.balanceOf(alice.address)).to.equal(BONUS);
    await nft.connect(alice).mint({ value: ethers.parseEther("0.001") });
    expect(await token.balanceOf(alice.address)).to.equal(BONUS * 2n);
    expect(await token.accruedOf(alice.address)).to.equal(BONUS * 2n);
  });

  it("mint reverts SoldOut at maxSupply", async function () {
    const [owner, alice, bob, carol] = await ethers.getSigners();
    const Registry = await ethers.getContractFactory("MockAgentRegistry");
    const registry = await Registry.deploy();
    const token = await deployToken(owner);
    const nft = await deployNft(owner, await token.getAddress(), await registry.getAddress(), 2);
    await token.setMinter(await nft.getAddress());
    await nft.setMintOpen(true);
    await registry.setBalances([alice.address, bob.address, carol.address], 1);
    await nft.connect(alice).mint();
    await nft.connect(bob).mint();
    await expect(nft.connect(carol).mint()).to.be.revertedWithCustomError(nft, "SoldOut");
  });

  it("owner can change bonusPerPaidMint / freeBonus", async function () {
    const [owner, alice] = await ethers.getSigners();
    const Registry = await ethers.getContractFactory("MockAgentRegistry");
    const registry = await Registry.deploy();
    const token = await deployToken(owner);
    const nft = await deployNft(owner, await token.getAddress(), await registry.getAddress());
    await token.setMinter(await nft.getAddress());
    await nft.setMintOpen(true);
    await registry.setBalance(alice.address, 1);
    await nft.setBonus(ethers.parseEther("1000"), ethers.parseEther("10"));
    await nft.connect(alice).mint(); // free now accrues 10
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("10"));
    await nft.connect(alice).mint({ value: ethers.parseEther("0.0005") });
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("1010"));
  });
});

describe("NoelMarketplace (escrow)", function () {
  it("list escrows the NFT, delist returns it", async function () {
    const { alice, nft, market } = await fullDeploy();
    await nft.connect(alice).mint();
    await nft.connect(alice).approve(await market.getAddress(), 1);
    await market.connect(alice).list(1, ethers.parseEther("1"));
    expect(await nft.ownerOf(1)).to.equal(await market.getAddress());
    const [seller, price, active] = await market.listing(1);
    expect(seller).to.equal(alice.address);
    expect(price).to.equal(ethers.parseEther("1"));
    expect(active).to.equal(true);
    await market.connect(alice).delist(1);
    expect(await nft.ownerOf(1)).to.equal(alice.address);
    expect((await market.listing(1))[2]).to.equal(false);
  });

  it("buy pays seller 95% and royalty receiver 5%, transfers the NFT", async function () {
    const { alice, bob, royalty, nft, market } = await fullDeploy();
    await nft.connect(alice).mint();
    await nft.connect(alice).approve(await market.getAddress(), 1);
    await market.connect(alice).list(1, ethers.parseEther("1"));
    await expect(market.connect(bob).buy(1, { value: ethers.parseEther("1") }))
      .to.changeEtherBalances(
        [alice, royalty],
        [ethers.parseEther("0.95"), ethers.parseEther("0.05")]
      );
    expect(await nft.ownerOf(1)).to.equal(bob.address);
    expect((await market.listing(1))[2]).to.equal(false);
  });

  it("buy with wrong price reverts WrongValue; buying an unlisted token reverts NotActive", async function () {
    const { alice, bob, nft, market } = await fullDeploy();
    await nft.connect(alice).mint();
    await nft.connect(alice).approve(await market.getAddress(), 1);
    await market.connect(alice).list(1, ethers.parseEther("1"));
    await expect(
      market.connect(bob).buy(1, { value: ethers.parseEther("0.5") })
    ).to.be.revertedWithCustomError(market, "WrongValue");
    await expect(
      market.connect(bob).buy(999, { value: ethers.parseEther("1") })
    ).to.be.revertedWithCustomError(market, "NotActive");
  });

  it("non-owner cannot list; listing without approval reverts", async function () {
    const { alice, bob, nft, market } = await fullDeploy();
    await nft.connect(alice).mint();
    await expect(
      market.connect(bob).list(1, ethers.parseEther("1"))
    ).to.be.revertedWithCustomError(market, "NotTokenOwner");
    await expect(
      market.connect(alice).list(1, ethers.parseEther("1"))
    ).to.be.revertedWithCustomError(nft, "ERC721InsufficientApproval");
  });

  it("only the seller can delist or update the price", async function () {
    const { alice, bob, nft, market } = await fullDeploy();
    await nft.connect(alice).mint();
    await nft.connect(alice).approve(await market.getAddress(), 1);
    await market.connect(alice).list(1, ethers.parseEther("1"));
    await expect(market.connect(bob).delist(1)).to.be.revertedWithCustomError(
      market,
      "NotSeller"
    );
    await expect(
      market.connect(bob).updatePrice(1, ethers.parseEther("2"))
    ).to.be.revertedWithCustomError(market, "NotSeller");
    await market.connect(alice).updatePrice(1, ethers.parseEther("2"));
    expect((await market.listing(1))[1]).to.equal(ethers.parseEther("2"));
  });
});

describe("NoelDesk", function () {
  it("case timing: GENESIS + 3h rolls cases, isSealed flips", async function () {
    const { desk } = await fullDeploy();
    expect(await desk.currentCaseId()).to.equal(0);
    expect(await desk.isSealed(0)).to.equal(false);
    await time.increase(3 * 3600 + 1);
    expect(await desk.isSealed(0)).to.equal(true);
    expect(await desk.currentCaseId()).to.equal(1);
    expect(await desk.CASE_DURATION()).to.equal(3 * 3600);
  });

  it("filing ladder: #1 free, #2-5 @ 0.0002, #6-10 @ 0.0004, #11 reverts OverLimit", async function () {
    const { alice, desk } = await fullDeploy();
    const p2 = ethers.parseEther("0.0002");
    const p6 = ethers.parseEther("0.0004");
    expect(await desk.priceFor(alice.address, 0)).to.equal(0);
    await desk.connect(alice).fileFinding(0);
    expect(await desk.priceFor(alice.address, 0)).to.equal(p2);
    for (let i = 0; i < 4; i++) await desk.connect(alice).fileFinding(0, { value: p2 });
    expect(await desk.priceFor(alice.address, 0)).to.equal(p6);
    for (let i = 0; i < 5; i++) await desk.connect(alice).fileFinding(0, { value: p6 });
    expect(await desk.filingsOf(alice.address, 0)).to.equal(10);
    expect(await desk.totalFindings()).to.equal(10);
    await expect(desk.priceFor(alice.address, 0)).to.be.revertedWithCustomError(
      desk,
      "OverLimit"
    );
    await expect(
      desk.connect(alice).fileFinding(0, { value: p6 })
    ).to.be.revertedWithCustomError(desk, "OverLimit");
  });

  it("filing reverts: wrong case, wrong value, no Agent ID, contract caller", async function () {
    const { alice, desk, registry } = await fullDeploy();
    await expect(desk.connect(alice).fileFinding(999)).to.be.revertedWithCustomError(
      desk,
      "WrongCase"
    );
    await desk.connect(alice).fileFinding(0); // free #1
    await expect(
      desk.connect(alice).fileFinding(0, { value: 0 })
    ).to.be.revertedWithCustomError(desk, "WrongValue");
    const noId = ethers.Wallet.createRandom().connect(ethers.provider);
    await expect(desk.connect(noId).fileFinding(0)).to.be.revertedWithCustomError(
      desk,
      "NotAgent"
    );
    const Caller = await ethers.getContractFactory("DeskCaller");
    const caller = await Caller.deploy();
    await registry.setBalance(await caller.getAddress(), 1);
    await expect(caller.file(await desk.getAddress(), 0)).to.be.revertedWithCustomError(
      desk,
      "NotEOA"
    );
  });

  it("Desk IS the Finding ERC721: filing mints a Finding to the researcher, royalty 5%", async function () {
    const { alice, owner, desk } = await fullDeploy();
    await desk.connect(alice).fileFinding(0);
    expect(await desk.ownerOf(1)).to.equal(alice.address);
    expect(await desk.totalFindings()).to.equal(1);
    const [receiver, amount] = await desk.royaltyInfo(1, 10000);
    expect(receiver).to.equal(owner.address);
    expect(amount).to.equal(500);
    expect(await desk.tokenURI(1)).to.include("data:application/json;base64,");
    const info = await desk.findingInfo(1);
    expect(info[0]).to.equal(0); // caseId
    expect(info[1]).to.equal(alice.address); // researcher
    expect(info[2]).to.equal(false); // claimed
  });

  it("Cold verdict (<25 researchers): claim pays 2,500, fee 0.0001, once only", async function () {
    const { alice, token, desk } = await fullDeploy();
    await desk.connect(alice).fileFinding(0);
    expect(await desk.verdictOf(0)).to.equal(0); // Cold
    await expect(
      desk.connect(alice).claim(1, { value: ethers.parseEther("0.0001") })
    ).to.be.revertedWithCustomError(desk, "CaseNotSealed");
    await time.increase(3 * 3600 + 1);
    expect(await desk.claimFeeFor(1)).to.equal(ethers.parseEther("0.0001"));
    await desk.connect(alice).claim(1, { value: ethers.parseEther("0.0001") });
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("2500"));
    expect(await desk.totalClaimed()).to.equal(1);
    await expect(
      desk.connect(alice).claim(1, { value: ethers.parseEther("0.0001") })
    ).to.be.revertedWithCustomError(desk, "AlreadyClaimed");
  });

  it("Developing verdict (25-100 researchers): claim pays 12,500, fee 0.0002", async function () {
    const { owner, registry, token, desk } = await fullDeploy();
    const researchers = await makeResearchers(owner, registry, 30);
    for (const w of researchers) await desk.connect(w).fileFinding(0);
    expect(await desk.researcherCount(0)).to.equal(30);
    expect(await desk.verdictOf(0)).to.equal(1); // Developing
    await time.increase(3 * 3600 + 1);
    await desk.connect(researchers[0]).claim(1, { value: ethers.parseEther("0.0002") });
    expect(await token.balanceOf(researchers[0].address)).to.equal(ethers.parseEther("12500"));
  });

  it("Confirmed verdict (>100 researchers): claim pays 60,000, fee 0.0003", async function () {
    const { owner, registry, token, desk } = await fullDeploy();
    const researchers = await makeResearchers(owner, registry, 101);
    for (const w of researchers) await desk.connect(w).fileFinding(0);
    expect(await desk.researcherCount(0)).to.equal(101);
    expect(await desk.verdictOf(0)).to.equal(2); // Confirmed
    await time.increase(3 * 3600 + 1);
    await desk.connect(researchers[0]).claim(1, { value: ethers.parseEther("0.0003") });
    expect(await token.balanceOf(researchers[0].address)).to.equal(ethers.parseEther("60000"));
  });

  it("Anomaly verdict (seed >= 970): claim pays 250,000, fee 0.0005", async function () {
    const { owner, alice, registry, token, desk } = await fullDeploy();
    // Find a future caseId whose seed is an anomaly, then jump time to it.
    let target = 1;
    while (seedOfJs(target) < 970) target++;
    expect(await desk.seedOf(target)).to.equal(seedOfJs(target));
    const genesis = await desk.GENESIS();
    await time.increaseTo(genesis + BigInt(target) * 10800n + 60n);
    expect(await desk.currentCaseId()).to.equal(target);
    expect(await desk.verdictOf(target)).to.equal(3); // Anomaly
    await desk.connect(alice).fileFinding(target);
    await time.increase(3 * 3600 + 1);
    await desk.connect(alice).claim(1, { value: ethers.parseEther("0.0005") });
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("250000"));
    void owner;
    void registry;
  });

  it("claim reverts when the Desk pool is unfunded (InsufficientPool)", async function () {
    const [owner, alice] = await ethers.getSigners();
    const Registry = await ethers.getContractFactory("MockAgentRegistry");
    const registry = await Registry.deploy();
    const token = await deployToken(owner);
    const Desk = await ethers.getContractFactory("NoelDesk");
    const desk = await Desk.deploy(
      await token.getAddress(),
      await registry.getAddress(),
      owner.address,
      owner.address
    );
    await registry.setBalance(alice.address, 1);
    await desk.connect(alice).fileFinding(0);
    await time.increase(3 * 3600 + 1);
    await expect(
      desk.connect(alice).claim(1, { value: ethers.parseEther("0.0001") })
    ).to.be.revertedWithCustomError(desk, "InsufficientPool");
  });

  it("claim must come from the Finding owner (marketplace buyer can claim, researcher cannot after sale)", async function () {
    const { alice, bob, desk } = await fullDeploy();
    await desk.connect(alice).fileFinding(0);
    await time.increase(3 * 3600 + 1);
    // Bob has no Agent ID and never filed — he still cannot claim someone else's Finding.
    await expect(
      desk.connect(bob).claim(1, { value: ethers.parseEther("0.0001") })
    ).to.be.revertedWithCustomError(desk, "NotFindingOwner");
    // Sell the Finding to Bob; Bob (no Agent ID) CAN claim it.
    await desk.connect(alice).transferFrom(alice.address, bob.address, 1);
    await desk.connect(bob).claim(1, { value: ethers.parseEther("0.0001") });
    expect(await desk.totalClaimed()).to.equal(1);
  });

  it("caseInfo / findingInfo / setCaseSubject", async function () {
    const { alice, owner, desk } = await fullDeploy();
    await desk.connect(alice).fileFinding(0);
    const info = await desk.caseInfo(0);
    expect(info[0]).to.equal("Open investigation");
    expect(info[1]).to.equal(1); // researchers
    expect(info[2]).to.equal(1); // findings
    expect(info[3]).to.equal(false); // sealed
    expect(info[4]).to.equal(0); // verdict Cold
    await expect(desk.connect(alice).setCaseSubject(0, "X")).to.be.revertedWithCustomError(
      desk,
      "OwnableUnauthorizedAccount"
    );
    await desk.connect(owner).setCaseSubject(0, "Test subject");
    expect((await desk.caseInfo(0))[0]).to.equal("Test subject");
    expect(await desk.claimPool()).to.equal(ethers.parseEther("10000000"));
  });
});

describe("NoelPresale", function () {
  it("buy allocates tokens at the fixed rate; hardcap enforced", async function () {
    const { alice, bob, presale } = await fullDeploy();
    await presale.connect(alice).buy({ value: ethers.parseEther("1") });
    expect(await presale.allocations(alice.address)).to.equal(ethers.parseEther("20000000"));
    await presale.connect(bob).buy({ value: ethers.parseEther("0.5") });
    expect(await presale.allocations(bob.address)).to.equal(ethers.parseEther("10000000"));
    expect(await presale.totalAllocated()).to.equal(ethers.parseEther("30000000"));
    expect(await presale.totalRaised()).to.equal(ethers.parseEther("1.5"));
    // 70M left of the 100M hardcap: 3.5 BNB fits exactly, anything more reverts.
    await presale.connect(alice).buy({ value: ethers.parseEther("3.5") });
    expect(await presale.totalAllocated()).to.equal(HARDCAP);
    await expect(
      presale.connect(bob).buy({ value: ethers.parseEther("0.1") })
    ).to.be.revertedWithCustomError(presale, "HardcapExceeded");
  });

  it("claim before end reverts; claim after end pays tokens; second claim reverts", async function () {
    const { alice, token, presale } = await fullDeploy();
    await presale.connect(alice).buy({ value: ethers.parseEther("1") });
    await expect(presale.connect(alice).claim()).to.be.revertedWithCustomError(
      presale,
      "SaleNotEnded"
    );
    await time.increase(DURATION + 1);
    await presale.connect(alice).claim();
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("20000000"));
    await expect(presale.connect(alice).claim()).to.be.revertedWithCustomError(
      presale,
      "NothingToClaim"
    );
  });

  it("buy after end reverts; owner withdraws raised BNB only after end", async function () {
    const { owner, alice, presale } = await fullDeploy();
    await presale.connect(alice).buy({ value: ethers.parseEther("2") });
    await expect(presale.withdrawBNB()).to.be.revertedWithCustomError(presale, "SaleNotEnded");
    await time.increase(DURATION + 1);
    await expect(presale.connect(alice).buy({ value: ethers.parseEther("1") })).to.be.revertedWithCustomError(
      presale,
      "NotActive"
    );
    await expect(presale.connect(owner).withdrawBNB()).to.changeEtherBalance(
      owner,
      ethers.parseEther("2")
    );
    expect(await ethers.provider.getBalance(await presale.getAddress())).to.equal(0);
  });

  it("claim reverts when the presale was never funded with tokens", async function () {
    const [owner, alice] = await ethers.getSigners();
    const token = await deployToken(owner);
    const Presale = await ethers.getContractFactory("NoelPresale");
    const presale = await Presale.deploy(
      await token.getAddress(),
      RATE,
      HARDCAP,
      DURATION,
      owner.address
    );
    await presale.connect(alice).buy({ value: ethers.parseEther("1") });
    await time.increase(DURATION + 1);
    await expect(presale.connect(alice).claim()).to.be.revertedWithCustomError(
      presale,
      "InsufficientSaleBalance"
    );
  });
});

describe("NoelClaim", function () {
  it("NFT owner claims once, pays the fee, receives claimAmountPerNft", async function () {
    const { owner, alice, token, nft, claimC } = await fullDeploy();
    await nft.connect(alice).mint(); // tokenId 1
    await expect(claimC.connect(alice).claim(1, { value: CLAIM_FEE })).to.changeEtherBalance(
      owner,
      CLAIM_FEE
    );
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("25000"));
    expect(await claimC.claimed(1)).to.equal(true);
    expect(await claimC.totalClaimed()).to.equal(1);
    await expect(
      claimC.connect(alice).claim(1, { value: CLAIM_FEE })
    ).to.be.revertedWithCustomError(claimC, "AlreadyClaimed");
  });

  it("non-owner cannot claim; wrong fee reverts WrongValue", async function () {
    const { alice, bob, nft, claimC } = await fullDeploy();
    await nft.connect(alice).mint();
    await expect(
      claimC.connect(bob).claim(1, { value: CLAIM_FEE })
    ).to.be.revertedWithCustomError(claimC, "NotNFTOwner");
    await expect(claimC.connect(alice).claim(1, { value: 0 })).to.be.revertedWithCustomError(
      claimC,
      "WrongValue"
    );
  });

  it("owner can change claimAmountPerNft; unfunded claim reverts InsufficientPool", async function () {
    const [owner, alice, bob] = await ethers.getSigners();
    const Registry = await ethers.getContractFactory("MockAgentRegistry");
    const registry = await Registry.deploy();
    const token = await deployToken(owner);
    const nft = await deployNft(owner, await token.getAddress(), await registry.getAddress());
    await token.setMinter(await nft.getAddress());
    await nft.setMintOpen(true);
    await registry.setBalances([alice.address, bob.address], 1);
    const Claim = await ethers.getContractFactory("NoelClaim");
    const claimC = await Claim.deploy(
      await token.getAddress(),
      await nft.getAddress(),
      CLAIM_FEE,
      owner.address
    );
    await nft.connect(alice).mint(); // tokenId 1
    await expect(
      claimC.connect(alice).claim(1, { value: CLAIM_FEE })
    ).to.be.revertedWithCustomError(claimC, "InsufficientPool");
    // Fund, then change the amount before claiming.
    await token.transfer(await claimC.getAddress(), ethers.parseEther("100000"));
    await claimC.setClaimAmount(ethers.parseEther("50000"));
    await claimC.connect(alice).claim(1, { value: CLAIM_FEE });
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("50000"));
    // A second NFT claims the new amount too.
    await nft.connect(bob).mint(); // tokenId 2
    await claimC.connect(bob).claim(2, { value: CLAIM_FEE });
    expect(await token.balanceOf(bob.address)).to.equal(ethers.parseEther("50000"));
  });
});
