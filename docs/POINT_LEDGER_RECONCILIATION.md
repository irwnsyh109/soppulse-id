# SOPPulse Point Ledger Reconciliation Utility

The script `tools/reconcile-point-ledger.mjs` is a local, read-only diagnostic for sanitized RTDB exports.

## Run

Requires Node.js 18 or newer. From the repository root:

```bash
node tools/reconcile-point-ledger.mjs ./sanitized-export.json 2026-12-12 > reconciliation-2026-12-12.json
```

The date argument is the WIB business date (Asia/Jakarta), not the machine's local date.

## Input paths

The JSON export should retain these top-level RTDB paths and their relationship:

- `soppulse_v11/employees/{employeeId}`
- `soppulse_v11/meta`
- `soppulse_v11/pointlog/{employeeId}/{transactionId}` (if populated)
- `soppulse_attendance_v11/{firebaseUid}/{YYYY-MM-DD}`
- `soppulse_members_v11/{firebaseUid}`

The script also reads legacy embedded point history at `employees/{employeeId}/pointlog`.

## Output

For each employee it reports the legacy-computed score, stored score fields, daily and all-time pointlog delta totals, attendance/member mapping, audit/quiz history counts, missing reasons, potential duplicate IDs, and discrepancy flags.

Pointlog daily sums are grouped by the event timestamp converted to Asia/Jakarta. Entries without timestamps are flagged and excluded from the daily sum. A missing daily pointlog sum is shown as `null`, not treated as zero.

## Privacy and safety

Before sharing or committing an export:
- remove Firebase ID tokens, refresh tokens, passwords, password hashes, API secrets, and service-account credentials;
- pseudonymize employee names and IDs consistently;
- pseudonymize Firebase UIDs consistently while preserving the UID-to-member-to-attendance relationship;
- remove phone numbers, email addresses, photos, and unrelated employee personal data.

Do not commit real employee exports or reconciliation outputs to the public repository. Keep them locally in an access-controlled location.

## Important limitations

- This tool is diagnostic, not a migration tool. It never connects to Firebase and never modifies source records.
- It mirrors the current browser scoring formula and its array/count bounds. A formula mismatch may indicate that the source application has changed; review the matching source version before trusting a report.
- Current attendance UI logic determines check-in from the attendance path and date; the tool additionally reports whether the attendance UID maps to an approved member with the same employee ID. A mapping warning is a security/reconciliation finding, not an automatic rewrite.
- The legacy embedded pointlog is an event history, but it is not currently the authoritative source for score calculation. Its sum can legitimately differ from a current projection when historical entries span dates or earlier source records are incomplete.
- A duplicate transaction ID appearing in both embedded and separate legacy paths is marked as a potential duplicate for manual review; it is not automatically counted twice or removed.
- Do not use this report to auto-correct balances. Investigate every discrepancy and preserve the original export.
