# SOPPulse ledger migration and employee projection

> **HISTORICAL DESIGN SNAPSHOT — POLICY SECTIONS SUPERSEDED.** This document records an earlier migration proposal. Its transaction architecture may remain useful as a design reference, but the scoring and attendance statements in older sections must not override current SOPPulse policy. Current policy: no attendance/check-in feature or attendance-based score gate; QR is only an app link; base score starts at 0; Pop Quiz correct = +5 and incorrect = 0; Audit Individu uses validated per-session aspect deltas with a reason for every changed aspect; Audit Area is team-scoped and must not award team points until team identity/membership is verified; rankings use net points without per-session averaging/normalization. Retaining historical attendance records is data preservation only, not an active feature.

Status: architecture gate only. This document does not redirect HTML writes, create a production endpoint, or change Firebase data/rules.

## 1. Decision: one operational transaction authority

The current lease Durable Object is keyed by Firebase UID, while employee balances are shared across SPVs. A per-UID object cannot atomically fence two SPVs that concurrently write the same employee balance. A lease check in one object followed by a ledger write in another object is still a time-of-check/time-of-use race.

For the first controlled rollout, use one store-scoped OperationalStore Durable Object as the transaction authority for a single SOPPulse installation. It owns, in one SQLite transaction boundary:
- SPV lease records indexed by Firebase UID (one active device/session per UID);
- monotonically increasing session generations;
- immutable point events and idempotency keys;
- employee net-point balances;
- a durable projection outbox and delivery attempts.

Every privileged operational mutation must be validated and committed through this object. The existing per-UID lease object must not be treated as sufficient fencing for employee ledger commits. A future multi-store release can shard by immutable store/tenant ID, but must not guess a store ID from a browser-supplied label. The current app's shared RTDB paths are a single-installation namespace, so tenant isolation is a separate prerequisite before multi-company hosting.

## 2. Transaction contract

A ledger mutation is accepted only when one transaction:
1. Authenticates the Firebase ID token and resolves its UID.
2. Confirms the caller's active lease, session ID, generation and expiry from the same OperationalStore storage.
3. Validates role, employee membership, target employee, operation type and server-derived scoring outcome.
4. Derives the point delta on the server. A browser-provided delta is never authoritative.
5. Checks the stable idempotency key. Same key + same canonical payload returns the original result; same key + different payload is a conflict.
6. Appends the immutable event, updates the net balance (negative values allowed), and inserts an outbox item atomically.

Lease claim/revoke and operational ledger commits must use this same object. A generation change therefore fences a stale device at commit, not merely at a prior check.

## 3. Separate operational events from employee projection

The event ledger is the authoritative history for new point mutations. Firebase RTDB remains a compatibility/read projection during migration, not a second authority.

Projection rules:
- Project only explicitly owned fields. Never write a whole employees/{id} object from an outbox worker; that could overwrite profile, attendance, signup, or unrelated concurrent edits.
- Use a transaction or compare-and-set on the narrow projection node, with lastProjectedEventId / sequence metadata to reject older deliveries.
- Projection is idempotent: replaying an acknowledged event cannot apply its delta twice.
- Keep event order per employee. If an older sequence arrives after a newer one, quarantine/retry rather than decrementing the projected balance.
- Outbox delivery is at-least-once. Mark delivered only after Firebase confirms the projection. Retry transient errors with bounded exponential backoff; move repeated permanent failures to a visible dead-letter/quarantine state.
- A projection failure never rolls back a committed ledger event. It raises lag and reconciliation signals.

## 4. Current scoring policy and projection boundaries

The bullets below supersede older scoring assumptions in this proposal. Do not implement historical attendance or quiz-negative rules from archived fixtures.

The legacy data model contains several distinct fields: base score, daily score date, manual adjustment, area and individual audit values, Pop Quiz session totals, daily snapshots, monthly aggregates, and historical attendance/closing fields. These names describe legacy storage and must not be read as confirmation that the old attendance-gated scoring flow is active. Any migration must distinguish retained historical fields from active business rules rather than replacing every score field with one lifetime balance:
- Point events retain their category, reason, actor, source/session reference and effective WIB business date.
- Daily net score is a date-scoped projection of eligible scoring events. Base score starts at 0; attendance is not a scoring input or eligibility gate.
- Monthly leaderboard remains the sum of daily net snapshots for the month, with no average-per-session normalization.
- Audit Individu is a per-session delta derived from validated aspect changes against the previous committed snapshot, with a reason for each changed aspect. Audit Area remains team-scoped; do not post team points until team identity and membership are verified. Pop Quiz correct answers award +5 and incorrect answers award 0. SPV appreciation requires reason and evidence metadata.
- Existing negative balances are valid. Do not clamp them to zero.
- Attendance and QR check-in are retired and are not point-ledger events. QR is only a shareable application URL. Employee profile, signup and employee-owned requests remain separate from the scoring ledger.

## 5. Legacy migration sequence

### Phase A — freeze the schema contract (read-only)
- Capture representative, redacted fixtures for employee records, pointlog entries, quiz sessions, audit histories, daily snapshots, monthly aggregates, appeals and attendance.
- Document which fields are authoritative inputs versus derived display fields.
- Record existing pointlog IDs and timestamps. Do not invent historical reasons, actors or events when source data is absent.
- Verify WIB date boundaries and rollover behavior against fixtures.

### Phase B — deterministic import in a test project
- Import historical pointlog entries using a deterministic key derived from the original stable source ID and employee ID.
- Where no stable source ID exists, use a documented canonical fingerprint of employee, category, timestamp, delta and source reference; detect collisions and quarantine ambiguous rows rather than silently merging them.
- Store imported events as legacy_import provenance, retaining original payload and source path.
- Rebuild balances and daily/monthly projections in a disposable Firebase project. Never run import against production by default.

### Phase C — shadow comparison
- Continue current app writes unchanged.
- Compute ledger-derived daily/monthly totals in shadow mode and compare them with existing scoreBreakdown(), daily snapshots and monthly aggregates.
- Produce per-employee/per-date discrepancy reports with source event references.
- No automatic correction: every mismatch must be explained and signed off before cutover.

### Phase D — controlled cutover
- Redirect one operation type at a time to the OperationalStore endpoint only after server-side scoring and authorization tests exist.
- During a short, explicit maintenance window, prevent legacy and new writers from racing on the same score fields.
- Enable the new read projection only after shadow totals reconcile within an approved tolerance (target: exact equality for all explainable records).
- Keep a rollback switch that restores the old read path without deleting ledger events. Do not resume legacy score writes after new ledger events are accepted unless a reconciliation procedure accounts for both sources.

### Phase E — retire legacy score writes
- Remove obsolete write paths only after every operation type is migrated, reconciliation is complete, and a tested restore exists.
- Retain the legacy source snapshot and import manifest for auditability. Do not delete historic employee records as part of migration.

## 6. Reconciliation and operations

A scheduled reconciliation should compare, by employee and WIB date:
- ledger event sum;
- OperationalStore net balance;
- Firebase projected net balance and last projected sequence;
- daily score projection;
- stored daily snapshot;
- monthly aggregate.

Reports must distinguish missing event, duplicate source, projection lag, invalid legacy data, and legitimate business-rule differences. Repairs are append-only correction events with actor, reason and evidence; never edit or delete an immutable ledger event to make totals match.

Operational metrics: oldest pending outbox age, pending/dead-letter counts, projection retries, lease conflicts, rejected stale generations, and reconciliation discrepancies. Alerting/automation must not require a paid plan or create billing without approval.

## 7. Required gates before production

- Server-authoritative scoring for every operation, including Pop Quiz, Audit Individu, Audit Area, appreciation, correction and rollover.
- Same-object atomic lease fencing and ledger commit, tested under concurrent claims and concurrent writes to the same employee.
- Narrow, idempotent RTDB projector with retry, ordering, dead-letter and recovery tests.
- Fixture-based migration and exact daily/monthly reconciliation in a non-production Firebase project.
- Security review of token, role, employee mapping, QR, signup, admin actions and CORS.
- Explicit approval before production Firebase rules/data changes, Worker deployment, cutover, or deletion of any legacy code/data.

## 8. Explicit exclusions

This design does not change the SPV PIN, production Firebase Rules, current employee data, existing public app, or deployment. It does not authorize paid Cloudflare/Firebase services. Employee self-signup and employee-owned requests remain separate from the SPV lease; they still require their own UID/member validation.
