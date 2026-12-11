# SOPPulse Point Ledger Cloud Function

This folder contains the trusted write boundary for the v1 point ledger.

## Security model

- Callable function requires Firebase Authentication.
- The caller must have `soppulse_admins/{auth.uid} === true`.
- Client SDKs must not write to `soppulse_points_v1`; only this Admin SDK function writes ledger records.
- Migration status and cutover are checked again on the server.
- The transaction, idempotency key, and subject index are committed atomically in one RTDB transaction.
- Existing committed records are never edited or deleted. Corrections use a compensating reversal.
- Employee read access is intentionally not opened yet. The current employee sign-in flow does not provide a server-verifiable UID-to-employee mapping for safe per-employee rules.

## Setup (do not deploy without owner approval)

1. Confirm the Firebase project and its Realtime Database URL.
2. Install Firebase CLI and authenticate the project owner.
3. From this folder, run `npm install`.
4. Configure the Firebase project with `firebase use <project-id>`.
5. Run local emulator tests before deployment.
6. Deploy both callable functions only after explicit approval: `firebase deploy --only functions:commitPointLedgerTransaction,functions:getMyPointSummary`.

Cloud Functions deployment may require the Firebase Blaze plan. Do not enable billing or deploy until the project owner explicitly approves it and verifies the expected cost. The function is not deployed by this repository change.
