# SOPPulse Clean Rebuild

Status: approved to begin, implementation in progress.
Target: Monday 2026-12-14 staging candidate. Production readiness is conditional on live integration and security tests.

## Operating rules
- Work in the existing repository and the existing working branch `feature/session-lease-ledger-ui-v1`; do not create another branch.
- Keep PR #6 Draft and unmerged. Treat its code and tests as reference material, not as the new architecture's dependency.
- Keep the current `main` deployment untouched until the replacement passes staging acceptance.
- Do not run destructive Firebase changes, score reset, Rules deployment, or Worker deployment without a fresh complete RTDB export and explicit deployment approval.
- Preserve existing employee accounts, profiles, memberships, attendance, requests, appeals, and non-scoring operational records.
- New scoring starts at zero. Do not import legacy scores or assessment history.

## Product scope to preserve
- Roles: Admin, SPV, Karyawan, and read-only Pengunjung.
- SPV: dashboard, QR attendance supervision, team/individual audits, Pop Quiz, employee management, Inbox, reports, exports, and operational history.
- Karyawan: QR scan then employee ID/password sign-in with automatic attendance, profile, score, requests, and attendance history. Unregistered users must sign up and await approval. No manual check-in and no shift feature.
- Admin: users, access, security, scoring rules, and system settings.
- Mobile-first interface with bottom navigation on phones and sidebar on desktop.

## Clean target architecture
1. Firebase Authentication is the identity provider. RTDB stores employee profile, membership, attendance, requests, and operational read models.
2. A server-side SPV auth/API layer verifies Firebase ID tokens, role allowlists, disabled/validSince state, and a single active SPV session lease per UID.
3. All privileged SPV/Admin mutations pass through typed server commands. The lease check and command acceptance are atomic in the session coordinator; no browser-side lease preflight is treated as security.
4. A durable operational event/outbox records accepted commands. A service-identity projector applies only fixed allowlisted RTDB paths with idempotency and compare-and-set where needed.
5. Point Ledger is the sole score source. The server derives points from validated outcomes/rules; clients cannot submit arbitrary deltas or write balances. Daily scoring uses WIB date and net points.
6. Employee self-service writes remain separate, narrowly scoped, and protected by Firebase Rules; no blanket client-write denial.
7. Scheduled WIB rollover is server-owned and idempotent. The browser does not reset or rewrite daily scores.
8. Storage uploads use bounded/compressed evidence and an approved free-tier destination. Do not introduce paid services without approval.

## Scoring baseline
- All new employee balances start at 0.
- Old quiz, individual-audit, area-audit scoring history, score logs, and monthly score archives are not imported.
- Preserve attendance and non-scoring operational history.
- Audit Area points require a verified team/membership source; never guess team attribution or assign team points to an individual.
- Pop Quiz wrong answers may deduct points according to the current Admin-configured rules. Individual Audit is per-session.

## Implementation gates
### Gate A — foundation
- Establish clean module boundaries, environment/config validation, Firebase Auth integration, role resolution, and server API contracts.
- Add deterministic unit tests and a staging smoke workflow.

### Gate B — session and authorization
- Claim, heartbeat, validate, and release one SPV lease per UID.
- New login replaces the prior lease; stale devices are denied every privileged server mutation.
- Verify Admin and SPV role boundaries; employee self-service remains available.

### Gate C — operational data and scoring
- Typed commands, durable outbox/projector, employee/profile mutations, requests/approvals, attendance, audit, quiz, and score ledger.
- Server-owned WIB rollover and idempotent retry.

### Gate D — interface and acceptance
- Preserve product workflows while removing obsolete/duplicate code paths.
- Test phone/tablet/desktop, concurrent SPV sessions, offline/failure behavior, role access, scoring, QR attendance, export, and data preservation.

## Definition of staging-ready
- CI passes on the exact candidate commit.
- Worker and Firebase staging integration tests pass with non-production credentials.
- Concurrent SPV login proves the older device cannot perform any privileged mutation.
- Employee signup/approval and QR attendance work end-to-end.
- Score derivation and reset-to-zero behavior are verified against a disposable staging database.
- No production data has been deleted or rewritten.
