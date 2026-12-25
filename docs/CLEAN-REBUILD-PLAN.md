# SOPPulse v13 — canonical architecture and cleanup rules

Status: v13 is the sole application entrypoint on `main`. Continue implementation from the current source of truth.

## Operating rules

- `index.html` is the only app entrypoint and source of truth for the active interface.
- The v13 operational data model and server-owned Ledger are authoritative for new scoring.
- Remove dead code, inactive controls, duplicate routes, and retired write paths only after checking all active references and tests.
- Preserve accepted workflows for Admin, SPV, Karyawan, and read-only Pengunjung.
- Do not add compatibility with retired score models or inactive attendance/shift workflows.
- Do not delete live Firebase user profiles, memberships, requests, or historical operational records as part of source cleanup. Data migration/deletion is a separate reviewed operation requiring backup and explicit approval.
- QR is only a shareable application URL. It does not gate employee signup/login or create attendance records.
- Do not publish Firebase Rules, deploy Workers, or run destructive data operations as part of source-only cleanup.

## Active product scope

- **Karyawan:** Beranda, Performa Saya, Riwayat Audit, Pengajuan, Apresiasi, Pengumuman, Profil.
- **SPV:** Dashboard, Audit Individu, Audit Area, Perbaikan Area, Pop-Quiz SOP, Manajemen Tim, Approval & Inbox, Laporan Performa, Pengumuman.
- **Admin:** Executive Dashboard, Manajemen Pengguna, Manajemen Akses, Konfigurasi Penilaian, Analytics & Reports, Audit Log, Keamanan, Pengaturan Sistem.
- **Pengunjung:** read-only demo leaderboard.
- Do not show placeholder navigation for modules that have no active implementation. Learning Center, Manajemen Divisi, SOP Management, and a separate Corrective Action module remain outside the active UI until implemented.
- Mobile-first layout with bottom navigation on phones and sidebar navigation on desktop.

## Active architecture

1. Firebase Authentication resolves identity; RTDB stores profiles, memberships, requests, announcements, notifications, and operational read models.
2. SPV/Admin privileged writes pass through authenticated server commands and a single active SPV Session Lease.
3. The OperationalStore records accepted mutations and projects allowlisted RTDB paths.
4. The server-owned Point Ledger is the source of truth for new score balances and daily point outcomes.
5. Daily rollover is server-owned and uses the Asia/Jakarta business date.
6. Evidence uploads remain bounded and compressed; paid services require separate approval.

## Cleanup and verification

1. Search references before removing a function, file, UI control, or route.
2. Keep one canonical app entrypoint and one production Worker deployment workflow.
3. Keep test-only reference models only when imported by automated tests; do not deploy them as production Workers.
4. Remove obsolete scoring and persistence branches only after active v13 workflows and tests no longer reference them.
5. Run syntax, unit, security-structure, and responsive browser checks after each cleanup batch.
6. Verify GitHub Pages publication and production Worker deployment separately; green source CI is not proof of live Firebase/Cloudflare integration.

## Acceptance requirements

- Role navigation and access boundaries remain correct.
- Audit, quiz, inbox, requests, reports, exports, announcements, and Session Lease flows remain wired.
- Ledger events are idempotent and server-derived.
- No obsolete client-side score writer can overwrite Ledger projections.
- Browser layout passes at 360, 390, 768, and 1280 CSS pixels.
- No production Firebase records are deleted or rewritten during source cleanup.
