import fhevmPlugin from "@fhevm/hardhat-plugin-v3";
import hardhatToolboxMochaEthers from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import { defineConfig } from "hardhat/config";

// LayakSeal — BSC testnet (chain 97) only. No mainnet network is configured
// on purpose: this MVP must never be deployed with real funds.
const bscTestnetPrivateKey = process.env.BSC_TESTNET_PRIVATE_KEY;

export default defineConfig({
  plugins: [hardhatToolboxMochaEthers, fhevmPlugin],
  solidity: {
    version: "0.8.27",
    settings: {
      // FHEVM requires at least the cancun EVM version.
      evmVersion: "cancun",
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    hardhat: {
      type: "edr-simulated",
      chainId: 31337,
    },
    bscTestnet: {
      type: "http",
      chainId: 97,
      url: process.env.BSC_TESTNET_RPC_URL ?? "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
      accounts: bscTestnetPrivateKey ? [bscTestnetPrivateKey] : [],
    },
  },
  test: {
    mocha: {
      timeout: 120_000,
    },
  },
});
