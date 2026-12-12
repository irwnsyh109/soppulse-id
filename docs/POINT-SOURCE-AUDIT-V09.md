# SOPPulse Point-Source Audit (v0.9)

Branch: `security-hardening-v0.9`
Scope: read-only inspection of the current `index.html` scoring and mutation paths. This document does not change scoring behavior or production data.

## Confirmed score calculation

The current `scoreBreakdown(emp)` computes the active score from:

- Area findings: severity maps to configured `dirtyLight`, `dirtyMedium`, or `dirtyHeavy` values.
- Area improvements: count multiplied by `remedial`.
- Individual audit: sum of the four current values in `checks.individualAudit`.
- Pop Quiz: cumulative `quizPassCount * quizPass + quizFailCount * quizFail`.
- Manual adjustment: rounded `emp.manualAdj`.

The default rules are -5 / -10 / -15 for area findings, +5 for area improvements, +5 for a correct quiz answer, and -5 for an incorrect answer. The score is forced to zero while the employee is not checked in for the effective date. The base score is currently zero.

This confirms the current app is a derived-balance model, not yet an authoritative event-ledger model. Any migration must preserve the date/attendance gate and the configured rule values, not merely sum all historic events.

## Mutation paths and observed risks

| Source | Current mutation | Persistence behavior | Migration concern |
|---|---|---|---|
| Pop Quiz | Increments cumulative pass/fail counters; creates a quiz session with its own ID; locks the quiz | Writes the complete employee object to RTDB | The session ID is also used as point-log transaction ID, which is a useful idempotency key. Server must validate counts, question, lock state, and attendance before deriving points. |
| Audit Individu | Replaces the current four aspect values (each clamped from 0 to -15 in steps of 5); appends a history entry with an audit session ID | Writes the complete employee object to RTDB | Score uses the current aspect values, not the sum of audit history. Do not automatically aggregate historical sessions; that would change current scoring semantics. The product decision says individual-audit reward is per-session, so this discrepancy requires an explicit reconciliation decision before ledger cutover. |
| Audit Area finding | Appends a finding with a generated `AREA` ID and severity | Calls `saveEmp`, which writes the complete employee object | `pointMeta.txId` is generated separately from the finding ID. A retried UI action can append a second finding; the point-log ID is not the finding's stable ID. |
| Area improvement | Appends a `FIX` record; current score gives + configured remedial points per record | Calls `saveEmp` | Point-log transaction ID is generated separately from the improvement ID. Duplicate submission can duplicate the improvement and reward. |
| Remove area finding/improvement | Removes the matching record from the arrays | Calls `saveEmp` and recalculates derived score | This is a reversal by state mutation, not an immutable compensating ledger event. Preserve the ability to correct/remove records, but represent correction explicitly in a future ledger. |
| Manual adjustment | Stored in `emp.manualAdj` and included in derived score | Employee object write path | Need exact UI authorization and reason/evidence requirements mapped before server-side command is enabled. |

## Important implementation details

1. `saveEmp` runs `syncEmp`, calculates the new score, and calls `logPoint` only when a finite previous score differs from the recalculated score.
2. `logPoint` stores an entry under `emp.pointlog[txId]` with before, after, delta, category, reason, and actor. It is persisted locally by `logPoint`; the subsequent employee-object write generally carries the updated pointlog.
3. The generic `saveEmp` path is fire-and-forget for Firebase persistence. Pop Quiz and Individual Audit use explicit awaited writes and rollback local state on failure. This difference matters for UI success messaging and retry design.
4. Audit Individu history stores each session's values and reasons, but the current balance uses only the latest values in the four aspect slots. This must be resolved deliberately against the agreed per-session reward policy; do not silently change it during security work.
5. The app's point log is not yet a server-authoritative ledger. A client can currently submit a complete employee object through direct Firebase writes; the new Durable Object session lease does not fence those existing direct writes.

## Safe next migration sequence

1. Capture representative fixtures for each source, including checked-in and not-checked-in employees, rule overrides, negative balances, removals, and duplicate/retry cases.
2. Decide and document the Individual Audit policy mismatch (latest-aspect replacement versus per-session accumulation) before importing any historic values.
3. Give every create action a stable event ID equal to the source record/session ID; never generate a second unrelated ID for the point event.
4. Implement server commands that accept source facts, not a client-supplied point delta. Derive points on the server using the validated rule snapshot and attendance/day state.
5. In one OperationalStore transaction, verify the current UID lease generation, enforce idempotency, record the event, update the derived balance, and enqueue an outbox projection.
6. Project only the required employee fields to RTDB using ordered, retry-safe updates. Do not overwrite the entire employee record from the client.
7. Shadow-compare old and new scores across fixtures before any controlled cutover.

## Explicitly not changed

- No point values, score formulas, leaderboard semantics, PIN, employee records, Firebase Rules, or production data.
- No HTML direct-write path has been redirected yet.
- No Worker deployment, Firebase migration, PR merge, or production cutover has occurred.
