import { expect } from "chai";
import { network } from "hardhat";

const { ethers, fhevm } = await network.getOrCreate();

const MUSD = 1_000_000n; // 6 decimals

async function deploy() {
  const [owner, lender, borrower, auditor, stranger, ...rest] = await ethers.getSigners();
  const token: any = await ethers.deployContract("MockStablecoin");
  const layak: any = await ethers.deployContract("LayakSeal", [await token.getAddress(), lender.address]);
  const layakAddress = await layak.getAddress();
  // Fund the lending pool with mock stablecoin (testnet faucet mint).
  await (await token.mint(lender.address, 100_000n * MUSD)).wait();
  await (await token.connect(lender).approve(layakAddress, 50_000n * MUSD)).wait();
  await (await layak.connect(lender).fundPool(50_000n * MUSD)).wait();
  return { owner, lender, borrower, auditor, stranger, rest, token, layak, layakAddress };
}

async function submitProfile(ctx: any, who: any, revenue: number, months: number) {
  const enc = await fhevm.client.encryptValues({
    values: [
      { type: "euint64", value: BigInt(revenue) },
      { type: "euint64", value: BigInt(months) },
    ],
    contractAddress: ctx.layakAddress,
    userAddress: who.address,
  });
  const tx = await ctx.layak
    .connect(who)
    .submitProfile(enc.encryptedValues[0], enc.encryptedValues[1], enc.inputProof);
  return tx.wait();
}

async function tierAs(ctx: any, borrowerAddr: string, viewer: any): Promise<number> {
  return fhevm.helpers.decryptUint8({
    euint8: await ctx.layak.tierHandle(borrowerAddr),
    contractAddress: ctx.layakAddress,
    userAddress: viewer.address,
  });
}

async function maxLoanAs(ctx: any, borrowerAddr: string, viewer: any): Promise<bigint> {
  return fhevm.helpers.decryptUint64({
    euint64: await ctx.layak.maxLoanHandle(borrowerAddr),
    contractAddress: ctx.layakAddress,
    userAddress: viewer.address,
  });
}

async function expectDecryptFails(p: Promise<unknown>) {
  let threw = false;
  try {
    await p;
  } catch {
    threw = true;
  }
  expect(threw, "decryption should have been rejected by ACL").to.eq(true);
}

describe("LayakSeal (mock FHE)", function () {
  it("computes the correct tier + ceiling at every threshold boundary", async function () {
    const ctx = await deploy();
    // [revenue/month, businessMonths, expectedTier, expectedCeilingWholeMusd]
    const cases: Array<[number, number, number, bigint]> = [
      [5_000, 24, 3, 10_000n], // A: exactly at both thresholds
      [4_999, 24, 2, 5_000n], // 1 below A revenue -> B
      [5_000, 23, 2, 5_000n], // 1 below A months -> B
      [2_000, 12, 2, 5_000n], // B: exactly at both thresholds
      [1_999, 12, 1, 1_000n], // 1 below B revenue -> C
      [2_000, 11, 1, 1_000n], // 1 below B months -> C
      [500, 6, 1, 1_000n], // C: exactly at both thresholds
      [499, 6, 0, 0n], // 1 below C revenue -> not eligible
      [500, 5, 0, 0n], // 1 below C months -> not eligible
      [100_000, 3, 0, 0n], // huge revenue cannot bypass business-age gate
    ];
    for (let i = 0; i < cases.length; i++) {
      const who = ctx.rest[i];
      const [revenue, months, tier, ceiling] = cases[i];
      await submitProfile(ctx, who, revenue, months);
      expect(await tierAs(ctx, who.address, ctx.lender), `tier rev=${revenue} months=${months}`).to.eq(tier);
      expect(await maxLoanAs(ctx, who.address, ctx.lender), `ceiling rev=${revenue} months=${months}`).to.eq(
        ceiling * MUSD,
      );
    }
  });

  it("ACL: lender sees tier only, stranger sees nothing, auditor only after borrower grant", async function () {
    const ctx = await deploy();
    await submitProfile(ctx, ctx.borrower, 7_777, 30); // tier A

    // On-chain ACL introspection.
    expect(await ctx.layak.canDecryptTier(ctx.borrower.address, ctx.lender.address)).to.eq(true);
    expect(await ctx.layak.canDecryptRevenue(ctx.borrower.address, ctx.lender.address)).to.eq(false);
    expect(await ctx.layak.canDecryptTier(ctx.borrower.address, ctx.stranger.address)).to.eq(false);
    expect(await ctx.layak.canDecryptRevenue(ctx.borrower.address, ctx.auditor.address)).to.eq(false);

    // Lender decrypts tier, but revenue decryption is rejected.
    expect(await tierAs(ctx, ctx.borrower.address, ctx.lender)).to.eq(3);
    await expectDecryptFails(
      fhevm.helpers.decryptUint64({
        euint64: await ctx.layak.revenueHandle(ctx.borrower.address),
        contractAddress: ctx.layakAddress,
        userAddress: ctx.lender.address,
      }),
    );
    // Stranger cannot decrypt even the tier.
    await expectDecryptFails(tierAs(ctx, ctx.borrower.address, ctx.stranger));
    // Auditor cannot decrypt revenue before the grant.
    await expectDecryptFails(
      fhevm.helpers.decryptUint64({
        euint64: await ctx.layak.revenueHandle(ctx.borrower.address),
        contractAddress: ctx.layakAddress,
        userAddress: ctx.auditor.address,
      }),
    );

    // Selective disclosure: borrower grants auditor.
    await (await ctx.layak.connect(ctx.borrower).grantAuditorAccess(ctx.auditor.address)).wait();
    expect(await ctx.layak.canDecryptRevenue(ctx.borrower.address, ctx.auditor.address)).to.eq(true);
    const revenue = await fhevm.helpers.decryptUint64({
      euint64: await ctx.layak.revenueHandle(ctx.borrower.address),
      contractAddress: ctx.layakAddress,
      userAddress: ctx.auditor.address,
    });
    expect(revenue).to.eq(7_777n);
    const months = await fhevm.helpers.decryptUint64({
      euint64: await ctx.layak.businessMonthsHandle(ctx.borrower.address),
      contractAddress: ctx.layakAddress,
      userAddress: ctx.auditor.address,
    });
    expect(months).to.eq(30n);
    // Granting the auditor does not open access to anyone else.
    await expectDecryptFails(tierAs(ctx, ctx.borrower.address, ctx.stranger));
  });

  it("never emits revenue in plaintext in the ProfileSubmitted event", async function () {
    const ctx = await deploy();
    const receipt = await submitProfile(ctx, ctx.borrower, 7_777, 30);
    const revenueWord = (7_777n).toString(16).padStart(64, "0");
    // Scope: LayakSeal's own events. The local cleartext mock coprocessor
    // logs cleartexts in its own events by design (it is a test double,
    // never for real data); on BSC testnet the real coprocessor emits
    // handle-only symbolic events. What LayakSeal itself emits must be clean.
    const ownLogs = receipt.logs.filter(
      (l: any) => l.address.toLowerCase() === ctx.layakAddress.toLowerCase(),
    );
    expect(ownLogs.length).to.be.greaterThan(0);
    for (const log of ownLogs) {
      expect(log.data.toLowerCase()).to.not.include(revenueWord);
      for (const topic of log.topics) {
        expect(topic.toLowerCase()).to.not.include(revenueWord);
      }
    }
    const parsed = receipt.logs
      .map((l: any) => {
        try {
          return ctx.layak.interface.parseLog(l);
        } catch {
          return null;
        }
      })
      .filter((p: any) => p?.name === "ProfileSubmitted");
    expect(parsed.length).to.eq(1);
    expect(parsed[0].args.length).to.eq(2); // borrower + timestamp only
  });

  it("disburses at the ceiling after KMS-proof verification, then repays in full", async function () {
    const ctx = await deploy();
    await submitProfile(ctx, ctx.borrower, 2_500, 18); // tier B, ceiling 5,000 mUSD
    expect(await tierAs(ctx, ctx.borrower.address, ctx.lender)).to.eq(2);

    const amount = 5_000n * MUSD;
    await (await ctx.layak.connect(ctx.lender).proposeLoan(ctx.borrower.address, amount)).wait();

    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint64WithSignatures({
      euint64: await ctx.layak.approvedHandle(ctx.borrower.address),
    });
    expect(clearValue).to.eq(amount);

    await (
      await ctx.layak.finalizeDisburse(
        ctx.borrower.address,
        checkSignaturesArgs.handlesList,
        checkSignaturesArgs.abiEncodedCleartexts,
        checkSignaturesArgs.decryptionProof,
      )
    ).wait();

    expect(await ctx.token.balanceOf(ctx.borrower.address)).to.eq(amount);
    let loan = await ctx.layak.loanOf(ctx.borrower.address);
    expect(loan.principal).to.eq(amount);
    expect(loan.state).to.eq(2n); // Active

    // Partial then full repayment returns funds to the pool.
    await (await ctx.token.connect(ctx.borrower).approve(ctx.layakAddress, amount)).wait();
    await (await ctx.layak.connect(ctx.borrower).repay(2_000n * MUSD)).wait();
    loan = await ctx.layak.loanOf(ctx.borrower.address);
    expect(loan.repaid).to.eq(2_000n * MUSD);
    expect(loan.state).to.eq(2n);
    await (await ctx.layak.connect(ctx.borrower).repay(3_000n * MUSD)).wait();
    loan = await ctx.layak.loanOf(ctx.borrower.address);
    expect(loan.state).to.eq(3n); // Repaid
    expect(await ctx.token.balanceOf(ctx.borrower.address)).to.eq(0n);
    expect(await ctx.layak.poolBalance()).to.eq(50_000n * MUSD);
  });

  it("rejects proposals above the encrypted ceiling and for ineligible borrowers", async function () {
    const ctx = await deploy();
    // Tier C borrower (ceiling 1,000), lender proposes 1,001.
    await submitProfile(ctx, ctx.borrower, 600, 8);
    await (await ctx.layak.connect(ctx.lender).proposeLoan(ctx.borrower.address, 1_001n * MUSD)).wait();
    let res = await fhevm.helpers.decryptPublicUint64WithSignatures({
      euint64: await ctx.layak.approvedHandle(ctx.borrower.address),
    });
    expect(res.clearValue).to.eq(0n); // homomorphic clamp: over ceiling -> 0
    await (
      await ctx.layak.finalizeDisburse(
        ctx.borrower.address,
        res.checkSignaturesArgs.handlesList,
        res.checkSignaturesArgs.abiEncodedCleartexts,
        res.checkSignaturesArgs.decryptionProof,
      )
    ).wait();
    let loan = await ctx.layak.loanOf(ctx.borrower.address);
    expect(loan.state).to.eq(4n); // Rejected
    expect(await ctx.token.balanceOf(ctx.borrower.address)).to.eq(0n);

    // Not-eligible borrower, even a 1 mUSD proposal is clamped to 0.
    const ineligible = ctx.rest[0];
    await submitProfile(ctx, ineligible, 100, 2);
    await (await ctx.layak.connect(ctx.lender).proposeLoan(ineligible.address, 1n * MUSD)).wait();
    res = await fhevm.helpers.decryptPublicUint64WithSignatures({
      euint64: await ctx.layak.approvedHandle(ineligible.address),
    });
    expect(res.clearValue).to.eq(0n);
    await (
      await ctx.layak.finalizeDisburse(
        ineligible.address,
        res.checkSignaturesArgs.handlesList,
        res.checkSignaturesArgs.abiEncodedCleartexts,
        res.checkSignaturesArgs.decryptionProof,
      )
    ).wait();
    loan = await ctx.layak.loanOf(ineligible.address);
    expect(loan.state).to.eq(4n);
    expect(await ctx.token.balanceOf(ineligible.address)).to.eq(0n);
  });

  it("enforces roles and state machine", async function () {
    const ctx = await deploy();
    await submitProfile(ctx, ctx.borrower, 3_000, 20);
    await expect(
      ctx.layak.connect(ctx.stranger).proposeLoan(ctx.borrower.address, 100n * MUSD),
    ).to.be.revertedWith("not lender");
    await expect(ctx.layak.connect(ctx.borrower).repay(1n)).to.be.revertedWith("no active loan");
    await expect(
      ctx.layak.connect(ctx.lender).proposeLoan(ctx.stranger.address, 100n * MUSD),
    ).to.be.revertedWith("no profile");
  });
});
