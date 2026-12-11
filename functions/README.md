# SOPPulse Point Ledger Cloud Function

This folder contains the trusted write boundary for the v1 point ledger.

## Security model

- Callable function requires Firebase Authentication.
- The caller must have `soppulse_admins/{auth.uid} === true`.
- Client SDKs must not write to `soppulse_points_v1`; only this Admin SDK function writes ledger records.
- Migration status and cutover are checked again on the server.
- The transaction, idempotency key, and subject index are committed atomically in one RTDB transaction.
- Existing committed records are never edited or deleted. Corrections use a compensating reversal.
- Employee balance reads are served only through getMyPointSummary; direct client reads of the ledger root remain denied. The callable binds the Auth UID to an approved soppulse_members_v11/{uid} record and requires its empId to match the uniquely resolved employee record.

## SPV ledger-writer access management

- `setSpvLedgerWriter` is an admin-only callable that grants or revokes one Firebase Auth UID in `soppulse_ledger_spv_writers`.
- The target UID must belong to an existing Firebase Auth account.
- Every grant/revoke writes an immutable-style audit event under `soppulse_security_audit/ledger_spv_writer` with actor UID, target UID, action, and server timestamp.
- This allowlist authorizes only the ledger callable. It does not grant Firebase admin status or direct writes to `soppulse_v11/employees`.
- The callable is not wired to the browser UI yet; provisioning currently requires a trusted admin client/integration. Do not manually open broad RTDB write rules as a workaround.

## Setup (do not deploy without owner approval)

1. Confirm the Firebase project and the exact Realtime Database URL used by the SOPPulse web app.
2. Configure `FIREBASE_DATABASE_URL` for the Functions runtime to that exact database URL before deployment. The functions use this setting for both ledger writes and employee summaries; do not assume the Admin SDK default points to the web app's database.
3. Install Firebase CLI and authenticate the project owner.
4. From this folder, run `npm install`.
5. Configure the Firebase project with `firebase use <project-id>`.
6. Run `npm test` from this folder for the pure identity/ledger checks, then run Firebase Emulator integration tests before deployment. The emulator test script sets a demo-only `FIREBASE_DATABASE_URL` and never targets production.
7. Deploy both callable functions only after explicit approval: `firebase deploy --only functions:commitPointLedgerTransaction,functions:getMyPointSummary`.

Cloud Functions deployment may require the Firebase Blaze plan. Do not enable billing or deploy until the project owner explicitly approves it and verifies the expected cost. The function is not deployed by this repository change.


## Automated checks

Run `npm test` from the functions folder. This executes the employee identity authorization tests and the existing point-ledger adapter tests. These are local Node tests, not Firebase Emulator integration tests.
