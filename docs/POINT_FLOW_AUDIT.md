# SOPPulse Point Flow Audit — Read-only Findings

Branch: `feature/net-points-migration`  
Inspected source: `index.html`  
Source SHA at inspection: `fcd768960838884e89acd06a92f1ef3b73741fce`  
Status: audit note only; no application code changed.

## A. Legacy score calculation and writers

| Function / path | Current behavior | Migration impact |
|---|---|---|
| `scoreBreakdown(emp)` | Base 100 when present and checked in; combines late, area findings, improvements, individual audit, quiz pass/fail, manual adjustment; clamps 0–500 | Must not be reused as the new balance calculation |
| `syncEmp(emp)` | Writes `baseScore/finalScore/liveScore/closingScore` from legacy score | Must remain legacy-only or be safely separated; cannot overwrite new balance |
| `saveEmp(emp)` | Calls `syncEmp`, compares old/new `finalScore`, logs delta, saves whole employee object to local storage and Firebase | High-risk shared write path; preserve unrelated employee fields and prevent ledger state from being overwritten |
| `logPoint(emp,...)` | Writes legacy before/after/delta row under `employees/{id}/pointlog/{TX}`; asynchronous | Keep as legacy history; new ledger needs a distinct path and reliable commit handling |
| `activeScore/getSortedEmployees/renderLeaderboard/renderPodium` | Sort/display legacy score and exclude some attendance statuses | New leaderboard must use ledger period totals and must not filter based on attendance |
| `renderMonthly/monthAggregate` | Reads legacy local-storage aggregate with `days` and `avg`; sorts by average | Keep as legacy archive view; new monthly leaderboard must aggregate ledger transactions by month |
| `closeMonth()` | Closes month and snapshots legacy `scoreBreakdown().score` | Keep legacy snapshot separate; do not use this as a new-period ledger close |
| `resetAllDayData()` | Archives employee state, resets daily fields, attendance, checks, `manualAdj`, and writes whole employee objects | Must be regression-tested; new ledger must remain untouched by daily reset and archive logic |

## B. Event-to-point pathways

### Individual audit
- Function: `saveIndividualAuditDraft()`.
- Requires a reason per changed category.
- Stores current category values in `checks.individualAudit` and an `individualAuditHistory` item (currently capped at 100).
- Recalculates legacy score, writes employee object to Firebase, then writes a legacy pointlog row if finalScore changed.
- Risk: current values are overwritten by later audits; the new system must emit one immutable transaction per assessed criterion/outcome, with stable source IDs and retry protection.

### Area findings
- Function: `addAreaFinding()`.
- Stores a mutable finding object in `checks.areaFindings`; severity currently maps to configured legacy deductions.
- `removeAreaFinding()` physically removes the finding and recalculates score.
- Risk: a removal must not erase a ledger event. New design needs a reversal transaction tied to the original finding transaction. Employee attribution / area-level assignment rule remains unresolved.

### Area improvements
- Function: `addAreaImprovement()`.
- Stores a mutable improvement object and adds legacy +5 through `scoreBreakdown()`.
- `removeAreaImprovement()` physically removes the improvement and recalculates score.
- Risk: same reversal requirement. Confirm that a completed improvement is a valid reward event and whether it is assigned to an individual or area.

### Pop Quiz
- Function: `submitPopQuiz()`.
- Records question, pass count, fail count, points, timestamp, and SPV in `quizSessions`.
- Current calculation is `pass * 5 - fail * 5`; both pass and fail counts also update aggregate counters.
- New agreed direction: correct answers can reward points. Failed answers must not deduct points unless explicitly approved. Create a single idempotent transaction for each quiz session (or well-defined per-answer aggregation), not one write from both counters and session.
- Submission currently saves employee data, then logs legacy score delta. The ledger commit must be part of the success condition.

### Manual correction / appreciation
- Function: `applyPointCorrection()`.
- Sets `emp.manualAdj = adj` (an absolute replacement, not an incremental transaction) and saves through legacy score path.
- Risk: repeated correction overwrites prior adjustment and is not an auditable ledger entry.
- New design should use signed correction transaction with required reason and actor. SPV appreciation should be a distinct source type and permissioned action, not conflated with silent correction.

## C. History and Firebase structure

- Legacy employee records are under `soppulse_v11/employees/{employeeId}`.
- Legacy point history is under `soppulse_v11/employees/{employeeId}/pointlog/{transactionId}`.
- Existing employee objects include legacy score fields and mutable checks arrays.
- New ledger must use a distinct Firebase path under a versioned root, e.g. `soppulse_points_v1/transactions/{transactionId}` plus an employee/period index if needed. Exact schema and rules must be reviewed before implementation.
- Do not rename or clear any existing root.
- The existing `openPointHistory()` UI currently only displays a placeholder message; history UI will need a proper read-only legacy section and a separate new-ledger section.

## D. Critical regression / safety cases

1. Daily reset must not delete or reset new ledger transactions.
2. Month close must not snapshot or rewrite new ledger totals as legacy scores.
3. Repeated click / network retry must not duplicate quiz, audit, appreciation, or correction transactions.
4. Removing an audit finding/improvement must create a reversal, never delete original transaction history.
5. Employee profile writes from old code must not overwrite the new-period ledger.
6. Employee attendance changes must not change new-period balance or ranking eligibility.
7. New leaderboard must include employees with zero or negative balances.
8. Existing inbox, QR, archive, export, roster, auth, and attendance workflows must still pass regression testing.

## E. Decisions required before wiring writes

- Final point values and audit outcome rubric.
- Whether individual audit awards are per criterion, per session, or only selected positive outcomes.
- Area audit ownership / attribution and whether shared-area records can generate individual transactions.
- Confirm failed Pop Quiz answers are neutral (0) rather than negative.
- SPV appreciation limits, required reason/evidence, and role permissions.
- Cutover timestamp and ledger write path / Firebase security rules.

No code or Firebase data was modified during this audit.
