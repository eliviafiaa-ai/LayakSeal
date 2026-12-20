import { BrowserProvider, Contract, JsonRpcProvider, formatUnits, parseUnits } from "ethers";
import { createFhevmClient, initFhevmRuntime, setFhevmRuntimeConfig } from "@fhevm/sdk/ethers";
import { bscTestnet, sepolia } from "@fhevm/sdk/chains";

// Addresses are injected at build time after testnet deployment:
//   VITE_LAYAKSEAL_ADDRESS=0x... VITE_TOKEN_ADDRESS=0x... npm run build:frontend
const LAYAK = (import.meta as any).env?.VITE_LAYAKSEAL_ADDRESS ?? "";
const TOKEN = (import.meta as any).env?.VITE_TOKEN_ADDRESS ?? "";
const CHAIN_ID = 97;

const ABI = [
  "function submitProfile(bytes32 encRevenue, bytes32 encBusinessMonths, bytes inputProof)",
  "function grantAuditorAccess(address auditor)",
  "function proposeLoan(address borrower, uint256 amount)",
  "function finalizeDisburse(address borrower, bytes32[] handlesList, bytes abiEncodedCleartexts, bytes decryptionProof)",
  "function repay(uint256 amount)",
  "function profileExists(address borrower) view returns (bool)",
  "function revenueHandle(address borrower) view returns (bytes32)",
  "function businessMonthsHandle(address borrower) view returns (bytes32)",
  "function tierHandle(address borrower) view returns (bytes32)",
  "function maxLoanHandle(address borrower) view returns (bytes32)",
  "function approvedHandle(address borrower) view returns (bytes32)",
  "function loanOf(address borrower) view returns (uint256, uint256, uint256, uint8)",
  "function poolBalance() view returns (uint256)",
  "function lender() view returns (address)",
];
const ERC20 = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
];

const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
const logBox = document.getElementById("logBox")!;
const status = document.getElementById("status")!;
function log(msg: string) {
  logBox.textContent = `${new Date().toLocaleTimeString()}  ${msg}\n` + logBox.textContent;
}
const TIER = ["Tidak layak", "C", "B", "A"];

let provider: BrowserProvider, signer: any, account = "", layak: Contract, token: Contract, fhevm: any;

document.getElementById("deployInfo")!.innerHTML = LAYAK
  ? `Kontrak: <a style="color:#f0b90b" href="https://testnet.bscscan.com/address/${LAYAK}" target="_blank">${LAYAK}</a>`
  : `<span class="warn">Kontrak belum ter-deploy ke BSC testnet (menunggu tBNB faucet).</span>`;

async function connect() {
  const eth = (window as any).ethereum;
  if (!eth) throw new Error("Wallet tidak ditemukan — pasang MetaMask / wallet EVM.");
  provider = new BrowserProvider(eth);
  await provider.send("eth_requestAccounts", []);
  const net = await provider.getNetwork();
  if (Number(net.chainId) !== CHAIN_ID) {
    await provider.send("wallet_switchEthereumChain", [{ chainId: "0x61" }]).catch(async () => {
      await provider.send("wallet_addEthereumChain", [{
        chainId: "0x61", chainName: "BNB Smart Chain Testnet",
        nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
        rpcUrls: ["https://bsc-testnet-dataseed.bnbchain.org"],
        blockExplorerUrls: ["https://testnet.bscscan.com"],
      }]);
    });
  }
  signer = await provider.getSigner();
  account = await signer.getAddress();
  if (!LAYAK) throw new Error("Alamat kontrak belum di-set (VITE_LAYAKSEAL_ADDRESS). Deploy dulu.");
  layak = new Contract(LAYAK, ABI, signer);
  token = new Contract(TOKEN, ERC20, signer);
  setFhevmRuntimeConfig({ singleThread: true });
  await initFhevmRuntime();
  fhevm = createFhevmClient({
    provider, chain: bscTestnet,
    options: { keyVerification: { chain: sepolia, client: new JsonRpcProvider("https://ethereum-sepolia-rpc.publicnode.com", 11155111) } },
  });
  status.textContent = `Terhubung: ${account} · BSC testnet (97) · pool ${formatUnits(await layak.poolBalance(), 6)} mUSD`;
  document.querySelectorAll("button").forEach((b) => ((b as HTMLButtonElement).disabled = false));
  log("Wallet terhubung + FHE client siap (relayer testnet Zama).");
}

async function decryptHandle(handle: string): Promise<bigint> {
  const transportKeyPair = await fhevm.generateTransportKeyPair();
  const signedPermit = await fhevm.signDecryptionPermit({
    contractAddresses: [LAYAK],
    startTimestamp: Math.floor(Date.now() / 1000),
    durationSeconds: 86400,
    signerAddress: account,
    signer,
    transportKeyPair,
  });
  const result = await fhevm.decryptValue({
    encryptedValue: handle,
    contractAddress: LAYAK,
    transportKeyPair,
    signedPermit,
  });
  return BigInt(result.value);
}

async function tierOf(borrower: string) {
  if (!(await layak.profileExists(borrower))) throw new Error("Profil peminjam belum ada.");
  const tier = Number(await decryptHandle(await layak.tierHandle(borrower)));
  const ceiling = await decryptHandle(await layak.maxLoanHandle(borrower));
  return { tier, ceiling };
}

const wrap = (id: string, fn: () => Promise<void>) =>
  document.getElementById(id)!.addEventListener("click", () =>
    fn().catch((e) => log(`❌ ${e?.shortMessage ?? e?.message ?? e}`)));

wrap("connect", connect);

wrap("submitProfile", async () => {
  const revenue = BigInt($("revenue").value || "0");
  const months = BigInt($("months").value || "0");
  log("Mengenkripsi omzet + lama usaha di browser…");
  const enc = await fhevm.encryptValues({
    values: [
      { type: "euint64", value: revenue },
      { type: "euint64", value: months },
    ],
    contractAddress: LAYAK,
    userAddress: account,
  });
  const tx = await layak.submitProfile(enc.encryptedValues[0], enc.encryptedValues[1], enc.inputProof);
  log(`Tx terkirim ${tx.hash} — menunggu konfirmasi…`);
  await tx.wait();
  log("✅ Profil terenkripsi tersimpan. Tier dihitung homomorfik on-chain.");
});

wrap("myTier", async () => {
  const { tier, ceiling } = await tierOf(account);
  $("myTierOut").textContent = `Tier kamu: ${TIER[tier]} · plafon ${formatUnits(ceiling, 6)} mUSD`;
});

wrap("grantAuditor", async () => {
  const tx = await layak.grantAuditorAccess($("auditorAddr").value.trim());
  await tx.wait();
  log("✅ Akses auditor diberikan (hanya untuk profil saat ini).");
});

wrap("repay", async () => {
  const amount = parseUnits($("repayAmt").value || "0", 6);
  await (await token.approve(LAYAK, amount)).wait();
  const tx = await layak.repay(amount);
  await tx.wait();
  log("✅ Repayment tercatat.");
});

wrap("viewTier", async () => {
  const borrower = $("borrowerAddr").value.trim();
  const { tier, ceiling } = await tierOf(borrower);
  $("tierOut").textContent = `Tier: ${TIER[tier]} · plafon ${formatUnits(ceiling, 6)} mUSD (omzet tidak terlihat)`;
});

wrap("propose", async () => {
  const borrower = $("borrowerAddr").value.trim();
  const amount = parseUnits($("loanAmt").value || "0", 6);
  const tx = await layak.proposeLoan(borrower, amount);
  await tx.wait();
  log("✅ Pinjaman diajukan. Kontrak menghitung persetujuan terenkripsi terhadap plafon.");
});

wrap("finalize", async () => {
  const borrower = $("borrowerAddr").value.trim();
  const handle = await layak.approvedHandle(borrower);
  log("Meminta dekripsi publik + bukti KMS dari relayer…");
  const res = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [handle] });
  const { handlesList, abiEncodedCleartexts, decryptionProof } = res.checkSignaturesArgs;
  const tx = await layak.finalizeDisburse(borrower, handlesList, abiEncodedCleartexts, decryptionProof);
  await tx.wait();
  const loan = await layak.loanOf(borrower);
  log(`✅ Finalisasi selesai. Status pinjaman: ${["-", "Diajukan", "Aktif (cair)", "Lunas", "Ditolak"][Number(loan[3])]}`);
});

wrap("auditDecrypt", async () => {
  const borrower = $("auditBorrower").value.trim();
  const revenue = await decryptHandle(await layak.revenueHandle(borrower));
  const months = await decryptHandle(await layak.businessMonthsHandle(borrower));
  $("auditOut").textContent = `Omzet: ${revenue} mUSD/bln · lama usaha: ${months} bulan`;
});
