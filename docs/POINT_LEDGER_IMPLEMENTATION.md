# SOPPulse Point Ledger v1 — Implementation Notes

Status: Point Ledger adapter and guarded Pop Quiz integration are staged on the feature branch. Production activation remains OFF until the admin-only Firebase rules and migration config are deployed.
Branch: `feature/net-points-migration`

## What was added

- `js/point-ledger.js`: standalone Firebase Realtime Database compat adapter exposed as `window.SOPPulsePointLedger`.
- `index.html`: loads the adapter, snapshots the approved quiz rubric into each new quiz session, writes a ledger transaction only when the migration config is active, and exposes a retry action for pending sessions.
- Root path: `soppulse_points_v1`; the existing `soppulse_v11` employee and legacy pointlog paths are not changed.
- Append-only transaction records, deterministic idempotency keys, employee/team indexes, signed integer amounts, reversal validation, filtered history, and net-balance calculation.
- The adapter does not initialize Firebase, change app roles, alter legacy scores, or write anything until its `commit()` method is explicitly called by application code.

## API

```js
const ledger = SOPPulsePointLedger.create({ database: firebaseDb });

const result = await ledger.commit({
  subjectType: 'employee',
  subjectId: 'EMP001',
  sourceType: 'pop_quiz_session',
  sourceId: 'QUIZ_SESSION_ID',
  sessionId: 'QUIZ_SESSION_ID',
  amount: 5,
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

1. Ledger writes are performed by the trusted callable Cloud Function, not by the browser adapter.
2. The callable requires Firebase Authentication. Admin UIDs are read from `soppulse_admins/{uid} === true`; approved operational SPV UIDs are read from the server-controlled `soppulse_ledger_spv_writers/{uid} === true` allowlist. A local SPV PIN/name is not, by itself, trusted server authorization. The allowlist is intentionally not writable by application clients; an authorized project administrator must provision or revoke entries through a trusted administrative channel. Do not add client write access to this path. SPV writers may submit only operational sources (Individual Audit, Audit Area, Area Improvement, Pop Quiz, and SPV Appreciation). Manual corrections and reversals remain admin-only.
3. The callable rechecks migration activation, active period, cutover time, role-specific source permissions, source constraints, amount bounds, Pop Quiz session existence and saved answer counts under the employee record, server-owned rubric, team identity consistency, appreciation reason/evidence URL syntax and event ID, idempotency, and reversal rules. Pop Quiz validation binds the ledger write to the saved session ID, counts, and timestamp; the employee source record remains governed by the application's existing RTDB write permissions. URL syntax validation does not prove that remote evidence exists or is accessible.
4. The ledger root client write rule remains `false`. Admin SDK writes bypass RTDB client rules; browser clients cannot directly write ledger records.
5. Do not guess the `migrationPeriod`, `periodKey`, or cutover timestamp. Business owner approval is required before activation.
6. Pop Quiz persists its source session first, then attempts one ledger transaction using the stable quiz session ID. Failed commits remain pending and retry with the same idempotency key. Zero-net quiz sessions remain auditable with amount zero. The trusted config path `soppulse_points_v1/config/quizRubric` must contain `{ version, pointsPerCorrect, pointsPerWrong }`; the callable calculates the amount from this server-owned rubric and rejects a browser-supplied amount or rubric version that does not match. Provision this config through a trusted administrator channel before activation. Keep the version aligned with the application session's `rubricVersion` (`soppulse-quiz-rules-v1` in the current UI) and the approved business scoring values.
7. Existing legacy quiz counters, legacy 0–500 score, and legacy pointlog remain historical. They must not be silently mixed into the new net ledger balance.
8. Individual Audit creates one negative-or-zero employee transaction per saved session. It never grants positive employee points.
9. Audit Area and Area Improvement are team-only transactions. Team transactions must never enter employee balances.
10. Reversal is a new transaction with the exact opposite amount. The original transaction is never edited or deleted.
11. SPV Appreciation requires a reason and at least one HTTP(S) evidence reference. Evidence URL validation does not verify that the remote file exists or is accessible.
12. Cloud Functions deployment may require Blaze billing. Do not enable billing or deploy without explicit owner approval and a verified cost estimate.

## Migration activation

The application does not activate the migration automatically. Keep `soppulse_points_v1/config/migration.status` inactive until the business owner approves the unique period ID and exact cutover timestamp in milliseconds (Asia/Jakarta). Existing legacy data remains intact.

## Verification status

- Pure identity and point-ledger unit tests exist under `tests/`.
- Emulator integration tests cover admin callable commit, approved SPV operational commit, concurrent commits from two distinct SPV UIDs, immediate allowlist revocation, SPV manual-correction denial, positive Individual Audit denial, forged Pop Quiz amount/rubric rejection, idempotent retry, non-admin denial, employee-scoped summary, direct client write denial, and direct employee read denial.
- Firebase Emulator integration and pure unit tests passed in GitHub Actions run #60 for commit `1ae48b1`. This verifies the isolated emulator configuration only; it does not verify the production Firebase project, browser SPV workflow, live rules, deployment, or real multi-device behavior.
- No Firebase project was selected, no billing was enabled, and no Cloud Function was deployed.

## Security correction — isolate emulator rules

The former `database.rules.json` was a test fixture: it contained a root-level write grant for the test account `ledger-admin@example.test`. It was not safe as a production rules file. Referencing it from the production `firebase.json` could replace the application's full Realtime Database rules if someone deployed database rules from this branch.

The configuration has been separated:

- `firebase.json` contains the Functions deployment configuration only; it does not point production database deployment at emulator rules.
- `firebase.emulator.json` is used only for local Auth, Realtime Database, and Functions emulators.
- `database.emulator.rules.json` is a test fixture and must never be deployed to a real Firebase project.
- Run emulator commands through the `functions/package.json` scripts, which explicitly select `firebase.emulator.json`.

Production RTDB rules remain the complete application rules generated in the app's Firebase Rules panel. Review and copy those rules manually in the intended Firebase project; do not deploy the emulator fixture. The ledger path must remain readable only by verified admin sessions and unwritable by clients.

## Next steps

1. Run identity and ledger unit tests.
2. Run Firebase Emulator integration tests using the isolated emulator config.
3. Review actual Firebase Rules generated by the app against the target project's current rules without overwriting unrelated paths.
4. Resolve any emulator failures before considering deployment.
5. Provision the approved Pop Quiz rubric at `soppulse_points_v1/config/quizRubric` and approved SPV Firebase UIDs in `soppulse_ledger_spv_writers` through a trusted admin channel; then test two simultaneous SPV devices, repeated taps, offline retry, and source/ledger reconciliation. The server allowlist does not by itself grant the broader browser app's existing admin-gated RTDB write permissions; do not weaken those rules as a shortcut.
6. Only after explicit business approval, assess Cloud Functions cost and migration cutover.