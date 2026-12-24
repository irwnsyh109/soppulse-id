# SOPPulse Ledger Reconciliation (read-only)

This utility compares existing employee score fields, legacy `pointlog`, daily snapshots, pending scoring events, and the append-only Ledger projection. It does **not** connect to Firebase, write data, repair scores, acknowledge outbox rows, or change leaderboards.

## Required input

Use a **Firebase Realtime Database JSON export** that includes:

- `soppulse_v11/employees`
- `soppulse_v11/ledgerProjection` (admin-readable projection mirror)
- `soppulse_v11/meta`
- `soppulse_v11/months` (when present)

The input may be the full database export or the app's JSON archive export. The app archive export does not currently include `ledgerProjection`; for a meaningful Ledger comparison, use a full database export or combine the projection subtree into the archive JSON under `ledgerProjection` before running the report. Keep the original export unchanged and work on a copy.

## Run locally

Requires Node.js 18 or newer; no npm packages are needed.

```sh
node scripts/ledger-reconciliation.mjs firebase-export.json > reconciliation-report.json
node tests/ledger-reconciliation.test.mjs
```

The report marks itself `READ_ONLY` and reports:

- Ledger event counts, event-type counts, dated/undated deltas and per-WIB-day totals.
- Per-employee event-version continuity, lifetime `balanceAfter` chain, per-day `dailyBalanceAfter` chain, and comparison with employee `ledgerVersion` / `ledgerBalance`.
- Legacy pointlog totals and event-ID overlap with Ledger (to reveal likely duplicate representations).
- Pending Pop Quiz and Individual Audit records that need retry/review.
- Valid `daily_ledger_v3` snapshots (and retained `qr_attendance_v2` snapshots), compared with the subset of Ledger events known for each day.
- Legacy average-only archive months that cannot be converted into trustworthy monthly net totals.

## Interpretation safeguards

- **Never sum** Ledger delta, pointlog delta, current employee score, and daily snapshot totals together. They overlap and represent different time scopes.
- A daily snapshot minus the dated Ledger subtotal is an **unexplained remainder**, not automatically a defect: Audit Area, Area Improvement, manual adjustments and older events are not yet fully represented in Ledger.
- A version/balance warning is actionable only when the export contains the complete projection history for that employee since the zero-point reset. A partial projection export can create apparent gaps; obtain a full RTDB export before treating it as corruption.
- A matching event ID is strong evidence that a pointlog row and Ledger event are two records of the same transaction; do not count both.
- Undated legacy events cannot be safely assigned to a historical day from the current schema.
- A legacy average-only monthly archive is intentionally flagged as non-convertible. Do not manufacture monthly net totals from averages.
- Do not cut over the leaderboard or import historical Ledger events based on this report alone. Review all warnings and establish a non-duplicating opening-balance/baseline policy first.
