# LayakSeal — MSME Credit Eligibility Without Revealing Revenue

**BNB Chain Privacy Hackathon · Zama Track (Confidential Onchain Finance) · BSC Testnet (chain 97)**

Small businesses and freelancers need onchain credit, but proving eligibility today means
publishing their revenue to the whole world. LayakSeal flips that: the borrower submits
monthly revenue + business age **FHE-encrypted**, the contract computes an eligibility tier
(A/B/C/ineligible) homomorphically, and the lender only ever sees the **tier + ceiling** —
the revenue is never decrypted anywhere.

> **Live on BSC testnet and end-to-end verified** (20 Dec 2026): encrypted profile → lender
> decrypts tier A + 10,000 mUSD ceiling only → revenue decryption denied for lender and
> un-granted auditor → auditor selective disclosure after borrower grant → 4,000 mUSD loan
> disbursed after onchain KMS-proof verification → repaid in full. Testnet only; no mainnet
> funds, no paid API keys.

## Deployed contracts (BSC testnet, chain 97)

| Contract | Address |
|---|---|
| `LayakSeal` | [`0x81FAd564EBD7e6500587805FAB74b85DA824276A`](https://testnet.bscscan.com/address/0x81FAd564EBD7e6500587805FAB74b85DA824276A) |
| `MockStablecoin` (mUSD, 6 decimals, worthless mock) | [`0xcc1a173cF37a433a20f97DD79ca4d8FaEd06AC41`](https://testnet.bscscan.com/address/0xcc1a173cF37a433a20f97DD79ca4d8FaEd06AC41) |

Deploy tx: `0x6763bd4a6b7aa8bd3ed96af6a3243616fce22de613808eedacba5f458ded7e39`.
Full E2E transcript with tx hashes: [`e2e-report.json`](e2e-report.json) ·
re-runnable script: [`scripts/e2e.mjs`](scripts/e2e.mjs).

## The problem

Indonesia has ~64 million MSMEs, most without formal credit history. Onchain lending could
serve them — but a public chain forces a cruel choice: publish your revenue (competitors,
tax exposure, extortion risk) or stay unbanked. Confidentiality here is not a nice-to-have;
it is the difference between participating and not.

## The solution

1. **Borrower** encrypts `monthlyRevenue` (whole mUSD) + `businessAgeMonths` client-side
   (`@fhevm/sdk`, `bscTestnet` preset, testnet relayer — no API key), then calls
   `submitProfile(encRevenue, encMonths, inputProof)`.
2. **Contract** (`ZamaBscConfig`) computes the tier with `FHE.ge` + `FHE.and` + nested
   `FHE.select`. Revenue never becomes plaintext in storage or events.
3. **Lender** decrypts only tier + ceiling (ACL permission), then calls `proposeLoan`.
   The contract homomorphically computes `encApproved = select(amount <= ceiling, amount, 0)`
   and marks only that value publicly decryptable.
4. **Disbursement** (`finalizeDisburse`) happens only after the KMS decryption proof is
   verified onchain (`FHE.checkSignatures`) and equals the proposed amount. Over-ceiling
   proposals and ineligible borrowers are auto-rejected (approved = 0) without revealing revenue.
5. **Auditor** (optional): the borrower selectively grants revenue decryption via
   `grantAuditorAccess` — selective disclosure under borrower control.
6. **Repay**: partial repayments allowed; funds return to the pool.

### Tier policy (public) — inputs (private)

| Tier | Monthly revenue ≥ | Business age ≥ | Ceiling |
|---|---|---|---|
| A (3) | 5,000 mUSD | 24 months | 10,000 mUSD |
| B (2) | 2,000 mUSD | 12 months | 5,000 mUSD |
| C (1) | 500 mUSD | 6 months | 1,000 mUSD |
| Ineligible (0) | — | — | 0 |

## Confidentiality design

### What is encrypted, who can decrypt

| Data | Onchain form | Borrower | Lender | Auditor | Public |
|---|---|---|---|---|---|
| Monthly revenue | `euint64` handle | ✅ | ❌ | only if borrower grants | ❌ |
| Business age | `euint64` handle | ✅ | ❌ | only if borrower grants | ❌ |
| Tier (A/B/C/–) | `euint8` handle | ✅ | ✅ | ❌ | ❌ |
| Max ceiling | `euint64` handle | ✅ | ✅ | ❌ | ❌ |
| `encApproved` | `euint64`, publicly decryptable | ✅ | ✅ | ✅ | ✅ (only the lender's own proposed amount, or 0) |
| Loan amount, state, addresses | plaintext | ✅ | ✅ | ✅ | ✅ |

Mechanism: FHEVM ACL (`FHE.allowThis` / `FHE.allow`). User decryption via relayer + KMS with
EIP-712 permits; `canDecryptRevenue/canDecryptTier` expose ACL introspection without
decrypting anything. Contract events never contain revenue, tier, or ceiling.

### Honest limitations (MVP)

- **Revenue is self-reported.** No oracle/payment-gateway attestation yet — a borrower can
  overstate. Mainnet roadmap: encrypted attestation from a payment gateway.
- **Pass/fail per proposal** is public, and loan amounts are plaintext (mock token is not
  confidential). Roadmap: Zama's official cUSDCMock ERC-7984
  (`0xbD875FBC6048461f703691793049Da082CeF9e78` on BSC testnet) so amounts are encrypted too.
- **ACL grants cannot be revoked** for the same handle. Mitigation: submitting a new profile
  creates fresh handles the old auditor cannot decrypt without a new grant.
- **Metadata**: borrower address, submission time, and loan linkage remain public.
- **Local mock is not real FHE**: the Hardhat plugin uses a cleartext coprocessor for tests.
  Never use the mock with real data; on BSC testnet the real Zama coprocessor only emits
  handle-based symbolic events.

## Stack

Solidity 0.8.27 (cancun) · `@fhevm/solidity` 0.14.9 (`ZamaBscConfig`, chains 97 + local 31337) ·
Hardhat 3.25 · `@fhevm/hardhat-plugin-v3` 0.14.2 (mock FHE) · `@fhevm/sdk` 0.14.10 ·
ethers 6 · viem 2 · Vite frontend (3 roles: borrower / lender / auditor).

```
contracts/LayakSeal.sol       core contract (homomorphic tier, ACL, disburse + repay)
contracts/MockStablecoin.sol  mUSD mock, 6 decimals, faucet mint, no value
frontend/                     3-role web UI (encrypt + submit, tier review, auditor)
test/LayakSeal.ts             6 mock-FHE tests
scripts/deploy.ts             BSC testnet deploy (refuses any chain but 97)
scripts/e2e.mjs               3-wallet end-to-end run against the live testnet contract
deployments.json              deployed addresses
e2e-report.json               verified E2E transcript (tx hashes, ACL denials)
docs/                         video pitch script, X post draft, submission checklist
```

## Run it

```sh
npm install
npm test                    # 6 mock-FHE tests
npm run dev:frontend        # 3-role demo UI (needs a wallet on BSC testnet + tBNB)
npm run build:frontend      # static build -> dist-frontend/ (host anywhere, e.g. GitHub Pages)
```

Test results (20 Dec 2026):

```
  LayakSeal (mock FHE)
    ✔ computes the correct tier + ceiling at every threshold boundary
    ✔ ACL: lender sees tier only, stranger sees nothing, auditor only after borrower grant
    ✔ never emits revenue in plaintext in the ProfileSubmitted event
    ✔ disburses at the ceiling after KMS-proof verification, then repays in full
    ✔ rejects proposals above the encrypted ceiling and for ineligible borrowers
    ✔ enforces roles and state machine
  6 passing
```

Coverage: 10 exact threshold-boundary cases, third-party decryption actually rejected (not
just a view check), auditor grant, event free of plaintext, disburse exactly at ceiling +
partial/full repay, over-ceiling and ineligible rejection, roles/state machine.

### Deploy your own (BSC testnet)

Needs tBNB from the official BNB Chain testnet faucet. Zama testnet relayer needs no API key.

```sh
cp .env.example .env   # set BSC_TESTNET_PRIVATE_KEY (testnet only!) + LENDER_ADDRESS
npm run deploy:bscTestnet
```

The script refuses any chain other than 97. There is deliberately no mainnet network in config.

## Roadmap

- **Submission**: permanent demo hosting, 3-minute video pitch, HackQuest submission
  before 15 Jan 2027 23:59 UTC.
- **Mainnet readiness**: cUSDCMock ERC-7984 (encrypted amounts), payment-gateway revenue
  attestation, encrypted repayment-history score, multi-lender pool, security audit.

## License

BSD-3-Clause-Clear (following `@fhevm/solidity`).
