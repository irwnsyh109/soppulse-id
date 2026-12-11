# SOPPulse Net Points Migration — Implementation Design

Status: business rules approved; implementation design pending code review  
Target branch: `feature/net-points-migration`  
Default branch: `main` (must remain untouched until beta validation)

## 1. Approved product decisions

- Keep SOPPulse as a retail-operations application; preserve its existing modules and identity.
- Separate legacy score history from the new net-points period.
- Preserve legacy scores and point logs as historical, read-only records. Do not convert legacy 0–500 scores into new points.
- Every employee starts the new ledger at 0 at the agreed cutover.
- Daily and monthly employee leaderboards rank by total net employee points in the selected period.
- Lifetime new balance is the sum of valid employee-ledger transactions since cutover.
- Negative balances are allowed; do not clamp to 0 or 500.
- Attendance, leave, off days, and not being audited do not add or deduct points.
- Do not use average-per-session ranking or evaluation-session normalization.
- Reward cap remains open-ended when reason and evidence are valid; do not introduce an arbitrary cap.
- Final point amounts and exact audit rubric are still pending approval.

### 1.1 Explicitly approved event rules

| Event | Approved rule | Ledger treatment |
|---|---|---|
| Pop Quiz | Correct answers reward; wrong answers are negative | One net transaction per submitted quiz session, calculated from correct-answer rewards minus wrong-answer penalties |
| Audit Area | Team-based | Record points against a team/area subject, not an individual employee by default |
| Audit Individu | Reward per session | One aggregate net transaction per completed individual audit session, not one transaction per criterion |
| SPV appreciation | Reason and evidence required | Separate positive employee transaction with mandatory reason and evidence reference |

Important: numeric reward/penalty values are not finalized by these decisions. Keep them in configurable rules and do not invent final values in code.

## 2. Current-code findings (read-only inspection)

The inspected `index.html` is labeled SOPPulse v14.1.

- `scoreBreakdown()` uses a legacy base score, attendance/late penalties, area findings, improvements, individual audit values, quiz pass/fail counts, and manual adjustment; the result is clamped to 0–500.
- `syncEmp()` writes legacy `baseScore/finalScore/liveScore/closingScore`.
- `logPoint()` writes before/after/delta rows under the legacy employee `pointlog`; this is not a canonical append-only ledger.
- `saveEmp()` recalculates legacy score and writes the employee object locally and to Firebase.
- Individual audit currently stores mutable per-category values and a capped history array.
- Pop Quiz currently contributes pass/fail counters to the legacy score.
- Area findings and improvements are mutable arrays; removal physically removes the source item.
- Monthly reporting currently reads legacy local-storage aggregates and sorts by average score.
- Employee status/attendance and month-close snapshots are coupled to legacy score.
- Existing Firebase employee data lives below `soppulse_v11/employees`. Do not rename, clear, or reuse this root for the new ledger.

## 3. Ledger architecture

### 3.1 Separate Firebase root

Proposed root (not yet created in Firebase):

```text
soppulse_points_v1/
  config/
    migration/
      activePeriod
      cutoverAt
      schemaVersion
      status
  transactions/
    {transactionId}/
  idempotency/
    {idempotencyKey}/
  indexes/
    employees/{employeeId}/{periodKey}/{transactionId}
    teams/{teamId}/{periodKey}/{transactionId}
```

Keep source-of-truth transaction records under `transactions`. Index entries are lookup accelerators only and must be rebuildable from transactions. Do not treat a cached balance as the authoritative record.

### 3.2 Transaction record

Required common fields:

- `transactionId`: immutable unique identifier.
- `subjectType`: `employee` or `team`.
- `subjectId`: employee ID or stable team/area ID.
- `sourceType`: `individual_audit_session`, `area_audit`, `area_improvement`, `pop_quiz_session`, `spv_appreciation`, `manual_correction`, or `reversal`.
- `sourceId`: stable ID of the originating source event.
- `amount`: signed integer; positive or negative.
- `reason`: human-readable explanation.
- `createdBy`: authenticated actor ID.
- `createdAt`: server timestamp.
- `periodKey`: period key such as YYYY-MM, derived from server event time.
- `migrationPeriod`: active new-ledger period identifier.
- `idempotencyKey`: stable key preventing duplicate writes for the same event.
- `status`: committed transaction state; do not count pending/failed writes.

Optional fields:

- `evidenceRefs`: array of evidence storage references (never embed large image data in the transaction).
- `teamId` / `areaId`: context when relevant.
- `sessionId`: originating audit or quiz session.
- `reversesTransactionId`: original transaction being reversed.
- `metadata`: small structured context such as rubric version and count totals.

For team transactions, `subjectType=team` and `subjectId=teamId`; do not duplicate the same amount into each employee's personal balance. For employee transactions, use `subjectType=employee`.

### 3.3 Idempotency and atomicity

- Derive one deterministic idempotency key per source event and ledger purpose, e.g. `period|sourceType|sourceId|subjectType|subjectId`.
- A retry with the same key must return the existing committed transaction, not create another one.
- Create transaction, idempotency marker, and relevant index entries atomically where Firebase capabilities and security rules permit.
- If atomic multi-location writes cannot enforce uniqueness safely under concurrent SPV submissions, use a Firebase transaction or trusted backend function. Do not rely on a client-side pre-check alone.
- A source event must not display a successful points result until the ledger write is confirmed.
- A failed ledger write must be safely retryable without duplicating either the source event or the points.

## 4. Event-to-ledger rules

### 4.1 Individual audit — per session

- Each completed audit session has a stable `sessionId`.
- Calculate the session's net award/penalty from all approved criteria and outcomes.
- Write exactly one employee transaction for the session's aggregate net amount.
- Preserve criterion-level details in the audit source record for explanation, but do not create separate ledger transactions for each criterion.
- If the session is edited after commit, do not mutate the original transaction. Create a reversal and a replacement transaction linked to the original, with an audit reason and actor.
- A repeated submit for the same session must be idempotent.

### 4.2 Audit Area — team-based

- Each area audit event must identify a stable team/area subject.
- Record the area audit result against the team/area ledger, not an individual employee ledger.
- Do not split, equally distribute, or otherwise allocate team points to employees without a separate explicit product decision.
- Team totals may be displayed in a team/area report. They must not silently affect the employee leaderboard or employee lifetime balance.
- If a team changes membership, historical team transactions remain attached to the team that was assessed at event time.
- Any later employee attribution requires a separately approved allocation workflow with traceable transactions; it must not rewrite the original team transaction.

### 4.3 Area improvement

- Treat an improvement linked to an area audit as a team/area event unless it is explicitly recorded as an individual contribution with a verified employee subject.
- Use a stable source ID and the same idempotency/reversal rules.
- Do not award the same incident twice through both an area reward and an individual appreciation unless the records explain distinct contributions and are independently justified.

### 4.4 Pop Quiz — negative for wrong answers

- A submitted quiz session produces one net transaction for the employee.
- Formula: `(correctCount × approvedCorrectReward) - (wrongCount × approvedWrongPenalty)`.
- Wrong answers produce a negative amount; they are not neutral.
- The exact reward and penalty values remain configurable and unapproved until the scoring rubric is finalized.
- Store the quiz session's counts, quiz ID, SPV actor, and rubric version in the source record/metadata.
- Avoid also applying legacy pass/fail counters as a second new-ledger write.

### 4.5 SPV appreciation — reason and evidence required

- Appreciation creates a positive employee transaction with a mandatory non-empty reason and at least one valid evidence reference.
- Evidence should be uploaded to the configured evidence storage; store only its reference, file type, size, and relevant metadata in the ledger.
- Validate the actor's SPV permission before writing.
- Keep the amount, reason, evidence reference, actor, timestamp, and employee subject visible in history.
- No arbitrary numeric cap is introduced by this design; validity depends on a clear reason and supporting evidence.

### 4.6 Corrections and reversals

- Never edit or delete a committed transaction to correct history.
- A reversal is a new transaction with the exact opposite amount and `reversesTransactionId` pointing to the original.
- A replacement/correction is a separate transaction with its own source ID and reason.
- Restrict manual corrections to authorized roles and require a reason; evidence requirements can be made mandatory by the final permission policy.
- Prevent reversing the same transaction more than once.

## 5. Balance and leaderboard calculation

Employee balance for employee E and period P:

`employeeNet(E,P) = sum(committed employee transactions for E in P)`

Team balance for team T and period P:

`teamNet(T,P) = sum(committed team transactions for T in P)`

Lifetime employee balance:

`employeeLifetimeNet(E) = sum(committed employee transactions for E since cutover)`

- Daily leaderboard: sum employee transactions for the selected local business date.
- Monthly leaderboard: sum employee transactions for the selected `periodKey`.
- Team/area totals are reported separately.
- Include employees with zero and negative balances; do not filter by attendance.
- Do not add team transactions to employee totals.
- Reversed transactions net to zero through their paired reversal; preserve both records in history.
- Use server timestamps and one explicitly configured business timezone for date boundaries. Confirm timezone/cutover policy before implementation.
- Indexes and cached aggregates are derived data and must be reconcilable against the transaction source of truth.

## 6. Period separation and legacy compatibility

- Add migration metadata with a deliberate cutover timestamp and unique period ID.
- Keep legacy employee fields and legacy point logs intact for historical display.
- Store new transactions only under the separate new root; do not reuse the legacy `pointlog` format.
- Start new employee balances at zero; do not backfill old scores, attendance, quiz counters, or manual adjustments.
- Keep old monthly aggregates as legacy history and create separate ledger-based monthly reporting.
- Legacy `syncEmp()` and `saveEmp()` must not overwrite or reset the new ledger.
- Daily reset, month close, archive, employee profile updates, and roster changes must never delete or mutate ledger transactions.

## 7. Security and permissions design

Before enabling writes, review the actual Firebase Realtime Database rules and authentication model.

- Deny public writes to ledger paths.
- Only authenticated, authorized SPV/admin actors may create eligible source events and transactions.
- Employee clients may read only the records allowed by the final product permission matrix; they must not self-award or edit transactions.
- Transactions are immutable after commit. Security rules must reject update/delete attempts except through a controlled reversal workflow that creates a new record.
- Validate required fields, signed integer amount, allowed source types, subject type/ID, active period, actor identity, and evidence requirements.
- Ensure team transactions cannot be written as employee transactions by changing a client-supplied subject field.
- Do not put service-account secrets or privileged credentials in client-side HTML.
- Prefer trusted backend validation for high-impact writes if client-side rules cannot reliably enforce idempotency, actor authorization, or evidence ownership.
- Do not change Firebase rules or data as part of this documentation step.

## 8. Implementation stages

1. Re-fetch current branch head and source file; verify source SHA before code edits.
2. Inspect Firebase rules, authentication/role checks, evidence storage, and every source event writer.
3. Implement isolated ledger helpers, config reading, deterministic idempotency, and read-only balance aggregation.
4. Add event adapters in this order: individual audit session, quiz session, area/team audit, area improvement, SPV appreciation, correction/reversal.
5. Add separate employee and team histories and daily/monthly summaries.
6. Keep legacy score paths working and visually label legacy score vs new net points.
7. Run syntax checks, unit tests, synthetic multi-employee tests, duplicate/retry/concurrency tests, permission tests, and full operational regression tests.
8. Test on a non-production Firebase project or isolated test namespace before any production write.
9. Obtain explicit approval before merge to `main`, Firebase rule changes, production data writes, or deployment.

## 9. Decisions still required before point-writing implementation

- Exact point values and rubric for each individual-audit outcome.
- Exact correct-answer reward and wrong-answer penalty for Pop Quiz.
- Exact team/area scoring rubric, including area findings and improvements.
- Cutover timestamp, business timezone, and period identifier.
- Final role/permission matrix and Firebase security-rule strategy.
- Evidence storage provider/path, allowed formats, maximum size, retention, and access rules.
- Whether a dedicated team leaderboard is wanted in the first release or team totals should initially appear only in reports.

No application code, Firebase data, or Firebase security rules have been changed by this design document.
