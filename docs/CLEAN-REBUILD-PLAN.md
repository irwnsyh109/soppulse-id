# SOPPulse v13 — canonical architecture and cleanup rules

Status: v13 is the sole application entrypoint on `main`. Continue implementation from the current source of truth.

## Operating rules

- `index.html` is the only app entrypoint and the source of truth for the active interface.
- The v13 operational data model and server-owned Ledger are authoritative for new scoring.
- Retire old UI, duplicate snapshots, legacy score calculations, and inactive write paths when no active workflow depends on them.
- Keep role workflows and accepted v13 behavior intact: Admin, SPV, Karyawan, and read-only Pengunjung.
- Do not add compatibility with the retired score model merely to keep old code alive.
- Do not delete live Firebase user profiles, memberships, requests, or other operational records as part of code cleanup. Any data migration/deletion is a separate reviewed operation with backup and explicit approval.
- QR is only a shareable application URL. It does not gate employee signup/login or create attendance records.
- Do not deploy Workers or Firebase Rules or run destructive data operations as part of a source-only cleanup.

## Product scope

- SPV: dashboard, Audit Individu, Audit Area, Perbaikan Area, Corrective Action, Pop-Quiz, team management, Inbox, reports, exports, announcements, and operational history.
- Karyawan: profile, performance, audit history, Learning Center, requests, appreciation, and announcements.
- Admin: users, access management, security, scoring rules, SOP management, analytics, and system settings.
- Pengunjung: read-only demo leaderboard.
- Mobile-first layout with bottom navigation on phones and sidebar navigation on desktop.

## Active architecture

1. Firebase Authentication resolves identity; RTDB stores profiles, memberships, requests, announcements, notifications, and operational read models.
2. SPV/Admin privileged writes pass through authenticated server commands and a single active SPV session lease.
3. The operational event store records accepted mutations and projects allowlisted RTDB paths.
4. The server-owned Point Ledger is the sole source of truth for new score balances and daily point outcomes.
5. Daily rollover is server-owned and uses the Asia/Jakarta business date.
6. Evidence uploads remain bounded and compressed; paid services require separate approval.

## Cleanup sequence

1. Search for references before removing a file or function.
2. Remove duplicate app snapshots and obsolete smoke tests that target historical build markers.
3. Make CI test only `index.html`; never validate a second app copy.
4. Remove legacy scoring and persistence branches only after active v13 workflows and tests no longer reference them.
5. Run syntax, unit, security-structure, and responsive browser checks after each cleanup batch.
6. Verify live Pages publication and staging service integration separately; green source CI is not production acceptance.

## Acceptance requirements

- Role navigation and access boundaries remain correct.
- Audit, quiz, inbox, requests, reports, exports, announcements, and session lease flows remain wired.
- Ledger events are idempotent and server-derived.
- No obsolete client-side score writer can overwrite Ledger projections.
- Browser layout passes at 360, 390, 768, and 1280 CSS pixels.
- No production Firebase records are deleted or rewritten during source cleanup.
