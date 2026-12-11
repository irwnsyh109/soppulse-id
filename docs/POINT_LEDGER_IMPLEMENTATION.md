# SOPPulse Point Ledger v1 — Implementation Notes

Status: isolated Firebase adapter added and syntax-checked; Pop Quiz wiring and Firebase rules are intentionally not enabled yet.
Branch: `feature/net-points-migration`

## What was added

- `js/point-ledger.js`: standalone Firebase Realtime Database compat adapter exposed as `window.SOPPulsePointLedger`.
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

1. Do not add the script tag or call the adapter in production until the Firebase rules for `soppulse_points_v1` are reviewed and deployed. The current app rules only describe legacy roots.
2. The adapter uses a Realtime Database transaction at the new ledger root so the transaction, idempotency marker, and lookup index commit together. This gives a simple atomic MVP implementation, but serializes concurrent ledger commits at that root. Reassess with a trusted Cloud Function / narrower transactional design before high-volume rollout.
3. The adapter requires a configured `migrationPeriod` and `periodKey`; do not guess the cutover date or activate the period automatically.
4. The adapter refuses commits unless `config/migration.status === 'active'` and `config/migration.activePeriod` matches the transaction's `migrationPeriod`. Configure `cutoverAt` before activation and enforce the cutover timestamp in the next adapter hardening pass.\n5. Pop Quiz must first persist its source session reliably, then commit exactly one ledger transaction using a stable session ID. A failed ledger commit must remain retryable and must not silently mark the source session as fully migrated.
5. Existing Pop Quiz UI currently updates legacy `quizPassCount` / `quizFailCount`, recalculates the legacy 0–500 score, and logs a legacy point delta. The new ledger integration must stop those legacy counters from affecting the *new* balance, while preserving the old data as historical read-only information.
7. The app's existing default quiz rules are +5 for a correct answer and -5 for a wrong answer, but the final new-ledger rubric must read the approved configurable rules. Do not hard-code those amounts in the ledger adapter.
8. Reversal is a new transaction with the exact opposite signed amount. The original transaction is never edited or deleted.
9. Team transactions must never be copied into employee balances. Audit Area remains team-only.
10. SPV appreciation is rejected unless it has a non-empty reason and at least one evidence reference.
11. Client-side authorization checks are not a security boundary. Firebase rules must enforce authenticated admin/SPV permissions and immutable committed records.

## Next implementation sequence

- Add and review Firebase rules for the new root without changing legacy rules.
- Decide the cutover timestamp, business timezone (Jakarta / Asia-Jakarta), and migration period ID.
- Wire Pop Quiz submit to source-session persistence plus idempotent ledger commit, preserving the old score view as legacy history.
- Add a retry/reconciliation state for source sessions whose ledger write failed.
- Test repeated taps, two SPVs submitting the same session, offline/online retry, negative results, and ledger/source disagreement.
- Only after those tests, wire Individual Audit, Area Audit, SPV Appreciation, and net leaderboards.
