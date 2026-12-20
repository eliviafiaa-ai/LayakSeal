# Checklist Submit — BNB Privacy Hackathon (Track Zama)

Deadline: **15 Jan 2027 23:59 UTC = 16 Jan 2027 06:59 WIB**. Target submit 11–13 Jan.
Hadiah track Zama: $10.000 cUSDT, 5 pemenang. Registrasi HackQuest: ✅ terdaftar
(akun suryazieska@gmail.com, 20 Des 2026).

## Artefak wajib
- [x] Kontrak live BSC testnet: LayakSeal `0x81FAd564EBD7e6500587805FAB74b85DA824276A`
- [x] E2E 3 wallet terverifikasi (`e2e-report.json`)
- [x] README final + confidentiality design + batasan jujur
- [x] Scan kredensial repo: 0 kandidat (20 Des 2026)
- [ ] Repo GitHub publik `eliviafiaa-ai/layakseal` (langkah user, lihat bawah)
- [ ] Demo permanen: GitHub Pages dari build frontend (link masuk formulir)
- [ ] Video pitch ≤3 menit (naskah: `docs/VIDEO-PITCH.md`) + link upload
- [ ] X post (draf: `docs/X-POST.md`, user posting sendiri) + URL post
- [ ] Formulir submit HackQuest track Zama: codebase, website demo, video, X post
- [ ] Cek semua link publik & berfungsi sebelum deadline; jangan ubah repo/demo
      selama judging (s.d. 22 Jan 2027 23:59 UTC)

## Langkah user — repo GitHub + Pages (±5 menit dari HP/PC)
1. Buka github.com (akun **eliviafiaa-ai**) → **New repository** → nama `layakseal`,
   Public, **tanpa** README/gitignore bawaan → Create.
2. Push isi folder repo lokal ini ke `main` (agent siapkan perintah persisnya,
   atau upload via web: Add file → Upload files).
3. Hosting demo: Settings → Pages → Source: branch `gh-pages` (isi `dist-frontend/`)
   — atau drag-drop folder `dist-frontend` ke Netlify Drop untuk link instan.
4. Kirim link repo + link demo ke agent untuk verifikasi sebelum submit.

⚠️ `.env` dan `.e2e-wallets.json` (private key testnet) sudah di-gitignore —
jangan pernah upload manual kedua file itu.
