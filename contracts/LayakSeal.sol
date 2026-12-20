// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {MockStablecoin} from "./MockStablecoin.sol";

/// @title LayakSeal — confidential MSME credit eligibility (BSC testnet, chain 97)
/// @notice A borrower submits FHE-encrypted monthly revenue + business age.
///         The contract computes an eligibility tier (A/B/C/none) and a maximum
///         loan ceiling homomorphically. Revenue is never decrypted on-chain,
///         never stored in plaintext, and never emitted in an event.
///         The lender can decrypt only the tier + ceiling (ACL grant), never
///         the revenue. The borrower may selectively grant revenue decryption
///         to an auditor. Disbursement is enforced homomorphically: the
///         contract computes encApproved = select(amount <= ceiling, amount, 0),
///         marks only that value publicly decryptable, and releases mock
///         stablecoin only after verifying the KMS decryption proof
///         (FHE.checkSignatures) shows approved == proposed amount.
/// @dev    Testnet MVP. Revenue is self-reported (no oracle attestation yet).
///         Loan token is a plaintext mock; see MockStablecoin.
contract LayakSeal is ZamaBscConfig {
    // ---- Tier thresholds (public policy, private inputs) ----
    // Revenue unit: whole mUSD per month. Business age unit: months.
    uint64 public constant REVENUE_A = 5_000;
    uint64 public constant MONTHS_A = 24;
    uint64 public constant REVENUE_B = 2_000;
    uint64 public constant MONTHS_B = 12;
    uint64 public constant REVENUE_C = 500;
    uint64 public constant MONTHS_C = 6;

    // Loan ceilings in mUSD base units (6 decimals).
    uint64 public constant MAX_LOAN_A = 10_000 * 1e6;
    uint64 public constant MAX_LOAN_B = 5_000 * 1e6;
    uint64 public constant MAX_LOAN_C = 1_000 * 1e6;

    // Tier encoding (encrypted euint8): 3 = A, 2 = B, 1 = C, 0 = not eligible.
    uint8 public constant TIER_A = 3;
    uint8 public constant TIER_B = 2;
    uint8 public constant TIER_C = 1;
    uint8 public constant TIER_NONE = 0;

    enum LoanState {
        None,
        Proposed,
        Active,
        Repaid,
        Rejected
    }

    struct Profile {
        euint64 revenue; // encrypted monthly revenue — borrower (+opt-in auditor) only
        euint64 businessMonths; // encrypted business age — borrower (+opt-in auditor) only
        euint8 tier; // encrypted tier — borrower + lender
        euint64 maxLoan; // encrypted ceiling, base units — borrower + lender
        bool exists;
        uint64 submittedAt;
    }

    struct Loan {
        uint256 proposedAmount; // plaintext, proposed by lender
        uint256 principal; // plaintext, disbursed
        uint256 repaid;
        euint64 encApproved; // select(proposed <= ceiling, proposed, 0)
        LoanState state;
    }

    MockStablecoin public immutable token;
    address public owner;
    address public lender;

    mapping(address => Profile) private _profiles;
    mapping(address => Loan) private _loans;

    // Events intentionally contain NO revenue, NO tier, NO ceiling.
    event ProfileSubmitted(address indexed borrower, uint64 submittedAt);
    event AuditorGranted(address indexed borrower, address indexed auditor);
    event TierShared(address indexed borrower, address indexed viewer);
    event PoolFunded(address indexed funder, uint256 amount);
    event LoanProposed(address indexed borrower, uint256 amount);
    event LoanDisbursed(address indexed borrower, uint256 amount);
    event LoanRejected(address indexed borrower, uint256 proposedAmount);
    event LoanRepaid(address indexed borrower, uint256 amount, uint256 totalRepaid, bool fullyRepaid);
    event LenderUpdated(address indexed lender);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    modifier onlyLender() {
        require(msg.sender == lender, "not lender");
        _;
    }

    constructor(MockStablecoin token_, address lender_) {
        require(address(token_) != address(0) && lender_ != address(0), "zero addr");
        token = token_;
        owner = msg.sender;
        lender = lender_;
    }

    function setLender(address lender_) external onlyOwner {
        require(lender_ != address(0), "zero addr");
        lender = lender_;
        emit LenderUpdated(lender_);
    }

    // ------------------------------------------------------------------
    // Borrower: submit encrypted profile, tier computed homomorphically
    // ------------------------------------------------------------------

    /// @notice Submit encrypted (monthlyRevenue, businessMonths) with one input proof.
    /// @dev Both values are encrypted client-side for (this contract, msg.sender).
    ///      Tier logic: A if rev>=5000 && months>=24; else B if rev>=2000 &&
    ///      months>=12; else C if rev>=500 && months>=6; else not eligible.
    function submitProfile(
        externalEuint64 encRevenue,
        externalEuint64 encBusinessMonths,
        bytes calldata inputProof
    ) external {
        LoanState s = _loans[msg.sender].state;
        require(s != LoanState.Proposed && s != LoanState.Active, "loan in flight");

        euint64 revenue = FHE.fromExternal(encRevenue, inputProof);
        euint64 months_ = FHE.fromExternal(encBusinessMonths, inputProof);

        ebool isA = FHE.and(
            FHE.ge(revenue, FHE.asEuint64(REVENUE_A)),
            FHE.ge(months_, FHE.asEuint64(MONTHS_A))
        );
        ebool isB = FHE.and(
            FHE.ge(revenue, FHE.asEuint64(REVENUE_B)),
            FHE.ge(months_, FHE.asEuint64(MONTHS_B))
        );
        ebool isC = FHE.and(
            FHE.ge(revenue, FHE.asEuint64(REVENUE_C)),
            FHE.ge(months_, FHE.asEuint64(MONTHS_C))
        );

        euint8 tier = FHE.select(
            isA,
            FHE.asEuint8(TIER_A),
            FHE.select(isB, FHE.asEuint8(TIER_B), FHE.select(isC, FHE.asEuint8(TIER_C), FHE.asEuint8(TIER_NONE)))
        );
        euint64 maxLoan = FHE.select(
            isA,
            FHE.asEuint64(MAX_LOAN_A),
            FHE.select(
                isB,
                FHE.asEuint64(MAX_LOAN_B),
                FHE.select(isC, FHE.asEuint64(MAX_LOAN_C), FHE.asEuint64(uint64(0)))
            )
        );

        Profile storage p = _profiles[msg.sender];
        p.revenue = revenue;
        p.businessMonths = months_;
        p.tier = tier;
        p.maxLoan = maxLoan;
        p.exists = true;
        p.submittedAt = uint64(block.timestamp);

        // ACL: contract keeps access for future computation.
        FHE.allowThis(revenue);
        FHE.allowThis(months_);
        FHE.allowThis(tier);
        FHE.allowThis(maxLoan);
        // Borrower can decrypt their own profile + result.
        FHE.allow(revenue, msg.sender);
        FHE.allow(months_, msg.sender);
        FHE.allow(tier, msg.sender);
        FHE.allow(maxLoan, msg.sender);
        // Lender can decrypt ONLY tier + ceiling — never revenue/months.
        FHE.allow(tier, lender);
        FHE.allow(maxLoan, lender);

        emit ProfileSubmitted(msg.sender, p.submittedAt);
    }

    /// @notice Selective disclosure: borrower grants an auditor decryption of
    ///         revenue + business age for the current profile handle.
    /// @dev FHE ACL grants cannot be revoked for a given handle. Submitting a
    ///      fresh profile creates new handles the auditor cannot decrypt
    ///      unless granted again.
    function grantAuditorAccess(address auditor) external {
        Profile storage p = _profiles[msg.sender];
        require(p.exists, "no profile");
        require(auditor != address(0), "zero addr");
        FHE.allow(p.revenue, auditor);
        FHE.allow(p.businessMonths, auditor);
        emit AuditorGranted(msg.sender, auditor);
    }

    /// @notice Borrower shares tier + ceiling (not revenue) with another viewer,
    ///         e.g. a second lender.
    function shareTierWith(address viewer) external {
        Profile storage p = _profiles[msg.sender];
        require(p.exists, "no profile");
        require(viewer != address(0), "zero addr");
        FHE.allow(p.tier, viewer);
        FHE.allow(p.maxLoan, viewer);
        emit TierShared(msg.sender, viewer);
    }

    // ------------------------------------------------------------------
    // Lender: fund pool, propose, finalize disbursement with KMS proof
    // ------------------------------------------------------------------

    function fundPool(uint256 amount) external {
        require(amount > 0, "zero amount");
        require(token.transferFrom(msg.sender, address(this), amount), "transfer failed");
        emit PoolFunded(msg.sender, amount);
    }

    function poolBalance() external view returns (uint256) {
        return token.balanceOf(address(this));
    }

    /// @notice Lender proposes a loan amount (base units) after decrypting the
    ///         borrower's tier/ceiling off-chain. The contract homomorphically
    ///         clamps approval to the encrypted ceiling:
    ///         encApproved = select(amount <= maxLoan, amount, 0).
    ///         Only encApproved becomes publicly decryptable — its cleartext is
    ///         either the already-public proposed amount or 0, so this leaks
    ///         nothing about revenue beyond pass/fail for that amount.
    function proposeLoan(address borrower, uint256 amount) external onlyLender {
        Profile storage p = _profiles[borrower];
        require(p.exists, "no profile");
        Loan storage loan = _loans[borrower];
        require(loan.state != LoanState.Proposed && loan.state != LoanState.Active, "loan in flight");
        require(amount > 0 && amount <= MAX_LOAN_A, "amount out of range");
        require(amount <= token.balanceOf(address(this)), "pool insufficient");

        ebool withinCeiling = FHE.le(FHE.asEuint64(uint64(amount)), p.maxLoan);
        euint64 encApproved = FHE.select(withinCeiling, FHE.asEuint64(uint64(amount)), FHE.asEuint64(uint64(0)));
        FHE.allowThis(encApproved);
        FHE.makePubliclyDecryptable(encApproved);

        loan.proposedAmount = amount;
        loan.principal = 0;
        loan.repaid = 0;
        loan.encApproved = encApproved;
        loan.state = LoanState.Proposed;

        emit LoanProposed(borrower, amount);
    }

    /// @notice Finalize disbursement with the KMS public-decryption proof for
    ///         encApproved. Callable by anyone (the proof is the authorization).
    ///         If approved != proposed (over ceiling / not eligible), the loan
    ///         is rejected and no funds move.
    function finalizeDisburse(
        address borrower,
        bytes32[] calldata handlesList,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        Loan storage loan = _loans[borrower];
        require(loan.state == LoanState.Proposed, "no proposed loan");
        require(handlesList.length == 1, "one handle");
        require(handlesList[0] == euint64.unwrap(loan.encApproved), "wrong handle");

        FHE.checkSignatures(handlesList, abiEncodedCleartexts, decryptionProof);
        uint64 approved = abi.decode(abiEncodedCleartexts, (uint64));

        if (approved == 0 || uint256(approved) != loan.proposedAmount) {
            loan.state = LoanState.Rejected;
            emit LoanRejected(borrower, loan.proposedAmount);
            return;
        }

        loan.principal = approved;
        loan.state = LoanState.Active;
        require(token.transfer(borrower, approved), "transfer failed");
        emit LoanDisbursed(borrower, approved);
    }

    /// @notice Borrower repays (partial repayments allowed, no interest in MVP).
    function repay(uint256 amount) external {
        Loan storage loan = _loans[msg.sender];
        require(loan.state == LoanState.Active, "no active loan");
        require(amount > 0 && amount <= loan.principal - loan.repaid, "amount out of range");
        loan.repaid += amount;
        bool fully = loan.repaid == loan.principal;
        if (fully) {
            loan.state = LoanState.Repaid;
        }
        require(token.transferFrom(msg.sender, address(this), amount), "transfer failed");
        emit LoanRepaid(msg.sender, amount, loan.repaid, fully);
    }

    // ------------------------------------------------------------------
    // Views (handles only — decryption is ACL-gated off-chain via KMS)
    // ------------------------------------------------------------------

    function profileExists(address borrower) external view returns (bool) {
        return _profiles[borrower].exists;
    }

    function revenueHandle(address borrower) external view returns (euint64) {
        return _profiles[borrower].revenue;
    }

    function businessMonthsHandle(address borrower) external view returns (euint64) {
        return _profiles[borrower].businessMonths;
    }

    function tierHandle(address borrower) external view returns (euint8) {
        return _profiles[borrower].tier;
    }

    function maxLoanHandle(address borrower) external view returns (euint64) {
        return _profiles[borrower].maxLoan;
    }

    function approvedHandle(address borrower) external view returns (euint64) {
        return _loans[borrower].encApproved;
    }

    function loanOf(
        address borrower
    ) external view returns (uint256 proposedAmount, uint256 principal, uint256 repaid, LoanState state) {
        Loan storage loan = _loans[borrower];
        return (loan.proposedAmount, loan.principal, loan.repaid, loan.state);
    }

    /// @notice On-chain ACL introspection (does not decrypt anything).
    function canDecryptRevenue(address borrower, address account) external view returns (bool) {
        return _profiles[borrower].exists && FHE.isAllowed(_profiles[borrower].revenue, account);
    }

    function canDecryptTier(address borrower, address account) external view returns (bool) {
        return _profiles[borrower].exists && FHE.isAllowed(_profiles[borrower].tier, account);
    }
}
