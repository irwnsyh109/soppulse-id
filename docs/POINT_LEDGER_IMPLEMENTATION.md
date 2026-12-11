# SOPPulse Point Ledger v1 — Implementation Notes

Status: Point Ledger adapter and guarded Pop Quiz integration are staged on the feature branch. Production activation remains OFF until the admin-only Firebase rules and migration config are deployed.
Branch: `feature/net-points-migration`

## What was added

- `js/point-ledger.js`: standalone Firebase Realtime Database compat adapter exposed as `window.SOPPulsePointLedger`.\n- `index.html`: loads the adapter, snapshots the approved quiz rubric into each new quiz session, writes a ledger transaction only when the migration config is active, and exposes a retry action for pending sessions.
- Root path: `soppulse_points_v1`; the existing `soppulse_v11` employee and legacy pointlog paths are not changed.
- Append-only transaction records, deterministic idempotency keys, employee/team indexes, signed integer amounts, reversal validation, filtered history, and net-balance calculation.
- The adapter does not initialize Firebase, change app roles, alter legacy scores, or write anything until its `commit()` method is explicitly called by application code.

## API

```js
const ledger = SOPPulsePointLedger.create({ database: firebaseDb });

// Commit one event. Repeat submissions with the same idempotencyKey return
// the existing transaction instead of adding points twice.
const result = await ledger.commit({
  subjectType: 'employee',          // or 'team'
  subjectId: 'EMP001',
  sourceType: 'pop_quiz_session',
  sourceId: 'QUIZ_SESSION_ID',
  sessionId: 'QUIZ_SESSION_ID',
  amount: 5,                         // signed integer; derive from approved rules
  reason: 'Pop Quiz: 1 tepat, 0 gagal',
  createdBy: 'verified-admin-uid',
  periodKey: 'YYYY-MM',
  migrationPeriod: 'new-ledger-period-id',
  idempotencyKey: 'period|pop_quiz_session|QUIZ_SESSION_ID|employee|EMP001',
  metadata: { correctCount: 1, wrongCount: 0, rubricVersion: 'v1' }
});

const history = await ledger.list('employee', 'EMP001', 'YYYY-MM');
const netPoints = await ledger.balance('employee', 'EMP001', 'YYYY-MM');
```

## Important implementation constraints

1. The feature branch now includes a script tag and guarded Pop Quiz call path. It does not write ledger transactions unless `soppulse_points_v1/config/migration` is active and the cutover timestamp permits the session. Deploy and review the updated admin-only Firebase rules before activating the config.
2. The adapter uses a Realtime Database transaction at the new ledger root so the transaction, idempotency marker, and lookup index commit together. This gives a simple atomic MVP implementation, but serializes concurrent ledger commits at that root. The current Firebase rules authorize only verified admin sessions, but root-level transaction writes do not provide strong server-enforced immutability against a malicious admin client. Before company rollout, move ledger writes to a trusted Cloud Function and enforce append-only semantics server-side.
3. The adapter requires a configured `migrationPeriod` and `periodKey`; do not guess the cutover date or activate the period automatically.
4. The adapter refuses commits unless `config/migration.status === 'active'`, `config/migration.activePeriod` matches the transaction's `migrationPeriod`, and `createdAt >= config/migration.cutoverAt`. Do not activate until the business owner approves the exact cutover timestamp and period ID.\n5. Pop Quiz now persists its source session first, then attempts exactly one ledger transaction using the stable quiz session ID. Sessions show ledger status and have a manual retry action. Failed commits remain pending; retry uses the same idempotency key. A zero-net Pop Quiz is still recorded as an audit transaction with amount zero.
5. Existing Pop Quiz UI currently updates legacy `quizPassCount` / `quizFailCount`, recalculates the legacy 0–500 score, and logs a legacy point delta. The new ledger integration must stop those legacy counters from affecting the *new* balance, while preserving the old data as historical read-only information.
7. The app's existing default quiz rules are +5 for a correct answer and -5 for a wrong answer, but the final new-ledger rubric must read the approved configurable rules. Do not hard-code those amounts in the ledger adapter.
8. Reversal is a new transaction with the exact opposite signed amount. The original transaction is never edited or deleted.
9. Team transactions must never be copied into employee balances. Audit Area remains team-only.
10. SPV appreciation is rejected unless it has a non-empty reason and at least one evidence reference.
11. Client-side authorization checks are not a security boundary. Firebase rules must enforce authenticated admin/SPV permissions and immutable committed records.

## Next implementation sequence

- Add and review Firebase rules for the new root without changing legacy rules.
- Decide the cutover timestamp, business timezone (Jakarta / Asia-Jakarta), and migration period ID.
- Complete automated tests for the Pop Quiz source-session + idempotent ledger commit and retry flow.
- Add a retry/reconciliation state for source sessions whose ledger write failed.
- Test repeated taps, two SPVs submitting the same session, offline/online retry, negative results, and ledger/source disagreement.
- Only after those tests, wire Individual Audit, Area Audit, SPV Appreciation, and net leaderboards.


## Pop Quiz integration status

- New quiz sessions carry a stable `id`, a snapshot `ledgerAmount` derived from the approved rules at submit time, and a `ledgerStatus`.
- After the employee source record is written successfully, the app attempts a ledger commit. Legacy score calculation and legacy pointlog remain unchanged.
- The quiz history shows whether the ledger is committed, awaiting activation, pending, or excluded because it predates cutover.
- Pending / awaiting sessions can be retried from the Pop Quiz history. The stable idempotency key prevents a retry from creating a second transaction.
- Net-zero quiz sessions are retained as zero-amount audit transactions; they do not change the balance.

## Firebase activation checklist — manual admin action required

The application does not create or activate this configuration automatically. After reviewing and deploying the updated rules shown in the app's Firebase Rules panel, create this node in Realtime Database:

```json
{
  "soppulse_points_v1": {
    "config": {
      "migration": {
        "status": "inactive",
        "activePeriod": "PENDING-APPROVAL",
        "cutoverAt": 0
      }
    }
  }
}
```

Only after the business owner approves the cutover should an administrator change:
- `status` to `active`
- `activePeriod` to the approved unique period ID
- `cutoverAt` to the approved Unix timestamp in **milliseconds** (Jakarta business date/time)

Do not guess the cutover date. Sessions with timestamps earlier than `cutoverAt` are excluded from the new ledger. The legacy score and history remain intact.

## Verification performed in this change

- All inline JavaScript blocks in `index.html` passed syntax compilation.
- `js/point-ledger.js` passed syntax compilation.
- `tests/point-ledger.test.js` adds runnable Node tests for zero-net quiz recording, duplicate prevention, idempotency payload conflicts, cutover rejection, team-only Audit Area, reversal validation, and net balance. Run with `node tests/point-ledger.test.js`.
- These are code-level checks only. They do not replace testing against the actual Firebase project, deployed security rules, two simultaneous SPV devices, offline retry, or a real browser session.

## Source integrations — feature branch update

- Individual Audit writes one signed `individual_audit_session` transaction per saved audit session. The amount is the sum of new deductions only (negative changes versus the prior aspect values); correcting an old deduction upward never creates positive employee points. A neutral / correction-only zero-net session is retained as an auditable zero transaction. Positive employee points remain exclusive to Pop Quiz.
- Area Audit findings write one `area_audit` transaction with `subjectType: "team"`. Team identity is derived from the normalized division key; the employee selected in the UI is retained only as source context and is not credited/debited individually.
- Area Improvement writes one positive `area_improvement` team transaction (+5 under the current UI rule).
- The source records retain `ledgerStatus`, and, when committed, `ledgerTransactionId`. The source record is persisted before the ledger write; idempotency keys make a later retry safe from duplicate credit/debit.
- Deleting a committed Area Audit / Area Improvement source requires a compensating `reversal` transaction. A source marked pending is blocked from deletion until reconciled. Original ledger transactions are never edited or removed.
- Daily and monthly leaderboard views switch to net ledger balances only when migration is active. Before activation, the existing legacy score view remains available and is labelled as legacy. Monthly CSV export follows the same source selection and uses net points after activation.
- The full ledger snapshot is readable only in a verified admin session under the current rules. Employees do not receive direct Realtime Database read permission; their daily/monthly summary is returned by the UID-bound getMyPointSummary callable.
- SPV Appreciation now has an SPV form requiring category, positive amount, unique event reference, reason, and an HTTP(S) evidence URL. The approved point choices are +3 for ordinary appreciation and +5 to +10 for exceptional appreciation; no daily/monthly cap is imposed. The source record stores SPV identity and timestamp, retries safely, and the adapter requires reason plus at least one evidence reference. Evidence is linked by URL in this iteration; direct file upload is not included.

## Verification update

- Both inline script blocks in `index.html` and `js/point-ledger.js` pass JavaScript syntax compilation after the source integrations.
- The Node test file covers zero-net Pop Quiz, zero-net Individual Audit, duplicate idempotency, payload conflict, cutover rejection, team-only Audit Area, team improvement, reversal validation, and separate employee/team balances.
- The tests were executed in an isolated mock Realtime Database harness in this work session. This is not a live Firebase/browser/two-device test.


## Trusted write boundary — Cloud Function scaffold

- A Node.js 20 callable Cloud Function, `commitPointLedgerTransaction`, now performs ledger writes with the Admin SDK.
- The callable requires Firebase Authentication and checks `soppulse_admins/{auth.uid} === true` on the server. The caller UID, not a client-supplied value, becomes `createdBy`.
- The server rechecks migration activation, period, cutover, source constraints, amount, reason/evidence for SPV appreciation, idempotency, and reversal rules.
- The browser now calls the callable function. It no longer commits transactions directly through the Realtime Database adapter.
- The `soppulse_points_v1` root client write rule is now `false`. Admin SDK writes bypass RTDB client rules; client-side writes are denied. Existing admin read access remains.
- This is a deployment scaffold only. No Firebase project was selected, no npm dependencies were installed in the project environment, no emulator was run, and no Cloud Function was deployed.
- Cloud Functions deployment may require Blaze billing. Do not enable billing or deploy until the owner explicitly approves it and verifies expected cost.
- Employee reads remain closed. Current employee authentication does not yet have a server-trusted UID-to-employee mapping, so opening per-employee ledger reads now would risk exposing other employees' point histories.


## Employee-scoped balance read

- Added callable `getMyPointSummary`. It accepts no employee ID from the client; it derives identity from the authenticated Firebase token email ending in `@karyawan.soppulse.app`.
- The function normalizes the email local-part using the same rule as the existing `emailFor(id)` helper, then requires exactly one matching employee record in `soppulse_v11/employees`.
- It returns only the authenticated employee's net points for today and the current month, with transaction counts. It does not return other employees' transactions or balances.
- The employee profile card now displays the daily and monthly net ledger summary separately from the legacy score. The legacy score remains labelled as historical/legacy and is not silently replaced.
- The mapping is guarded against ambiguous normalized employee IDs. If there is no unique match, the function denies access rather than guessing. It also requires soppulse_members_v11/{auth.uid} to have status: approved and an exact empId match to the resolved employee record; matching an email-shaped ID alone is insufficient.
- Both callables must be deployed together: `commitPointLedgerTransaction` and `getMyPointSummary`. They remain undeployed in this change.


## Employee identity authorization hardening

- getMyPointSummary now verifies both identity layers: normalized Firebase Auth email to a unique employee record, and authenticated UID to an approved soppulse_members_v11/{uid} membership whose empId exactly matches that employee record.
- Pending, missing, or mismatched membership records are denied. The client cannot submit an employee ID to choose whose balance is returned.
- This check follows the app's existing employee approval model. It has been added to the feature branch but has not yet been exercised against Firebase Emulator or a live project.


## Employee identity unit tests

- Added `functions/employee-identity.js` as a pure resolver shared by the callable and Node tests.
- Added `tests/employee-identity.test.js` covering frontend-compatible ID normalization, invalid email domain/local-part, missing or pending membership, mismatched UID membership, and normalized-ID collisions.
- Run both identity and ledger test suites with `npm test` from the functions folder. These checks do not emulate Firebase Authentication, Realtime Database Rules, callable deployment, or concurrent device activity.


## Security and CI verification matrix

The following cases are covered by pure unit checks or are queued for Firebase Emulator integration. Emulator/live-project cases remain unexecuted until the Firebase project configuration and local Emulator setup are available.

| Scenario | Expected result | Verification status |
|---|---|---|
| Approved UID + matching employee ID | Return only that employee's daily/monthly net summary | Identity unit test passes; callable integration pending |
| Missing or pending membership | Deny summary read | Identity unit test passes |
| Approved membership with a different empId | Deny summary read | Identity unit test passes |
| Duplicate normalized employee IDs | Deny summary read | Identity unit test passes |
| Wrong email domain or malformed local-part | Deny summary read | Identity unit test passes |
| Unauthenticated callable request | Deny | Emulator test pending |
| Non-admin ledger write callable | Deny | Emulator test pending |
| Direct client write to ledger root | Deny by RTDB rules | Rules JSON/static inspection passes; Emulator test pending |
| Direct employee read of ledger root | Deny by RTDB rules | Rules JSON/static inspection passes; Emulator test pending |
| Repeated idempotent commit / reversal | No duplicate transaction | Existing mock adapter test suite; callable Emulator test pending |
| Concurrent SPV submissions and offline retry | Exactly one committed transaction per idempotency key | Emulator/two-device test pending |

A GitHub Actions workflow now runs `npm test` on pushes to this feature branch and pull requests targeting main or this branch. CI execution result is pending the next GitHub Actions run.
