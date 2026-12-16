# SOPPulse v0.9 — Historical SPV Operational Write API Security Gate

> **Historical design note — superseded by the v13 implementation.** Do not use the PIN-based state or optional-email/password description below as the current login contract. In v13, SPV login uses Firebase email/password, an authorized Firebase UID, and a server Session Lease; the PIN UI and PIN verifier have been removed. See `docs/SPV-SESSION-AND-WRITE-API.md` and `docs/SPV-SESSION-DEPLOYMENT.md` for the current architecture.

Status: design and verification requirements only. No production endpoint is enabled by this document.

## Finding

The SPV PIN currently unlocks a browser session using sessionStorage. It is not a Firebase identity and cannot independently authorize a trusted server-side write. Firebase admin email/password authentication is a separate, optional flow. The current Realtime Database rules authorize protected operational writes through the verified-admin allowlist.

Do not treat a successful PIN check, a client-side role flag, localStorage/sessionStorage, or a caller-supplied SPV name as server authorization.

## Required authorization model

1. Preserve the existing SPV PIN and role-entry experience. PIN remains a local entry gate, not the server credential.
2. Require a Firebase Authentication ID token for every protected SPV write.
3. Verify token signature, issuer, audience, subject, expiry, and revocation/disabled-user status server-side. Reject anonymous identities.
4. Resolve the caller UID against a server-controlled SPV authorization allowlist (and the existing admin allowlist). Clients must not be able to grant or modify their own authorization.
5. Do not accept role, actor UID, actor name, point values, score totals, employee status, attendance status, or operational date as authoritative caller inputs.
6. Keep the service-account private key only in encrypted Worker secrets. Never commit credentials or return them to the browser.
7. Keep the Worker endpoint disabled until an authenticated SPV identity provisioning path and test Firebase project are ready.

## Proposed endpoint contract

POST /api/spv/operational-write

Headers: Authorization: Bearer <Firebase ID token>; Content-Type: application/json.

Common envelope:
- eventId: client-generated stable idempotency key (UUID).
- action: one of the explicitly supported action types.
- targetEmployeeId: employee ID, validated against the canonical employee record.
- payload: action-specific evidence and selections only.

Initial action allowlist:
- audit_individual
- audit_area_finding
- audit_area_improvement
- pop_quiz_result
- manual_point_adjustment (Admin only; requires reason and evidence/reference)

Server derives actor UID/name, authorization role, current WIB date, verified attendance, point delta, and ledger metadata. Unknown actions and unknown payload fields are rejected.

## Server-side validation and transaction requirements

- Resolve current date using Asia/Jakarta; do not trust browser time or a submitted date.
- Require the target employee to exist and be approved.
- Require a valid, verified QR attendance record for the current WIB date before any assessment or point transaction.
- Reject writes after the authoritative daily date has advanced or while rollover is incomplete.
- Enforce action-specific schema, severity, allowed audit criteria, quiz session ownership/eligibility, reason length, and evidence constraints.
- Calculate all point deltas from server-owned rules. Pop Quiz incorrect answers remain negative. Audit Area remains team-scoped. Individual Audit rewards remain per-session. SPV appreciation requires reason/evidence.
- Use a stable eventId as the ledger transaction key. A duplicate must return the original result without applying points again.
- Update the employee score and corresponding ledger entry atomically (or use a transaction/compare-and-swap strategy that prevents lost updates under concurrent SPV writes).
- Keep a server audit record with actor UID, target, action, event ID, WIB date, evidence reference, and timestamp.
- Return a minimal result; never expose service-account details, other employee records, or privileged database snapshots.

## Required tests before enabling the endpoint

1. No token, malformed token, expired token, revoked/disabled user, anonymous user: reject.
2. Valid employee token, unauthorized SPV token, and unknown UID: reject protected SPV actions.
3. Authorized SPV and Admin: only permitted actions succeed.
4. Employee not approved or no QR attendance today: reject without changing score or ledger.
5. Stale date, rollover lock, and WIB midnight boundary: reject or safely retry; never write into the wrong day.
6. Forged actor UID/name, role, date, score, point delta, and attendance claims: ignore or reject.
7. Duplicate event ID: exactly one ledger entry and one score effect.
8. Two SPVs writing concurrently: no lost update and no duplicate transaction.
9. Invalid severity, quiz session, target employee, reason, or evidence reference: reject.
10. Offline/retry behavior: safe idempotent replay.
11. Admin-only manual correction: SPV cannot invoke it.
12. Emulator/test-project integration tests pass before any production Rules or endpoint change.

## Deployment and data safety gates

- Do not publish Firebase Rules from the client UI.
- Do not deploy the Worker or configure production secrets as part of this design-only step.
- Test with a dedicated Firebase test project and a least-privilege credential strategy.
- Review the daily rollover Worker separately: its service account can bypass Realtime Database Rules, so its database access and blast radius need explicit review.
- No merge to main, production deployment, production data migration, or billing change without explicit owner approval.

## Current state

The security-hardening PR remains draft. CI passing proves only the automated checks currently in the repository; it does not prove server-side SPV authorization, Firebase Emulator behavior, cross-device concurrency, or production security.
