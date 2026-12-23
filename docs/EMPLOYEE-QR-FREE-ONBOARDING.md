# Employee login and signup without QR

SOPPulse employee authentication no longer requires an SPV QR scan.

## Runtime flow

1. A first-time device requests `GET /api/public/firebase-config` from the configured SPV Auth Worker.
2. The Worker returns only the Firebase Web client configuration (`apiKey`, `projectId`, `databaseURL`, optional `storageBucket`). These are public client values; no service-account key or private credential is returned.
3. The app caches this configuration locally and initializes Firebase.
4. Employees sign in using their employee ID and password, or sign up using name, division, employee ID, and password.
5. Sign-in still requires an approved membership record and a matching employee profile in Realtime Database. Signup still creates a pending membership for operator approval.
6. QR is optional for authentication. If a valid QR is present, the app may use it to perform the existing trusted server-side attendance check-in. Without a QR, login still succeeds, but attendance remains unverified and scoring remains locked until attendance is verified.

## Worker deployment requirements

The production `soppulse-spv-auth` Worker must be deployed with:

- `APP_ORIGIN`: exact HTTPS origin `https://irwnsyh109.github.io` (origin only).
- `FIREBASE_PROJECT_ID`: production Firebase project ID.
- `FIREBASE_DATABASE_URL`: production Realtime Database root URL.
- `FIREBASE_API_KEY`: production Firebase Web API key as a Worker secret.

The API key is a public Firebase client identifier, not a service-account private key. Never expose `FIREBASE_ATTENDANCE_SERVICE_ACCOUNT_JSON`, other service-account JSON, or private keys through this endpoint.

## Verification checklist

- Open the GitHub Pages app on a fresh browser/device with no QR query and no cached Firebase config.
- Confirm the Worker config endpoint responds with HTTP 200 and the app initializes Firebase.
- Confirm an approved employee can sign in without `qr` in the URL.
- Confirm an unapproved/pending employee is still denied access to the employee dashboard.
- Confirm a new employee can submit signup without QR and appears in the operator approval queue.
- Confirm login without QR does not create attendance and scoring remains locked.
- Confirm a valid QR can still perform the existing server-authoritative WIB check-in.
