# SOPPulse SPV session and operational-write API design

Status: v13 client login/session integration, authenticated Worker routes, OperationalStore lease fencing, Ledger mutation handlers, and automated tests are present in source. Live production Firebase/Cloudflare integration and deployment status must be verified separately. This document does not authorize production deployment, Firebase Rules publication, or destructive data migration.

## Goals and non-negotiable compatibility

- SPV signs in through the shared Firebase email/password dialog; the display name is a separate label. No PIN field, embedded master PIN, or PIN-only fallback is used.
- Preserve role separation. Employees may sign up and sign in directly; QR is only a shareable link to the application.
- Guest/local preview must remain read-only; it must never be represented as a verified SPV/Admin session.
- Require a verified Firebase identity for synchronized SPV/Admin operations.
- Enforce one active SPV session per Firebase UID across devices/tabs.
- Preserve the net-point model: daily and monthly rankings use positive minus negative points; negative totals remain negative; no 0–500 clamp, per-session averaging, or normalization.
- Automated tests do not prove live production integration. Do not publish Firebase Rules, deploy production Workers, or run a destructive migration without a production preflight, secure backup, and explicit owner approval.

## Current verified state

- `workers/spv-auth.mjs` verifies Firebase ID-token RS256 signature, project audience/issuer, subject, issue/expiry times, anonymous-provider rejection, UID allowlists, disabled-account state, and revocation via Identity Toolkit `accounts:lookup` / `validSince`.
- The HTML client verifies SPV/Admin roles through the configured Worker, checks the UID registry/allowlist, and claims the server Session Lease before entering privileged workspace.
- Authenticated `POST /api/spv/session/{claim,heartbeat,check,release}` routes forward to one shared SQLite-backed `OperationalStore` Durable Object. Lease records remain keyed by verified Firebase UID inside that shared object, and server-side Ledger commits use the same transaction boundary.
- Lease claims are serialized in the shared Durable Object storage transaction; each replacement increments a per-UID fencing generation. A stale release cannot release a newer lease, and claiming a session for one UID does not revoke another UID. Stale heartbeat/check requests are rejected, and a stale release cannot release a newer lease.
- Route-level tests cover CORS, bearer authentication, UID-bound coordinator selection, request tuple validation, and forwarding. The current `main` validation workflow runs these tests alongside Ledger, security-rule, and browser-smoke checks.
- The source includes the SPV Auth Worker and shared `OperationalStore` Durable Object. The repository cannot verify which Worker version, bindings, or secrets are currently deployed in Cloudflare; confirm those in the Cloudflare dashboard.
- SPV login uses the shared Firebase email/password dialog and requires a registered SPV UID plus a successfully acquired server Session Lease. The SPV display name is collected separately; there is no PIN field, embedded master PIN, or PIN-only fallback.
- Existing Firebase Rules authorize privileged writes through the Admin UID condition. They do not provide a server-enforced cross-device SPV session lease.
- The browser smoke test verifies the login/landing shell and responsive overflow; it does not authenticate with real Firebase accounts or prove live Worker/RTDB integration.

## Required architecture

### 1. SPV login and online identity

1. SPV enters a display name, email, and password in the shared login dialog. Firebase Authentication validates the email/password directly.
2. The client then requires a verified Firebase ID token, a UID explicitly authorized as SPV, and a successful server Session Lease before unlocking operational access.
3. The display name is a UI label only; authorization is derived from the verified Firebase UID and Worker allowlist.
4. There is no PIN verification, embedded master PIN, PIN hash, or PIN-only privileged fallback.
5. Never send the password to the Worker. Send only the Firebase ID token in the Authorization bearer header.

### 2. One active session per UID

Session ownership is implemented in the authenticated operational API and shared `OperationalStore`, not in localStorage, BroadcastChannel, Firebase client writes, or a non-atomic KV read-then-write.

Session record fields:
- `uid`: verified Firebase UID.
- `sessionId`: cryptographically random opaque identifier generated for this browser session.
- `createdAt`, `lastSeenAt`, `expiresAt`: server timestamps.
- `generation`: monotonically increasing fencing generation.
- `status`: active/revoked.

Exposed operations:
- `POST /api/spv/session/claim`: verify ID token and account status; atomically replace the current lease for this UID; return the new sessionId and generation. A successful claim on device B invalidates device A.
- `POST /api/spv/session/heartbeat`: extend only when UID, sessionId, generation, and active lease all match.
- `POST /api/spv/session/check`: return active/revoked for the exact session tuple. Fail closed on service errors.
- `POST /api/spv/session/release`: release only the caller's matching lease; an old device must not release a newer device's lease.
- Every server-side Ledger mutation validates the session tuple again inside the same `OperationalStore` transaction that commits the event. A client heartbeat/check alone is insufficient. Remaining direct Firebase write paths are not automatically fenced by this mechanism.

The shared Durable Object serializes lease claims and Ledger commits through its SQLite transaction boundary. Do not replace this with a plain GET followed by PUT or split the lease check and Ledger commit across independent coordinators.

Client behavior:
- Keep a session heartbeat while the SPV app is active and online.
- Re-check session ownership after reconnect. Server-side Ledger commits also validate the tuple atomically at commit time; do not infer that unrelated direct Firebase client writes are protected by the lease.
- On a newer-device claim, stop pending writes, detach privileged listeners, clear the server-verified SPV session, sign out the Firebase identity if appropriate, and return to the role landing/login state with a clear message.
- Treat network failure as `unknown`, not as proof the session remains valid. Do not queue privileged writes while ownership is unknown.
- Release the lease on normal logout/page lifecycle where possible, but rely on expiry for crashes and force-close.
- Use a bounded lease TTL and heartbeat interval; choose values only after testing mobile background throttling and intermittent connectivity.

### 3. Operational Write API

The auth-check route remains read-only. Separate authenticated Worker routes handle server-side Ledger commits and internal outbox operations.

Every Ledger mutation request must:
1. Verify Firebase token signature, issuer, audience, expiry, auth time, disabled state, revocation, and role allowlist.
2. Verify the active session tuple and generation for SPV operations.
3. Validate the requested operation, employee UID/ID mapping, date key, allowed point type, reason, evidence metadata, and payload size on the server.
4. Generate or validate a stable event ID; reject a repeated event ID idempotently.
5. Apply the ledger entry and derived employee score in one atomic transaction, or use a recoverable server-side transaction protocol that cannot double-apply points.
6. Return authoritative balance and transaction status. The client must not silently ignore failed writes.

Initial operation boundaries:
- Pop Quiz: server derives +5 for each correct answer and 0 for each incorrect answer from trusted quiz results; never accept a client-supplied score/delta as authoritative.
- Audit Individu: derive the session delta from validated aspect changes against the previous committed snapshot; require a reason for each changed aspect.
- Audit Area: preserve team-scoped findings/history; do not post team points until a verified team identity and membership source exists.
- Apresiasi SPV: require reason and evidence metadata.
- Manual correction: Admin-only, reason required, unique event ID, immutable audit trail.
- Daily/monthly leaderboards: derive from net ledger totals; preserve negative totals and do not use averages or per-session normalization.

### 4. Data integrity and compatibility

- Do not delete or rewrite historic employee, audit, inbox, report, or attendance data during rollout.
- Do not silently convert historical monthly averages into net totals when source daily ledger data is unavailable; retain the legacy/unknown marker.
- QR is a public application link only. It must never gate signup/login or create attendance/check-in records.
- Do not reintroduce manual check-in, check-out, shift controls, old +100 attendance rewards, or lateness penalties.
- All date boundaries must use Asia/Jakarta / WIB and server-authoritative time for privileged operations.

## Operational readiness checks before production deployment

### Token and role
- Valid SPV/Admin token accepted; employee, anonymous, unknown UID, disabled user, revoked token, wrong project, expired token, malformed token rejected.
- Missing API key or Identity Toolkit outage fails closed with a service error, not an authorization success.
- CORS allows only the configured app origin; no wildcard origin with credentials.

### Session lease
- Device A claims; device B claims same UID; A is revoked and B remains active.
- A's delayed heartbeat/release cannot overwrite or release B's lease.
- Simultaneous claims resolve to exactly one winning generation.
- Expired lease can be reclaimed.
- Offline/unknown ownership blocks privileged writes; reconnect detects revocation.
- Multiple tabs in one browser follow the same single-session policy.
- A write racing a new claim is rejected unless it is bound to the currently active generation at commit time.

### Ledger and business rules
- Duplicate event IDs do not change balance twice.
- Concurrent positive/negative events preserve exact net total.
- Failed transaction never produces a success toast or optimistic permanent balance.
- Pop Quiz correct-answer +5 / incorrect-answer 0, Individual Audit aspect-delta calculation and reasons, and Admin-only corrections are validated server-side. Audit Area team points remain disabled until team attribution is verified.
- Monthly net totals exclude unverified/legacy-only records according to the existing beta policy.
- Offline retry cannot duplicate Individual Audit or Pop Quiz Ledger events.

### Rollout gates
1. Automated unit, route, security-structure, and browser checks pass.
2. Verify production Firebase project ID, RTDB host, Cloudflare account, Worker names, bindings, and allowlists before dispatch.
3. Export a secure production RTDB backup before any destructive migration; ordinary Worker deployment must not run that migration.
4. Review Firebase Rules separately; Worker deployment does not publish Rules.
5. Owner explicitly approves production deployment and each destructive data operation.

## Immediate next implementation sequence

1. Completed: add session-lease storage and atomic-claim tests in isolation.
2. Completed on beta branch: introduce shared `OperationalStore` Durable Object and route all authenticated SPV session operations through its single named instance; CI tests verify per-UID lease isolation and cross-request serialization.
3. Completed: add authenticated session endpoints to the separate Worker module; the auth-check endpoint remains read-only.
4. Completed in v13 source: the client uses the shared Firebase email/password dialog, Worker role verification, UID authorization, and Session Lease acquisition. The SPV PIN flow and embedded PIN verifier have been removed.
5. Completed in source/tests: server-authoritative Ledger handlers, idempotency, and outbox are implemented inside the shared `OperationalStore`. Live production integration, reconciliation, and real-account acceptance remain separate deployment gates.
6. Audit remaining direct Firebase write paths individually; do not claim they are fenced by the Session Lease unless the write itself is validated at commit time. Run the full CI suite and review the complete diff before deployment approval.
