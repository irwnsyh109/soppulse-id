# SOPPulse SPV session and operational-write API design

Status: backend session-lease primitive and authenticated routes implemented on the beta branch; client integration and operational write API remain pending. This document does not deploy a Worker, publish Firebase Rules, change the SPV PIN, or enable production writes.

## Goals and non-negotiable compatibility

- Keep the existing SPV PIN value and PIN verification flow unchanged.
- Keep the existing role/login identity and employee QR sign-up/check-in flow unchanged.
- Preserve offline access as an explicitly limited local/offline mode; a PIN-only session must never be represented as server-verified.
- Require a verified Firebase identity for synchronized SPV/Admin operations.
- Enforce one active SPV session per Firebase UID across devices/tabs.
- Preserve the net-point model: daily and monthly rankings use positive minus negative points; negative totals remain negative; no 0–500 clamp, per-session averaging, or normalization.
- No writes to production Firebase Rules, no production Worker deployment, no ledger activation, and no merge to main as part of this specification.

## Current verified state

- `workers/spv-auth.mjs` verifies Firebase ID-token RS256 signature, project audience/issuer, subject, issue/expiry times, anonymous-provider rejection, UID allowlists, disabled-account state, and revocation via Identity Toolkit `accounts:lookup` / `validSince`.
- `GET /api/spv/auth-check` is read-only. The HTML app does not call this endpoint yet.
- Authenticated `POST /api/spv/session/{claim,heartbeat,check,release}` routes now forward to one shared SQLite-backed `OperationalStore` Durable Object. Lease records remain keyed by verified Firebase UID inside that shared object, so session claims and future ledger commits can share one transaction boundary.
- Lease claims are serialized in the shared Durable Object storage transaction; each replacement increments a per-UID fencing generation. A stale release cannot release a newer lease, and claiming a session for one UID does not revoke another UID. Stale heartbeat/check requests are rejected, and a stale release cannot release a newer lease.
- Route-level tests cover CORS, bearer authentication, UID-bound coordinator selection, request tuple validation, and forwarding. CI passed for commit `1de98e0d727e49a53089a318d79794d51cc0dfbe`.
- The Worker remains undeployed (`workers_dev = false`, no route), and the HTML app does not yet call the lease routes. The legacy per-UID `SpvSessionLease` class/migration remains in source history but is no longer bound by the updated Wrangler config.
- SPV login uses the shared Firebase email/password dialog and requires a registered SPV UID plus a successfully acquired server Session Lease. The SPV display name is collected separately; there is no PIN field, embedded master PIN, or PIN-only fallback.
- Existing Firebase Rules authorize privileged writes through the Admin UID condition. They do not provide a server-enforced cross-device SPV session lease.
- The latest validation run for the current branch head passed. Older failed runs belong to earlier commits and are not the current head result.

## Required architecture

### 1. Separate local PIN gate from online identity

1. Keep PIN verification and the existing PIN hash/configuration untouched.
2. After PIN success, retain local/offline mode behavior, but mark it as `local_only` until Firebase identity and server authorization both succeed.
3. Online SPV mode requires a Firebase ID token from a non-employee account, server verification, and a UID explicitly authorized as SPV or Admin.
4. Do not treat a display name, email typed into a form, localStorage flag, sessionStorage flag, or successful PIN as a server identity.
5. Never send a password or PIN to the Worker. Send only the Firebase ID token in the Authorization bearer header.

### 2. One active session per UID

Implement session ownership in the authenticated operational API, not in localStorage, BroadcastChannel, Firebase client writes, or a non-atomic KV read-then-write.

Session record fields:
- `uid`: verified Firebase UID.
- `sessionId`: cryptographically random opaque identifier generated for this browser session.
- `createdAt`, `lastSeenAt`, `expiresAt`: server timestamps.
- `generation`: monotonically increasing fencing generation.
- `status`: active/revoked.

Required operations:
- `POST /api/spv/session/claim`: verify ID token and account status; atomically replace the current lease for this UID; return the new sessionId and generation. A successful claim on device B invalidates device A.
- `POST /api/spv/session/heartbeat`: extend only when UID, sessionId, generation, and active lease all match.
- `POST /api/spv/session/check`: return active/revoked for the exact session tuple. Fail closed on service errors.
- `POST /api/spv/session/release`: release only the caller's matching lease; an old device must not release a newer device's lease.
- Every operational write must validate the session tuple again at write time. A heartbeat/check alone is insufficient because an old device could race a write after a new claim.

Use a storage operation with atomic compare-and-set semantics (for Firebase RTDB REST, conditional ETag writes with `If-Match`, or an equivalently atomic coordinator). Do not implement a plain GET followed by PUT as a lock. If atomicity cannot be guaranteed, do not enable the single-session feature.

Client behavior:
- Keep a session heartbeat while the SPV app is active and online.
- Check session ownership after reconnect and before every privileged write.
- On a newer-device claim, stop pending writes, detach privileged listeners, clear the server-verified SPV session, sign out the Firebase identity if appropriate, and return to the role landing/local-only state with a clear message.
- Treat network failure as `unknown`, not as proof the session remains valid. Do not queue privileged writes while ownership is unknown.
- Release the lease on normal logout/page lifecycle where possible, but rely on expiry for crashes and force-close.
- Use a bounded lease TTL and heartbeat interval; choose values only after testing mobile background throttling and intermittent connectivity.

### 3. Operational Write API

The current auth-check Worker must remain read-only. Add a separate write API only after session ownership is implemented.

Every request must:
1. Verify Firebase token signature, issuer, audience, expiry, auth time, disabled state, revocation, and role allowlist.
2. Verify the active session tuple and generation for SPV operations.
3. Validate the requested operation, employee UID/ID mapping, date key, allowed point type, reason, evidence metadata, and payload size on the server.
4. Generate or validate a stable event ID; reject a repeated event ID idempotently.
5. Apply the ledger entry and derived employee score in one atomic transaction, or use a recoverable server-side transaction protocol that cannot double-apply points.
6. Return authoritative balance and transaction status. The client must not silently ignore failed writes.

Initial operation boundaries:
- Pop Quiz: server calculates correctness and negative point outcome from a trusted quiz definition; never accept a client-supplied score as authoritative.
- Audit Individu: enforce the agreed per-session reward rule and server-side point limits.
- Audit Area: team-scoped transaction, not an individual reward.
- Apresiasi SPV: require reason and evidence metadata.
- Manual correction: Admin-only, reason required, unique event ID, immutable audit trail.
- Daily/monthly leaderboards: derive from net ledger totals; preserve negative totals and do not use averages or per-session normalization.

### 4. Data integrity and compatibility

- Do not delete or rewrite historic employee, audit, inbox, report, or attendance data during rollout.
- Do not silently convert historical monthly averages into net totals when source daily ledger data is unavailable; retain the legacy/unknown marker.
- Do not change the QR attendance model: approved employee scans SPV QR, signs in with employee ID/password, and receives one idempotent check-in per UID + WIB date.
- Do not reintroduce manual check-in, check-out, shift controls, old +100 attendance rewards, or lateness penalties.
- All date boundaries must use Asia/Jakarta / WIB and server-authoritative time for privileged operations.

## Required tests before any test deployment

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
- Pop Quiz negative scoring, Audit Individu per-session reward, Audit Area team attribution, and SPV appreciation reason/evidence are validated server-side.
- Monthly net totals exclude unverified/legacy-only records according to the existing beta policy.
- Offline retry cannot duplicate attendance or ledger events.

### Rollout gates
1. Unit tests and Firebase Emulator tests pass.
2. Dedicated Firebase test project and dedicated test Worker only.
3. Manual two-device test and WIB midnight rollover test pass.
4. Review Firebase Rules diff and least-privilege service-account permissions.
5. Owner explicitly approves each test deployment and later production deployment.
6. Keep PR draft and do not merge to `main` until explicit approval.

## Immediate next implementation sequence

1. Completed: add session-lease storage and atomic-claim tests in isolation.
2. Completed on beta branch: introduce shared `OperationalStore` Durable Object and route all authenticated SPV session operations through its single named instance; CI tests verify per-UID lease isolation and cross-request serialization.
3. Completed: add authenticated session endpoints to the separate Worker module; the auth-check endpoint remains read-only.
4. Pending: obtain an explicit dedicated test Worker URL/configuration and add client integration behind a disabled-by-default test configuration, retaining PIN-only local mode. Do not point the app at an unconfigured or production endpoint.
5. Pending: add server-authoritative ledger handlers inside the same `OperationalStore` transaction, with server-derived scoring, idempotency and an outbox. No point mutation route exists yet. Direct Firebase client writes must remain blocked from any claim of effective single-session protection until the write path validates the fencing tuple atomically at commit time.
6. Run the full CI suite and review the complete PR diff before requesting deployment approval.
