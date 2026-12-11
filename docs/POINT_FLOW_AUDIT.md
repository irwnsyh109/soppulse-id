# SOPPulse Point Flow Audit — Read-only Findings

Branch: `feature/net-points-migration`  
Inspected source: `index.html`  
Source SHA at inspection: `fcd768960838884e89acd06a92f1ef3b73741fce`  
Status: audit/design documentation only; no application code changed.

## A. Legacy score calculation and writers

| Function / path | Current behavior | Migration impact |
|---|---|---|
| `scoreBreakdown(emp)` | Base 100 when present and checked in; combines late, area findings, improvements, individual audit, quiz pass/fail, manual adjustment; clamps 0–500 | Must not be reused as the new balance calculation |
| `syncEmp(emp)` | Writes `baseScore/finalScore/liveScore/closingScore` from legacy score | Must remain legacy-only; cannot overwrite new ledger |
| `saveEmp(emp)` | Calls `syncEmp`, compares old/new `finalScore`, logs delta, saves whole employee object locally and to Firebase | High-risk shared write path; preserve unrelated employee fields and keep ledger outside employee object |
| `logPoint(emp,...)` | Writes legacy before/after/delta row under `employees/{id}/pointlog/{TX}`; asynchronous | Keep as legacy history; new ledger uses a distinct path |
| `activeScore/getSortedEmployees/renderLeaderboard/renderPodium` | Sort/display legacy score and exclude some attendance statuses | New employee leaderboard must use ledger employee totals and include zero/negative balances regardless of attendance |
| `renderMonthly/monthAggregate` | Reads legacy local-storage aggregate with `days` and `avg`; sorts by average | Keep as legacy archive; new monthly employee leaderboard sums ledger transactions |
| `closeMonth()` | Closes month and snapshots legacy `scoreBreakdown().score` | Keep legacy snapshot separate |
| `resetAllDayData()` | Archives employee state, resets daily fields, attendance, checks, `manualAdj`, and writes whole employee objects | Must not touch the new ledger |

## B. Approved event-to-ledger behavior

### Individual audit — one transaction per session

- Existing function: `saveIndividualAuditDraft()`.
- Current source stores current per-category values and a capped `individualAuditHistory`.
- Approved new rule: aggregate all assessed criterion outcomes into one signed net amount for the completed session and write one employee transaction.
- Criterion details remain in the source audit record for explanation; they do not each create separate ledger rows.
- Use stable session ID and idempotency key. A correction after commit uses reversal + replacement, never mutation.

### Audit Area — team subject

- Existing functions: `addAreaFinding()` and `removeAreaFinding()`.
- Current source stores mutable findings and physical removal recalculates legacy score.
- Approved new rule: area-audit transactions belong to a stable team/area subject, not an individual employee by default.
- Team points do not flow into personal employee balances or employee leaderboard.
- Do not split team points among members until a separate allocation rule is approved.
- Removal/cancellation after a committed event creates a reversal; it does not delete the transaction.

### Area improvement

- Existing functions: `addAreaImprovement()` and `removeAreaImprovement()`.
- Current source stores mutable improvements; removal physically removes the record.
- Design rule: treat an area improvement as team/area subject by default. Use an employee subject only when the event explicitly identifies an individual contributor and is recorded as a distinct individual event.
- Guard against double-counting the same work as both team improvement and individual SPV appreciation.

### Pop Quiz — wrong answers are negative

- Existing function: `submitPopQuiz()`.
- Current source stores quiz session details and currently contributes pass/fail counters to legacy score.
- Approved new rule: one net employee transaction per quiz session: correct count × configured reward minus wrong count × configured penalty.
- Wrong answers are negative. Exact numeric reward and penalty are still pending.
- Do not create duplicate transactions from both quiz counters and quiz session processing.

### SPV appreciation — reason and evidence

- Existing manual adjustment function: `applyPointCorrection()` sets `manualAdj` as an absolute replacement, so it is not a safe append-only appreciation mechanism.
- Appreciation must be a separate positive employee transaction, with mandatory reason and evidence reference.
- Validate SPV authorization and evidence ownership before commit.
- Keep appreciation distinct from manual correction.

## C. Proposed Firebase structure

New root (design proposal only; not created):

```text
soppulse_points_v1/
  config/migration/
  transactions/{transactionId}
  idempotency/{idempotencyKey}
  indexes/employees/{employeeId}/{periodKey}/{transactionId}
  indexes/teams/{teamId}/{periodKey}/{transactionId}
```

- Source-of-truth records live under `transactions`.
- Employee and team indexes are derived lookup aids.
- Each transaction identifies `subjectType` (`employee` or `team`) and `subjectId`.
- Common fields include transaction ID, source type/ID, signed amount, reason, actor, server timestamp, period key, migration period, idempotency key, and status.
- Evidence references, session ID, area/team ID, rubric version, and reversal reference are optional metadata as applicable.
- Legacy employee records remain under `soppulse_v11/employees/{employeeId}`; legacy point history remains under the employee `pointlog`.
- Never rename, clear, or reuse the legacy root.

## D. Critical implementation and regression cases

1. Daily reset, month close, archive, and employee profile updates do not delete or reset ledger records.
2. Legacy `syncEmp()` and `saveEmp()` cannot overwrite ledger state.
3. Repeated submit/network retry produces only one transaction per source event.
4. Concurrent SPV submissions with the same source ID cannot create duplicates.
5. Individual audit session creates one aggregate transaction, not one per criterion.
6. Quiz session creates one net transaction; wrong answers reduce the total.
7. Area audit and area improvement create team transactions only; no silent employee allocation.
8. SPV appreciation is rejected without a reason, evidence, and authorized SPV actor.
9. Reversal creates a new opposite-signed row and preserves the original.
10. Employee leaderboard includes employees with zero/negative balances and ignores attendance status.
11. Team transactions appear only in team/area reporting, not employee totals.
12. Legacy history and all existing Inbox, QR, archive, export, roster, authentication, attendance, and report workflows continue to work.
13. Unauthorized reads/writes are rejected by the final Firebase rules.
14. Aggregated balances reconcile exactly to committed source transactions.

## E. Remaining decisions before enabling point writes

- Numeric point values and detailed individual-audit rubric.
- Numeric Pop Quiz correct-answer reward and wrong-answer penalty.
- Team/area audit and improvement rubric.
- Cutover timestamp and business timezone.
- Firebase security rules, role permissions, and trusted-write architecture.
- Evidence storage policy and limits.
- Whether team leaderboard is in initial scope or team totals are report-only.

No app code, Firebase data, or Firebase security rules were modified during this audit.
