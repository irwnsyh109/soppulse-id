# SOPPulse Net Points Migration — Design Note

Status: approved design, implementation pending  
Target branch: `feature/net-points-migration`  
Default branch: `main` (must remain untouched until beta validation)

## 1. Approved product decisions

- Keep the existing SOPPulse retail-operations product and its existing modules.
- Separate the legacy score period from the new net-points period.
- Preserve legacy scores and history as read-only historical records; do not convert legacy 0–500 scores into new points.
- New point balance starts at 0 for every employee at the migration cutover.
- Daily and monthly leaderboards rank by total net transactions in the selected period.
- Lifetime balance is the sum of valid new-period transactions.
- Negative balances are allowed; no artificial 0 or 500 clamp.
- Attendance, leave, off days, and lack of audit do not add or deduct points.
- Do not use average-per-session ranking or normalize by evaluation-session count.
- Reward sources include qualifying audit results, Pop Quiz correct answers, and documented SPV appreciation. Penalty sources must be explicitly defined; a failed quiz must not be treated as a penalty until approved.
- Proposed point amounts remain configurable/unfinalized until the audit rubric is approved.

## 2. Current-code findings (read-only inspection)

The current `index.html` on `main` is labeled SOPPulse v14.1.

- `scoreBreakdown()` currently uses a base score of 100 for present employees, attendance/late penalties, area findings, improvements, individual audit values, quiz pass/fail counts, and manual adjustment.
- The resulting score is clamped to 0–500.
- `syncEmp()` writes `baseScore`, `finalScore`, `liveScore`, and `closingScore` using that legacy calculation.
- `logPoint()` currently writes a before/after/delta record under each employee's `pointlog`, but only when Firebase is available and writable. It is not a canonical ledger.
- `saveEmp()` calculates changes from the old final score and logs them asynchronously.
- Individual audit values are stored as current per-category values (0, -5, -10, -15) and a capped history array; the save path has its own Firebase write/log flow.
- Pop Quiz currently adds both pass and fail counts to the score calculation; current defaults award +5 for pass and deduct -5 for fail.
- Area findings and area improvements are stored as mutable arrays. Removing an item changes the recalculated score rather than creating an immutable reversal transaction.
- Monthly reporting currently reads a local-storage aggregate containing `days` and `avg`, and sorts by average score.
- Employee status/attendance and month-closing snapshots are coupled to the legacy score.
- Firebase employee data lives below the existing `soppulse_v11/employees` path. Existing paths must not be renamed or cleared during this migration.

## 3. New transaction model

Use an append-only transaction ledger for the new period. Suggested fields:

- `transactionId`: unique immutable ID
- `employeeId`
- `sourceType`: individual_audit, area_audit, area_improvement, pop_quiz, spv_appreciation, correction, reversal
- `sourceId`: originating audit/quiz/appreciation record ID
- `amount`: signed integer; positive or negative
- `reason`: required human-readable explanation
- `createdBy`
- `createdAt`: server-compatible timestamp
- `periodKey`: YYYY-MM
- `migrationPeriod`: new-period identifier
- `reversesTransactionId`: optional original transaction reference

Use a stable idempotency key derived from the source record so a repeated submit/retry cannot create a duplicate point transaction. Corrections and deletions must create reversal/correction entries; do not silently mutate historical ledger rows.

## 4. Period separation

- Add a migration metadata record with a deliberate cutover timestamp and period identifier.
- Keep legacy fields and legacy point logs intact for historical display.
- Store new transactions in a separate new-period ledger path; do not reuse or overwrite the legacy `pointlog` format.
- Initialize new-period balances as zero; do not backfill old final scores, attendance, quiz counts, or manual adjustments.
- Reports must clearly label legacy score history versus new net points.
- Preserve old monthly aggregates for historical viewing; create a separate new monthly report based on ledger transactions.

## 5. Calculation rules

For employee E and period P:

`netPoints(E,P) = sum(valid signed transactions for E within P)`

`lifetimeNewPoints(E) = sum(valid signed transactions for E since cutover)`

A transaction is valid only if it is committed, belongs to the new migration period, and has not been reversed. Daily and monthly rankings use the corresponding period sum. No average, attendance factor, session divisor, or score clamp is applied.

## 6. Migration safety requirements

1. Back up the current source file and document the current Git commit before implementation.
2. Work only on `feature/net-points-migration`; do not commit directly to `main`.
3. Never clear, overwrite, or rename existing Firebase roots or employee records as a migration shortcut.
4. Do not run the existing bulk reset/cleanup flow as part of migration.
5. Preserve authentication, employee roster, Inbox, reports, QR, archives, export, and existing operational workflows.
6. Do not let legacy `syncEmp()` overwrite new-period balances.
7. Use atomic Firebase writes/transactions for ledger insertion and duplicate prevention where supported.
8. If a source event save fails, do not show a successful point award.
9. Keep an audit trail for reversals and manual corrections.
10. Test local persistence, Firebase persistence, retry behavior, and concurrent SPV submissions before release.

## 7. Implementation sequence

1. Capture source SHA and create a protected feature branch.
2. Map all writers/readers of legacy score fields, point logs, audit data, quiz data, monthly aggregates, and employee reset/close-month flows.
3. Implement ledger helpers and period metadata without changing legacy calculations.
4. Add transaction creation to each approved reward/penalty event with idempotency.
5. Add new balance and daily/monthly leaderboard queries.
6. Add a clearly separated new-points history/report view.
7. Run regression tests for existing modules and Firebase multi-device behavior.
8. Validate with synthetic test employees, then beta users; only merge after approval.

## 8. Open decisions before point-writing code

- Final point values and the exact rubric for each audit outcome.
- Whether/how area-audit findings are assigned to an individual employee versus a shared area record.
- Confirmation of which audit-compliant outcomes earn positive points.
- Confirmation that failed Pop Quiz answers do not deduct points.
- Cutover timestamp and whether the new period begins immediately or on a scheduled date.

No production code or Firebase data has been changed by this design note.
