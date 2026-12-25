# SOPPulse v13 — Current Engineering Handoff

Status: v13 is the only application entrypoint on `main`. The frontend is published through GitHub Pages; Cloudflare Workers have a separate, manually confirmed production deployment workflow. Source CI does not prove live Firebase or Cloudflare integration.

## 1. Application scope

- **Karyawan:** Beranda, Performa Saya, Riwayat Audit, Pengajuan, Apresiasi, Pengumuman, Profil.
- **SPV:** Dashboard, Audit Individu, Audit Area, Perbaikan Area, Pop-Quiz SOP, Manajemen Tim, Approval & Inbox, Laporan Performa, Pengumuman.
- **Admin:** Executive Dashboard, Manajemen Pengguna, Manajemen Akses, Konfigurasi Penilaian, Analytics & Reports, Audit Log, Keamanan, Pengaturan Sistem.
- **Pengunjung:** read-only demo leaderboard.

Navigation shortcuts open their corresponding workspace sections. Modules that do not yet exist are not shown as disabled placeholder menu items.

## 2. Product rules

- Employee signup/login works directly; QR only shares the public application URL.
- No attendance, check-in/check-out, shift, lateness, or attendance-point workflow exists in the active app.
- Pop Quiz correct answer is +5; incorrect answer is 0.
- Daily/monthly rankings use net positive-minus-negative points, without per-session averaging or normalization.
- Individual Audit changes require a reason for every changed aspect and are committed through the server-owned Ledger.
- Audit Area and Area Improvement retain history. Team point attribution requires a verified team identity and membership source.
- SPV/Admin privileged operations require Firebase Auth identity verification and the server Session Lease.
- Historical Firebase records are not deleted by source cleanup.

## 3. Source layout

- `index.html`: sole frontend entrypoint.
- `workers/spv-auth.mjs`: token verification, UID role checks, Session Lease routes, and authenticated operational commands.
- `workers/operational-store.mjs`: shared Durable Object transaction boundary for leases and Ledger operations.
- `workers/ledger-projector.mjs`: idempotent projection of committed Ledger events to Firebase.
- `workers/daily-rollover.mjs`: server-owned WIB daily rollover.
- `workers/quiz-scoring.mjs`: server-owned Pop Quiz scoring rules.
- `scripts/ledger-reconciliation.mjs`: read-only Ledger reconciliation utility.
- `tests/`: automated unit, route, security-structure, shell, and responsive browser checks.

## 4. Local preview and automated checks

A local static server is sufficient for opening the UI:

```sh
python3 -m http.server 4173
```

Open `http://127.0.0.1:4173/index.html`.

The repository validation workflow runs the current Node test suite. The principal commands include:

```sh
node tests/ledger-reconciliation.test.mjs
node tests/ledger-projector.test.mjs
node tests/operational-store.test.mjs
node tests/spv-auth.test.mjs
node tests/spv-auth-routes.test.mjs
node tests/quiz-scoring.test.mjs
node tests/spv-client-session.test.mjs
node tests/spv-client-ledger.test.mjs
node tests/spv-session-lease.test.mjs
node tests/ledger-transaction-model.test.mjs
node tests/operational-store-model.test.mjs
node tests/v13-shell.test.mjs
node tests/security-rules.js
node tests/daily-rollover.test.mjs
```

The browser smoke test uses Playwright and checks the landing screen, employee gate, SPV login modal, page errors, and horizontal overflow at 360, 390, 768, and 1280 CSS pixels. It does not authenticate against real Firebase accounts.

## 5. Release boundaries

- GitHub Pages deployment runs automatically from `main`.
- Production Worker deployment is separate and requires the explicit confirmation `DEPLOY SOPPULSE PRODUCTION` in GitHub Actions.
- Worker deployment does not publish Firebase Rules.
- Worker deployment does not run the one-time zero-score migration or modify Firebase employee data.
- Do not publish Rules, run a destructive migration, or change production data without a secure backup and explicit owner approval.
- See [Production Worker deployment preparation](PRODUCTION-WORKERS-SETUP.md) and [SPV Session deployment](SPV-SESSION-DEPLOYMENT.md).

## 6. Deliberately excluded

Attendance/check-in, shift management, employee password reset from the SPV browser, remote device reset, placeholder Learning Center/Manajemen Divisi/SOP Management/Corrective Action modules, and nonfunctional point-history shortcuts are not part of the active UI.
