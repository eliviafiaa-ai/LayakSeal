import { writeFileSync } from "node:fs";
import { network } from "hardhat";

// Deploy LayakSeal + MockStablecoin to BSC testnet (chain 97) ONLY.
// Usage:
//   BSC_TESTNET_PRIVATE_KEY=0x... LENDER_ADDRESS=0x... npm run deploy:bscTestnet
// The deployer needs testnet tBNB from the official faucet. Never use a
// mainnet key: the script refuses any chain other than 97.
const { ethers } = await network.getOrCreate();

const [deployer] = await ethers.getSigners();
const chainId = (await ethers.provider.getNetwork()).chainId;
if (chainId !== 97n) {
  throw new Error(`Refusing to deploy: expected BSC testnet chain 97, got ${chainId}`);
}

const lender = process.env.LENDER_ADDRESS ?? deployer.address;
console.log(`Deployer: ${deployer.address}`);
console.log(`Lender:   ${lender}`);

const token: any = await ethers.deployContract("MockStablecoin");
await token.waitForDeployment();
console.log(`MockStablecoin: ${await token.getAddress()}`);

const layak: any = await ethers.deployContract("LayakSeal", [await token.getAddress(), lender]);
await layak.waitForDeployment();
const layakAddress = await layak.getAddress();
console.log(`LayakSeal:      ${layakAddress}`);

const tokenAddress = await token.getAddress();
writeFileSync(
  "deployments.json",
  JSON.stringify(
    { chainId: 97, deployer: deployer.address, lender, mockStablecoin: tokenAddress, layakSeal: layakAddress, deployedAt: new Date().toISOString() },
    null,
    2,
  ) + "\n",
);
writeFileSync("frontend/.env", `VITE_LAYAKSEAL_ADDRESS=${layakAddress}\nVITE_TOKEN_ADDRESS=${tokenAddress}\n`);
console.log("Wrote deployments.json + frontend/.env");

// Optionally seed the pool with mock stablecoin (faucet mint, no value).
const fundWhole = BigInt(process.env.FUND_POOL_WHOLE_MUSD ?? "0");
if (fundWhole > 0n) {
  const amount = fundWhole * 1_000_000n;
  await (await token.mint(deployer.address, amount)).wait();
  await (await token.approve(layakAddress, amount)).wait();
  await (await layak.fundPool(amount)).wait();
  console.log(`Pool funded with ${fundWhole} mUSD (mock)`);
}
