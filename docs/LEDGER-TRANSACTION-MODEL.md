# Ledger transaction model — test gate

The module `workers/ledger-transaction-model.mjs` is a **reference model used only by Node tests**. It is not imported by `workers/spv-auth.mjs`, is not exposed as an HTTP route, and does not change the deployed application.

## Transaction contract

A caller must execute `applyLedgerTransaction(txn, input, now)` inside one storage transaction that contains the current SPV lease, the idempotency record, employee net balance, and outbox record. The helper deliberately reads the lease from that transaction; checking a lease in a separate request is not sufficient.

The transaction:
1. Validates event identity, employee identity, bounded integer delta, event type, actor UID and session tuple.
2. Enforces retained type constraints: wrong Pop Quiz answer is negative; Audit Area requires team attribution; Audit Individu reward is positive and tied to one audit session; SPV appreciation requires positive points, reason and evidence; manual adjustment requires a reason.
3. Checks the actor-specific active lease session ID, generation and expiry in the same transaction.
4. Returns a duplicate result for an identical event ID/payload, but rejects reuse of an event ID with a different payload.
5. Updates the net balance without flooring at zero and writes an outbox item atomically.

## Production blockers

This model is intentionally not wired to production. Before adoption, the team must:
- Place the lease and ledger keys in the same authoritative Durable Object transaction boundary.
- Review server-authoritative scoring rules for each operation; a caller-supplied delta alone is not proof of a valid score.
- Define durable event retention, pagination, outbox retry/acknowledgement and projection conflict policy for the existing RTDB schema.
- Add migration/reconciliation tooling and test against a non-production Firebase project.
- Keep employee self-signup and employee-owned requests outside the SPV lease flow.

No production RTDB writes, Firebase Rules, Worker routes, secrets, deployment, or existing employee data are changed by this reference model.


## Server-authoritative Pop Quiz contract

A Pop Quiz event is submitted as `type: pop_quiz_session` with stable `eventId`, `employeeId`, `passCount`, `failCount`, and question text. The browser must not send `delta` or point-rule values. The authenticated Worker reads `meta/rules/pts` from RTDB using the caller's Firebase ID token and forwards a normalized rule snapshot to the OperationalStore. The Durable Object validates counts (0–50), derives both components and their net delta, and persists the event atomically with lease fencing, idempotency, balance, and outbox. Zero-net sessions are retained as events without changing the balance.

This contract protects the Ledger event calculation, but does not yet make the employee profile or leaderboard projection authoritative. The current legacy employee write still happens before the Ledger commit; that write path must be moved behind a server-controlled, recoverable projection before production use.


## Outbox handoff status

The production Durable Object now exposes internal `outbox-read` and `outbox-ack` operations. The parent Worker exposes them only at `/internal/ledger/outbox/read` and `/internal/ledger/outbox/ack`, requiring a separately configured `LEDGER_PROJECTOR_TOKEN` secret. Reads return cursor-paginated committed events (maximum 100 rows per call; continue with nextCursor while hasMore is true); acknowledgements are idempotent.

This is only the durable handoff layer. There is **no Firebase RTDB projection worker yet**. Never acknowledge an event before a downstream projector has successfully applied it using an idempotent transaction. The existing employee score, pointlog, daily snapshot, and monthly aggregation fields remain legacy UI sources; do not treat the Ledger balance as the leaderboard source until projection and legacy reconciliation are completed.


## Firebase Ledger event projector

`workers/ledger-projector.mjs` is a separate scheduled Worker configured by `wrangler.ledger-projector.toml` (five-minute cron). It drains the protected outbox, writes each committed event to the isolated server-owned path `soppulse_v11/ledgerProjection/<employeeId>/events/<eventId>`, and acknowledges the outbox row only after the Firebase write succeeds.

Projection writes use Firebase RTDB conditional create (`If-Match: null_etag`). If the event already exists, the projector reads it and compares the complete canonical payload; an exact match is treated as a safe replay, while a mismatch stops processing and is never acknowledged. This covers the crash window after Firebase write but before outbox acknowledgement without duplicating events.

Required Worker configuration:
- Vars: `FIREBASE_DATABASE_URL` (exact RTDB root) and `LEDGER_OUTBOX_API_URL` (SPV auth Worker HTTPS origin).
- Secrets on the projector Worker: `FIREBASE_SERVICE_ACCOUNT_JSON` (dedicated service-account JSON) and `LEDGER_PROJECTOR_TOKEN`.
- The SPV auth Worker must have the same `LEDGER_PROJECTOR_TOKEN` secret.
- Do not reuse the daily-rollover service-account key. Keep the projector credential dedicated and rotate it if exposed.

Example setup (run from the repository root after replacing the Worker URL and database root):
```sh
npx wrangler secret put LEDGER_PROJECTOR_TOKEN --config wrangler.spv-auth.toml
npx wrangler secret put LEDGER_PROJECTOR_TOKEN --config wrangler.ledger-projector.toml
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON --config wrangler.ledger-projector.toml
npx wrangler deploy --config wrangler.spv-auth.toml
npx wrangler deploy --config wrangler.ledger-projector.toml
```

The Firebase Rules reserve `soppulse_v11/ledgerProjection` as admin-readable and client-nonwritable. The projector's service-account access bypasses RTDB client rules; protect and scope that credential carefully. The new projection is an append-only audit mirror, **not yet the leaderboard source of truth**. Existing `employees`, `pointlog`, daily snapshots, and monthly aggregates remain unchanged until historical reconciliation and a separately reviewed UI cutover. Automated tests do not replace a live Firebase/Cloudflare test.


## Individual Audit per-session Ledger event

The SPV client now submits `individual_audit_session` with a stable event ID, the previous four-aspect snapshot, changed aspect values, and a reason for every changed aspect. The Durable Object validates aspect keys and allowed values (`0, -5, -10, -15`), requires reasons, derives the net delta as the sum of each changed value minus its previous value, and stores the employee's latest four-aspect state in the same transaction as the event, balance, and outbox. Positive improvement, negative deterioration, and zero-net sessions are all supported. Replays are idempotent; a new event whose previous snapshot does not match the last committed audit state is rejected.

Existing employees bootstrap their first server-side audit state from the previous snapshot submitted by the authenticated SPV client. This is a migration bridge, not cryptographic proof of historical state; historical baseline reconciliation is still required before leaderboard cutover. Client history records keep `ledgerStatus` and expose a retry action when the event remains pending.

Audit Area remains intentionally unconnected to point transactions: the current application does not expose a verified team ID / membership source, while the agreed rule requires team attribution. Do not infer a team from an employee division or award individual points for a team finding.
