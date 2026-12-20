# LayakSeal — Video Pitch 3 Menit (naskah + storyboard)

Target: ≤3:00, bahasa Inggris (juri internasional), subtitle Inggris dibakar.
Rekam layar demo + voiceover. Semua angka dari E2E nyata di BSC testnet
(`e2e-report.json`), bukan mockup.

## Storyboard + naskah

### 0:00–0:25 — Hook / masalah
**Visual:** warung/UMKM (stok atau ilustrasi), lalu layar block explorer publik.
**VO:** "Indonesia has 64 million small businesses. Most have no credit history.
Onchain lending could serve them — but on a public chain, proving you can repay
means publishing your revenue to the whole world. Competitors see it. Everyone
sees it. So they stay unbanked."

### 0:25–0:45 — Solusi
**Visual:** logo LayakSeal, diagram 3 peran (Borrower → FHE contract → Lender).
**VO:** "LayakSeal flips that. The borrower encrypts revenue and business age
with Zama FHE. The contract computes an eligibility tier — homomorphically.
The lender sees the tier and the ceiling. Never the revenue."

### 0:45–1:35 — Demo: peminjam + lender
**Visual:** rekam frontend peran Borrower: isi omzet 6.000, 30 bulan → enkripsi →
submit (tx BSC testnet). Pindah peran Lender: dekripsi → Tier A, plafon 10.000.
Klik "decrypt revenue" sebagai lender → ditolak.
**VO:** "Watch: revenue of six thousand a month, thirty months in business —
encrypted in the browser, submitted to BSC testnet. The lender decrypts…
Tier A, ceiling ten thousand. And when the lender tries to decrypt the revenue
itself — denied by the FHE ACL. Not by policy. By cryptography."

### 1:35–2:15 — Demo: cair + auditor
**Visual:** lender propose 4.000 → finalize (bukti KMS terverifikasi onchain) →
saldo peminjam 0 → 4.000 mUSD. Peran Auditor: sebelum grant ditolak; peminjam
grant → auditor lihat 6.000/30. Repay lunas, pool kembali 50.000.
**VO:** "The lender proposes four thousand. The contract checks the amount
against the encrypted ceiling, verifies the KMS decryption proof onchain, and
disburses. Over-ceiling proposals auto-reject — without revealing why.
And if a regulator or auditor needs a look, the borrower grants selective
disclosure. Their data, their call. Loan repaid, pool whole."

### 2:15–2:45 — Kenapa confidentiality esensial + jujur soal batas
**Visual:** tabel siapa-lihat-apa (dari README), lalu roadmap singkat.
**VO:** "This only works because the data stays encrypted end to end — revenue,
tier, ceiling. Honest limits: revenue is self-reported today; next is encrypted
payment-gateway attestation and Zama's confidential token so amounts hide too."

### 2:45–3:00 — Penutup
**Visual:** alamat kontrak testnet + link repo/demo.
**VO:** "LayakSeal: credit eligibility without revealing revenue. Live on BSC
testnet, end-to-end verified. Built for the Zama track."

## Checklist produksi
- [ ] Rekam demo 1080p, wallet BSC testnet + tBNB siap, peran lender = wallet demo
- [ ] Voiceover Inggris (TTS atau suara sendiri), subtitle dibakar
- [ ] Tampilkan alamat kontrak `0x81FAd564EBD7e6500587805FAB74b85DA824276A` di penutup
- [ ] Durasi final ≤3:00, upload (YouTube unlisted / Loom), link masuk formulir HackQuest
