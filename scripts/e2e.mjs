// LayakSeal E2E on BSC testnet (chain 97): borrower / lender / auditor.
// Run: node --env-file=.env scripts/e2e.mjs
// Creates fresh test wallets, funds them with tBNB from the deployer,
// runs the full flow, writes e2e-report.json. Testnet only, mock token.
import { writeFileSync, existsSync, readFileSync, chmodSync } from "node:fs";
import { JsonRpcProvider, Wallet, Contract, parseEther, formatEther, formatUnits, parseUnits } from "ethers";
import { createFhevmClient, initFhevmRuntime, setFhevmRuntimeConfig } from "@fhevm/sdk/ethers";
import { bscTestnet, sepolia } from "@fhevm/sdk/chains";

const RPC = process.env.BSC_TESTNET_RPC_URL ?? "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const dep = JSON.parse(readFileSync("deployments.json", "utf8"));
const LAYAK = dep.layakSeal, TOKEN = dep.mockStablecoin;
const ABI = [
  "function submitProfile(bytes32,bytes32,bytes)",
  "function grantAuditorAccess(address)",
  "function proposeLoan(address,uint256)",
  "function finalizeDisburse(address,bytes32[],bytes,bytes)",
  "function repay(uint256)",
  "function setLender(address)",
  "function profileExists(address) view returns (bool)",
  "function revenueHandle(address) view returns (bytes32)",
  "function businessMonthsHandle(address) view returns (bytes32)",
  "function tierHandle(address) view returns (bytes32)",
  "function maxLoanHandle(address) view returns (bytes32)",
  "function approvedHandle(address) view returns (bytes32)",
  "function loanOf(address) view returns (uint256,uint256,uint256,uint8)",
  "function poolBalance() view returns (uint256)",
  "function lender() view returns (address)",
  "function canDecryptRevenue(address,address) view returns (bool)",
  "function canDecryptTier(address,address) view returns (bool)",
];
const ERC20 = ["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"];

const provider = new JsonRpcProvider(RPC, 97);
const deployer = new Wallet(process.env.BSC_TESTNET_PRIVATE_KEY, provider);
const steps = [];
const log = (name, detail) => { steps.push({ name, detail, at: new Date().toISOString() }); console.log(`✔ ${name}: ${detail}`); };

// Reuse wallets across reruns so a partial run can resume.
let keys;
if (existsSync(".e2e-wallets.json")) keys = JSON.parse(readFileSync(".e2e-wallets.json", "utf8"));
else {
  keys = { borrower: Wallet.createRandom().privateKey, lender: Wallet.createRandom().privateKey, auditor: Wallet.createRandom().privateKey };
  writeFileSync(".e2e-wallets.json", JSON.stringify(keys), { mode: 0o600 }); chmodSync(".e2e-wallets.json", 0o600);
}
const borrower = new Wallet(keys.borrower, provider);
const lender = new Wallet(keys.lender, provider);
const auditor = new Wallet(keys.auditor, provider);
console.log(`borrower ${borrower.address}\nlender   ${lender.address}\nauditor  ${auditor.address}`);

for (const w of [borrower, lender, auditor]) {
  const bal = await provider.getBalance(w.address);
  if (bal < parseEther("0.008")) {
    const tx = await deployer.sendTransaction({ to: w.address, value: parseEther("0.015") });
    await tx.wait();
    log("fund", `${w.address} +0.015 tBNB tx ${tx.hash}`);
  }
}

const layakD = new Contract(LAYAK, ABI, deployer);
if ((await layakD.lender()) !== lender.address) {
  const tx = await layakD.setLender(lender.address); await tx.wait();
  log("setLender", `${lender.address} tx ${tx.hash}`);
}
log("pool", `${formatUnits(await layakD.poolBalance(), 6)} mUSD`);

setFhevmRuntimeConfig({ singleThread: true });
await initFhevmRuntime();
const sepoliaProvider = new JsonRpcProvider("https://ethereum-sepolia-rpc.publicnode.com", 11155111);
const fhevmFor = (signer) => createFhevmClient({
  provider, chain: bscTestnet,
  options: { keyVerification: { chain: sepolia, client: sepoliaProvider } },
});
async function decryptAs(signer, handle) {
  const fhevm = fhevmFor(signer);
  const transportKeyPair = await fhevm.generateTransportKeyPair();
  const signedPermit = await fhevm.signDecryptionPermit({
    contractAddresses: [LAYAK], startTimestamp: Math.floor(Date.now() / 1000),
    durationSeconds: 86400, signerAddress: signer.address, signer, transportKeyPair,
  });
  const r = await fhevm.decryptValue({ encryptedValue: handle, contractAddress: LAYAK, transportKeyPair, signedPermit });
  return BigInt(r.value);
}
async function expectFail(name, fn) {
  try { const v = await fn(); log(name, `UNEXPECTED SUCCESS value=${v}`); }
  catch (e) { log(name, `correctly rejected (${(e.shortMessage || e.message || "").slice(0, 120)})`); }
}

const layakB = new Contract(LAYAK, ABI, borrower);
const layakL = new Contract(LAYAK, ABI, lender);
const tokenB = new Contract(TOKEN, ERC20, borrower);

// 1. Borrower submits encrypted profile: revenue 6000 mUSD/mo, 30 months -> tier A.
const REVENUE = 6000n, MONTHS = 30n;
const fhevmB = fhevmFor(borrower);
const enc = await fhevmB.encryptValues({
  values: [{ type: "euint64", value: REVENUE }, { type: "euint64", value: MONTHS }],
  contractAddress: LAYAK, userAddress: borrower.address,
});
let tx = await layakB.submitProfile(enc.encryptedValues[0], enc.encryptedValues[1], enc.inputProof);
await tx.wait();
log("submitProfile", `encrypted revenue=${REVENUE} months=${MONTHS} tx ${tx.hash}`);

// 2. Lender decrypts tier + ceiling only.
const tier = await decryptAs(lender, await layakL.tierHandle(borrower.address));
const ceiling = await decryptAs(lender, await layakL.maxLoanHandle(borrower.address));
log("lenderDecryptTier", `tier=${tier} (3=A) ceiling=${formatUnits(ceiling, 6)} mUSD`);
if (tier !== 3n || ceiling !== parseUnits("10000", 6)) throw new Error("tier/ceiling mismatch");

// 3. ACL negatives: lender + auditor cannot decrypt revenue before grant.
log("aclCheck", `canDecryptRevenue(lender)=${await layakD.canDecryptRevenue(borrower.address, lender.address)} canDecryptTier(lender)=${await layakD.canDecryptTier(borrower.address, lender.address)} canDecryptRevenue(auditor)=${await layakD.canDecryptRevenue(borrower.address, auditor.address)}`);
const revHandle = await layakD.revenueHandle(borrower.address);
await expectFail("lenderDecryptRevenueDenied", () => decryptAs(lender, revHandle));
await expectFail("auditorDecryptRevenueBeforeGrantDenied", () => decryptAs(auditor, revHandle));

// 4. Auditor grant -> auditor decrypts revenue + months.
tx = await layakB.grantAuditorAccess(auditor.address); await tx.wait();
log("grantAuditor", `tx ${tx.hash}`);
const audRev = await decryptAs(auditor, await layakD.revenueHandle(borrower.address));
const audMonths = await decryptAs(auditor, await layakD.businessMonthsHandle(borrower.address));
log("auditorDecrypt", `revenue=${audRev} months=${audMonths}`);
if (audRev !== REVENUE || audMonths !== MONTHS) throw new Error("auditor decrypt mismatch");

// 5. Lender proposes 4,000 mUSD, finalize with KMS public-decryption proof.
const AMOUNT = parseUnits("4000", 6);
const balBefore = await tokenB.balanceOf(borrower.address);
tx = await layakL.proposeLoan(borrower.address, AMOUNT); await tx.wait();
log("proposeLoan", `4000 mUSD tx ${tx.hash}`);
const handle = await layakL.approvedHandle(borrower.address);
const res = await fhevmFor(lender).decryptPublicValuesWithSignatures({ encryptedValues: [handle] });
const { handlesList, abiEncodedCleartexts, decryptionProof } = res.checkSignaturesArgs;
tx = await layakL.finalizeDisburse(borrower.address, handlesList, abiEncodedCleartexts, decryptionProof);
await tx.wait();
let loan = await layakD.loanOf(borrower.address);
const balAfter = await tokenB.balanceOf(borrower.address);
log("finalizeDisburse", `state=${loan[3]} (2=Active) principal=${formatUnits(loan[1], 6)} borrower mUSD ${formatUnits(balBefore, 6)} -> ${formatUnits(balAfter, 6)} tx ${tx.hash}`);
if (Number(loan[3]) !== 2 || balAfter - balBefore !== AMOUNT) throw new Error("disburse mismatch");

// 6. Borrower repays in full.
tx = await tokenB.approve(LAYAK, AMOUNT); await tx.wait();
tx = await layakB.repay(AMOUNT); await tx.wait();
loan = await layakD.loanOf(borrower.address);
log("repay", `state=${loan[3]} (3=Repaid) repaid=${formatUnits(loan[2], 6)} pool=${formatUnits(await layakD.poolBalance(), 6)} mUSD tx ${tx.hash}`);
if (Number(loan[3]) !== 3) throw new Error("repay mismatch");

const report = {
  chainId: 97, contract: LAYAK, token: TOKEN,
  borrower: borrower.address, lender: lender.address, auditor: auditor.address,
  revenue: REVENUE.toString(), months: MONTHS.toString(), tier: tier.toString(),
  ceilingMUSD: formatUnits(ceiling, 6), loanMUSD: "4000",
  deployerBalanceAfter: formatEther(await provider.getBalance(deployer.address)),
  steps, finishedAt: new Date().toISOString(),
};
writeFileSync("e2e-report.json", JSON.stringify(report, null, 2) + "\n");
console.log("E2E OK — wrote e2e-report.json");
