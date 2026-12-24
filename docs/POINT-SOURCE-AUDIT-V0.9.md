# SOPPulse Point Source Audit — v0.9

> **HISTORICAL READ-ONLY AUDIT — NOT CURRENT POLICY OR CURRENT MAIN STATUS.** This audit describes an older branch/source snapshot. Its references to attendance gating, QR check-in, negative Pop Quiz answers, employee-scoped Audit Area scoring, and legacy score formulas are superseded. Current policy: attendance is retired and does not gate scoring; QR is only an app link; base score is 0; Pop Quiz correct = +5 and incorrect = 0; Audit Individu uses validated per-session aspect deltas with a reason for each changed aspect; Audit Area is team-scoped and team points remain disabled until team identity/membership is verified. Keep this file only as historical evidence; do not implement its old rules.

Branch: `security-hardening-v0.9`  
Scope: read-only audit of the current `index.html` scoring and write paths.  
Safety: this document does not change application behavior, Firebase data, rules, PINs, or deployed services.

## Executive result

The current app computes a daily net score from employee profile fields and writes whole employee objects to Realtime Database. This is not yet a server-authoritative ledger. Several current data shapes also do not match the previously agreed transaction semantics, so a blind migration would preserve incorrect behavior.

## Current score formula observed

In `scoreBreakdown(emp)`:

- Base score is currently `0`.
- Audit Area delta is the sum of each `checks.areaFindings` severity, using configured light/medium/heavy deductions.
- Area improvement delta is the number of `checks.areaImprovements` multiplied by configured `remedial` points.
- Individual audit delta is the sum of the four current values in `checks.individualAudit`.
- Pop Quiz delta is `quizPassCount * rules.quizPass + quizFailCount * rules.quizFail`.
- Manual adjustment is the current absolute `emp.manualAdj`.
- The computed delta is set to zero unless the employee is checked in for the effective WIB date.
- Daily/monthly ranking uses net points; this migration must not introduce averages or per-session normalization.

The formula reads current profile state, not a canonical immutable event ledger.

## Source-by-source findings

### 1. Audit Area

Current implementation:
- `addAreaFinding()` appends a finding to the selected employee's `checks.areaFindings`.
- `scoreBreakdown()` adds its severity deduction to that same employee's score.
- `removeAreaFinding()` removes the finding from that employee object; the resulting score change is inferred from the before/after profile save.
- Finding IDs and point-log transaction IDs are currently generated separately.

Mismatch:
- Agreed policy says Audit Area is team-scoped. Current persistence and score calculation are employee-scoped. Do not migrate this shape as-is into the final team ledger.

Migration requirement:
- Introduce a stable team/area identity and a team-scoped event record. Derive team impact from that record and project any employee-facing display separately.
- Do not invent team membership or retroactively reassign historical findings without an explicit migration mapping.
- Removal/correction must be an auditable reversal or correction event, not silent deletion of historical ledger history.

### 2. Area improvement

Current implementation:
- `addAreaImprovement()` appends an item to the selected employee's `checks.areaImprovements`.
- The score formula multiplies the count by configured `rules.pts.remedial`.
- The UI copy currently describes the action as +5, while the formula uses the configurable rule.
- `removeAreaImprovement()` removes the item and lets the profile recomputation change the score.

Migration requirement:
- Store a unique event ID, target area/team, actor, timestamp, reason/evidence, and server-derived configured delta.
- Treat a removal as a reversal/correction linked to the original event.
- Preserve the current configurable rule until an approved scoring-policy change says otherwise.

### 3. Individual audit

Current implementation:
- Four current aspect values are stored: grooming, uniform, hygiene, posture.
- Each aspect is clamped to -15..0 in steps of 5.
- `saveIndividualAuditDraft()` records changed values and reasons in `individualAuditHistory` with a unique session ID.
- `scoreBreakdown()` sums only the four current aspect values; it does not sum the history records.

Mismatch:
- The agreed policy is per-session. The existing history is event-like, but the score is calculated from the latest aspect snapshot. A direct event-ledger migration would change balances unless the intended per-session scoring rule is explicitly reconciled with legacy values.

Migration requirement:
- Keep the audit session immutable, with changed aspects, reasons, actor, employee, timestamp, and server-calculated result.
- Define how a new session affects the daily net score without silently counting old snapshot values again.
- Preserve historic sessions; do not rebuild old balances from the last four aspect values alone.

### 4. Pop Quiz

Current implementation:
- `submitPopQuiz()` creates a unique quiz session ID, locks that quiz session, and increments aggregate pass/fail counters.
- The stored session's `points` is calculated with hard-coded `pass * 5 - fail * 5`.
- The score formula instead uses configurable `rules.pts.quizPass` and `rules.pts.quizFail`.
- The agreed rule says wrong answers are negative.

Mismatch:
- Session display/history can disagree with the actual score whenever admin-configured quiz values are not +5/-5.

Migration requirement:
- The server must load the authorized scoring rule at commit time and calculate both pass and fail deltas from that rule.
- Never accept a client-supplied points/delta as authoritative.
- Preserve wrong-answer negative semantics.

### 5. Manual point correction

Current implementation:
- `applyPointCorrection()` replaces `emp.manualAdj` with the submitted absolute value.
- A reason is captured in the point log metadata, but the underlying field is still a mutable snapshot.
- The score formula includes the current `manualAdj` value.

Migration requirement:
- Represent each correction as an immutable signed adjustment event with required reason and actor.
- Derive the balance from committed events; a correction must not overwrite previous corrections.
- Define a controlled migration of the existing current `manualAdj` value as one opening adjustment, preserving its net effect.

### 6. Point history and persistence

Current implementation:
- `logPoint()` stores before/after/delta/category/reason/by in `emp.pointlog`.
- `saveEmp()` recomputes the score, appends a point log when the score changes, then writes the entire employee object to `P_EMP/{id}`.
- `submitPopQuiz()` and `saveIndividualAuditDraft()` also write the entire employee object directly.
- Local cache writes and Firebase writes are separate from the Durable Object session lease.

Risks:
- A client-side lease check followed by a direct Firebase write is not atomic fencing.
- Whole-profile writes can overwrite concurrent changes.
- A before/after point log is a derived audit trail, not a source-of-truth event ledger.
- Existing point-log idempotency is local to the profile object and is not an atomic server-side event/balance/outbox transaction.

Migration requirement:
- One server transaction must validate the current actor lease, validate the event's domain data, derive the delta from trusted rules/state, enforce event-ID idempotency, and commit event + balance + outbox together.
- The Firebase projection must be narrow, ordered, idempotent, and must not overwrite whole employee profiles.
- Do not expose a generic endpoint that accepts arbitrary client-provided deltas.

### 7. Daily rollover

Current implementation:
- `maybeRolloverDay()` acquires a Firebase metadata rollover lock, reads employees and attendance, updates employee records and metadata, and resets daily checks/adjustment fields for the next date.
- It preserves individual audit history and quiz session history while daily counters/current checks are reset.

Migration requirement:
- Preserve the existing WIB day boundary and net daily/monthly leaderboard behavior.
- Capture a deterministic closing snapshot before resetting daily state.
- Rollover must be idempotent and coordinated with ledger events so a late event cannot be silently posted into the wrong day.
- Do not deploy a replacement rollover path until shadow comparison proves the same closing balances.

## Required implementation order

1. Freeze representative fixtures from existing employee records, point logs, attendance, rules, and daily snapshots (with secrets and personal identifiers excluded from test fixtures).
2. Write explicit domain decisions for team identity, individual audit session delta, legacy manual adjustment conversion, and removal/reversal behavior.
3. Add server-side event validators and scoring functions with tests against those fixtures.
4. Commit lease fence + idempotency + event + balance + outbox in the same OperationalStore transaction.
5. Shadow-compute balances and compare against the current app without changing Firebase production data.
6. Only after approval, route each privileged HTML action through the Worker and retire direct privileged profile writes.
7. Migrate/project historical data with a reversible, documented cutover.

## Explicitly not done

- No scoring values or formulas changed in the running app.
- No Firebase production writes, rules changes, data deletion, or account changes.
- No Worker deployment or production routing.
- No PR merge.
