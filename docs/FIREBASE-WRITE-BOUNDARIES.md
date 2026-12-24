# SOPPulse v0.9 — Firebase write-boundary audit

Audit date: 2026-12-24  
Scope: current `main` branch, browser RTDB write calls, Firebase Rules template in `index.html`, SPV Worker authorization, and OperationalStore command validation.

## Result

No browser write path was found that directly writes the authoritative Ledger projection or employee score profile. Score-changing operations are routed through the authenticated SPV Worker and OperationalStore; the browser does not receive write permission to the Ledger projection nodes.

This is a source-code review, not a live Firebase Rules inspection or penetration test. The Rules below are the repository template. Production Firebase Rules are only changed after an authorized manual publish in Firebase Console.

## Write-path inventory

| Data | Browser write path | Required boundary |
| --- | --- | --- |
| Employee signup queue and initial membership | One atomic RTDB multi-location update | Firebase Auth UID must own the new pending record; create-only; strict field validation |
| Employee self-service requests | Create own request node | Auth UID must match request owner and approved membership; create-only; exact seven-field schema (`id`, `uid`, `empId`, `type`, `note`, `status`, `ts`); bounded note (1–500 chars), allowlisted type, matching request ID/UID, valid timestamp |
| Private notifications | Create deterministic notification; owner may mark read | Owner-only reads; SPV creates only new notices; employee can only mark own notice read |
| Announcements | SPV/Admin writes announcement and employee-safe mirror | Verified operator UID in Firebase Rules; employee mirror validates audience |
| Ledger events and balances | No direct browser RTDB score write | SPV Worker verifies Firebase ID token, account status, role allowlists and Firebase role registry; active SPV session lease; server validates event and calculates Ledger effects |
| Employee profile, membership approval/deletion, account transitions | No direct browser profile write | Admin-only Worker commands; server projector owns the RTDB projection |
| Ledger projections and team projections | No direct browser write | Firebase Rules set `.write: false`; server projector is the writer |
| Legacy logs, appeals, pointlog, audit, monthly aggregates | Browser reads only in current client paths | Rules retain Admin-only write boundaries; no active browser write call was found in the current UI scan |

## Authorization checks verified in source

1. SPV/Admin Worker access requires a Firebase Bearer ID token, rejects anonymous users, checks account status, checks the matching UID allowlist, and verifies the Firebase role registry.
2. Ledger commit and operational commit routes require an active session ID and generation.
3. Ledger reset is Admin-only.
4. Employee account/profile lifecycle commands are Admin-only at the Worker route.
5. Ledger and team Ledger projections are read-only to clients in the Rules template.
6. SPV access remains store-wide; this audit does not introduce division restrictions.
7. Operational CSV/JSON export is a client-side convenience, not a security boundary by itself. The UI guard now requires a verified Firebase operator identity, matching authenticated UID, and a present SPV Session Lease; Firebase Rules continue to restrict the underlying operational reads to verified operators.
8. Attendance and QR attendance-token rules remain absent; QR is only a shareable application URL.

## Follow-up / deployment boundary

- Keep the production Worker deployment and Firebase Rules publication separate from this source review.
- Before production release, compare the live Firebase Realtime Database Rules with the template in `index.html`, then run authenticated tests for employee, SPV, Admin, and unauthenticated users.
- CI success validates repository checks and browser smoke tests; it does not prove live Firebase permissions, live Worker secrets/bindings, or cross-account behavior.
