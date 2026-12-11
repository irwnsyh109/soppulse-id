# SOPPulse v0.9 — Phase 1 Security Review (SPV writes)

Status: review findings and implementation gate. This file does not enable an endpoint, change Firebase Rules, deploy a Worker, or migrate production data.

Reviewed ref: `security-hardening-v0.9` at `14b7a9ed225de8c62d0cb4358fea171dfb0dbd3e`.

## Confirmed findings

### 1. SPV PIN is a local entry gate, not a server identity

- `verifySpvPin()` validates the PIN and sets `sessionStorage[LS_SPV_AUTH]`.
- `checkSpvPin()` compares against `SPV_MASTER_PIN` in browser code.
- Firebase sign-in is optional in this flow. If no Firebase admin session is established, the UI explicitly falls back to read-only mode.
- `canPush()` currently requires `isAdminSession`, so the operational browser workflow is still admin-authenticated, not independently SPV-authorized.

**Required change:** keep the PIN UX if desired, but require a separate Firebase-authenticated identity whose UID is on the server-side SPV allowlist before any SPV operational write. A PIN or client role flag must never authorize the Worker.

### 2. Employee record writes are broad whole-object writes

- `saveEmp()` writes the entire employee object to `soppulse_v11/employees/{id}` using `.set(pub)`.
- `submitPopQuiz()` and `saveIndividualAuditDraft()` each write the entire employee object directly.
- The current Firebase Rules intentionally reserve employee-record writes for verified admins. Do not loosen those rules to let SPVs write from the browser.

**Required change:** migrate operational mutations to a narrow server endpoint. The browser sends only an action envelope and evidence; the server loads the canonical employee record, derives the actor and WIB date, calculates points, and commits the employee projection plus immutable ledger event safely.

### 3. Current pointlog is embedded in the employee projection

- `logPoint()` stores an ID-keyed object in `emp.pointlog` and calculates a before/after delta.
- This provides a client-side duplicate check, but it is not an independently protected append-only server ledger.
- Because the employee object is written as a whole, the browser currently owns too much of the transaction boundary.

**Required change:** server-owned ledger path with deterministic event ID, immutable event payload, and an atomic transaction/compare-and-swap strategy for score projection plus ledger event. Duplicate event IDs must return the original outcome without applying points twice.

### 4. Additional direct-write paths need classification

The reviewed HTML also contains direct writes for:
- employee signup pending/member records;
- Admin approval/rejection and employee creation;
- self-service requests;
- appeal decisions and notifications;
- daily rollover snapshots and metadata.

These are not all the same trust boundary. Do not route every write through the SPV endpoint. Keep employee-owned signup/request writes narrowly scoped, Admin-only roster and approval actions separate, and automated rollover on its own least-privilege Worker.

## Phase 1 implementation order

1. Add a Firebase SPV identity provisioning path and server-controlled UID allowlist management. Do not expose allowlist mutation to clients.
2. Add an authenticated operational-write Worker with strict action schemas and server-derived actor, employee status, attendance, WIB date, and scoring rubric.
3. Move Pop Quiz and Individual Audit first, because both currently write whole employee objects and directly affect points.
4. Add Audit Area team transactions, Area Plus, and SPV appreciation only after their exact rubric and evidence schemas are validated against the existing UI.
5. Add concurrency, duplicate replay, forged payload, disabled/revoked token, no-attendance, midnight rollover, and retry tests.
6. Migrate remaining operational write paths by category; do not weaken root or employee Firebase Rules as a shortcut.

## Acceptance criteria

- PIN-only session cannot call a protected write endpoint.
- Valid allowlisted SPV Firebase UID can submit only allowed operational actions.
- Employee, guest, anonymous, unlisted, disabled, and revoked sessions are rejected.
- Server ignores/rejects caller-supplied actor, role, points, totals, attendance status, employee approval status, and operational date.
- Employee must be approved and have a verified QR attendance record for the current WIB date.
- Duplicate event replay produces one immutable ledger event and one score effect.
- Concurrent SPV submissions cannot lose updates or double-apply points.
- Admin-only correction/reversal is unavailable to SPV.
- No production Firebase Rules, secrets, Worker deployment, billing, merge to `main`, or production data mutation occurs without explicit owner approval.

## Explicit non-goals for this phase

- No PIN reset or PIN removal.
- No deletion of historical point data or employee accounts.
- No change to net-score leaderboard policy.
- No merge or deployment.
