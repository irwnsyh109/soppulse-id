# SOPPulse v0.9 — Point Ledger Migration Plan

Status: implementation plan; no production data or Firebase Rules changed.
Branch: `feature/spv-write-api-phase1`
Depends on: `docs/POINT_LEDGER_API_SPEC.md`

## 1. Source-code findings

The current `index.html` confirms the following behavior:

- `scoreBreakdown(emp)` recomputes the daily score from mutable fields in `emp.checks`: `areaFindings`, `areaImprovements`, `individualAudit`, `quizPassCount`, `quizFailCount`, plus `manualAdj`.
- `syncEmp(emp)` writes the recomputed value into `finalScore`, `liveScore`, and `closingScore`.
- `saveEmp(emp)` serializes and writes the entire employee object to `soppulse_v11/employees/{id}` using `.set()`.
- `saveIndividualAuditDraft()` also writes the entire employee object directly and separately from the generic save path.
- `submitPopQuiz()` changes the quiz counters/session and writes the entire employee object.
- `addAreaFinding()`, `addAreaImprovement()`, and their removal handlers mutate arrays inside `checks`; deleting a finding/improvement can therefore change the recomputed score.
- `individualAuditHistory` and `quizSessions` are bounded arrays (last 100); area finding/improvement arrays are bounded to 100. These are operational UI histories, not a durable append-only transaction ledger.
- `logPoint()` creates a point history record when a score delta is detected, but the score itself is still derived from mutable employee fields. A log is not authoritative merely because it exists.

## 2. Risks to resolve

1. **Mutable source of truth:** editing or deleting a source checklist item can change historical score calculations.
2. **Whole-object overwrite:** concurrent SPV writes to the same employee can overwrite each other's latest state.
3. **Non-atomic score and history:** score projection, point history, and operational log are written through different paths/timing.
4. **Client-generated authority:** actor label, timestamp, reason, category, and score inputs are prepared in the browser.
5. **Duplicate/retry risk:** current UI action IDs do not by themselves prove server-enforced idempotency.
6. **Team rule mismatch:** Audit Area is currently stored under the selected employee; this must be migrated only after canonical team membership and fan-out semantics are agreed.
7. **Correction semantics:** removing an item currently removes its effect by recomputation; ledger mode must instead create a compensating reversal event.

## 3. Target architecture

Use three distinct layers:

### A. Immutable event ledger
Each accepted business action appends a server-validated event. Existing event fields from the API specification remain required. No browser path can edit or delete a committed event.

### B. Daily employee score projection
A compact server-maintained projection stores the current day's net points and version. It is a cache/read model, not the historical source of truth. Daily/monthly leaderboard continues to use net points.

### C. Legacy compatibility adapter
Keep existing UI read contracts during the transition. The adapter maps ledger-derived projection data into the current employee fields so screens can be migrated incrementally. It must not write the old mutable score fields as an independent source of truth after cutover.

## 4. Migration sequence (no destructive rewrite)

1. **Inventory and backup:** export a read-only snapshot of employee records, embedded pointlog, daily logs, audit history, attendance, monthly aggregates, and deployed Rules. Record counts and hashes. Never overwrite the source snapshot.
2. **Historical reconciliation:** calculate the legacy score from existing source fields and compare it with stored `finalScore`, `closingScore`, and pointlog totals. Produce a discrepancy report; do not auto-correct.
3. **Shadow ledger:** create a separate test-only ledger namespace and dual-write only in a non-production Firebase project. Keep legacy scoring visible while comparing ledger-derived totals.
4. **Action-by-action cutover:** migrate Pop Quiz, Individual Audit, Area Plus, Appreciation, and Audit Area separately. For each action, test authorization, validation, idempotency, concurrent writes, and rollback before enabling the next action.
5. **Projection verification:** compare daily net totals and daily/monthly leaderboard order with the legacy view. Investigate every discrepancy before enabling ledger-backed reads.
6. **Read cutover:** change the UI to consume the server projection; leave legacy data read-only for audit/reconciliation.
7. **Retirement:** remove obsolete client score-write code only after all role flows, reports, exports, archives, and recovery tests pass and the owner approves.

## 5. Non-negotiable compatibility constraints

- Keep the SOPPulse identity, roles, and existing navigation.
- Do not remove Inbox, Laporan, archives, export, QR, employee signup, or employee self-service flows as part of this scoring migration.
- Preserve historical records; no bulk deletion or reset.
- Do not change the agreed net-points leaderboard to average/session normalization.
- Do not introduce a minimum score floor; negative net balances remain valid.
- Do not change the configured point values without a separate owner-approved decision.
- Keep the SPV PIN behavior unchanged; PIN is a UI gate, not server authorization.
- Use Asia/Jakarta for the business date.
- No production Rules deployment, service-account setup, paid plan change, database migration, or merge to the default branch without explicit approval.

## 6. Required reconciliation report

For every employee and business date, report:
- legacy computed score;
- stored `finalScore` and `closingScore`;
- sum of available pointlog deltas;
- number of quiz sessions and audit events;
- count of area findings and improvements;
- missing reasons/evidence;
- duplicate transaction IDs;
- any disagreement between the above values.

The report is diagnostic only. A mismatch must be reviewed, not silently resolved by choosing one value.

## 7. Cutover acceptance tests

- Replaying the same action ID never changes the score twice.
- Two SPVs submitting concurrently never lose an accepted transaction.
- Reversing a transaction creates a compensating event and preserves the original event.
- A committed event remains present if its employee projection is rebuilt.
- Rebuilding the projection from events produces the same net balance.
- A user cannot forge the actor, role, reason ownership, timestamp, employee approval, attendance, points, or before/after values.
- Team Audit Area fan-out is deterministic, auditable, and applied exactly once per eligible team member.
- All legacy historical records remain queryable after read cutover.
- Daily and monthly leaderboard totals/order remain consistent with the agreed net-points policy, except for explicitly documented reconciliation differences.

## 8. Immediate next engineering task

Before writing the live endpoint or changing the app's save functions, create a read-only reconciliation utility that accepts a sanitized JSON export and produces discrepancy rows. It must not contain Firebase credentials, connect to production, or write data. This gives us evidence about legacy data quality before migration.
