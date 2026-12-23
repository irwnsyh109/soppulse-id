# Employee login and signup without attendance or QR validation

SOPPulse no longer has an employee attendance workflow. Employees can sign up or log in directly from the app link.

## Runtime flow

1. An employee opens the shared app link, or scans the employee QR code. Both open the same app URL with `role=employee`.
2. A first-time device requests `GET /api/public/firebase-config` from the configured SPV Auth Worker.
3. The Worker returns only the Firebase Web client configuration (`apiKey`, `projectId`, `databaseURL`, optional `storageBucket`). No service-account credential is returned.
4. The app initializes Firebase. Employees sign in with Employee ID and password, or sign up with their details.
5. Sign-in still requires an approved membership record and a matching employee profile. A new signup creates a pending membership for Admin/SPV approval.
6. The employee QR is only a shareable shortcut to the app link. It contains no one-time token and does not perform identity validation, check-in, or any other attendance action.
7. Audit and scoring are available according to the user's role and approval status. There is no attendance-based scoring lock.

## Worker deployment requirements

The production `soppulse-spv-auth` Worker must be deployed with:

- `APP_ORIGIN`: exact HTTPS origin `https://irwnsyh109.github.io` (origin only).
- `FIREBASE_PROJECT_ID`: production Firebase project ID.
- `FIREBASE_DATABASE_URL`: production Realtime Database root URL.
- `FIREBASE_API_KEY`: production Firebase Web API key as a Worker secret.

The API key is a public Firebase client identifier. Service-account JSON and private keys are used only by the Ledger projector where required; never expose them through the public config endpoint.

## Verification checklist

- Open the GitHub Pages app on a fresh browser/device with no cached Firebase config.
- Confirm the Worker config endpoint responds with HTTP 200 and Firebase initializes.
- Confirm an approved employee can sign in without a QR scan.
- Confirm an unapproved/pending employee cannot enter the employee workspace before approval.
- Confirm a new employee can sign up directly and appears in the Admin approval queue.
- Confirm the employee QR and copied employee link resolve to the same app URL with `role=employee`.
- Confirm there are no attendance, check-in, or QR-validation API calls in the employee flow.
- Existing historical attendance data, if any, is not read, modified, or deleted by this change.
