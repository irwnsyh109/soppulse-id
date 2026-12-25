# SOPPulse Cloudflare Workers

The repository has three production Workers. They are deployed separately from GitHub Pages through the manually confirmed **Deploy SOPPulse production Workers** workflow.

## Worker responsibilities

### Daily rollover — `workers/daily-rollover.mjs`

Configuration: `wrangler.toml`.

- Closes the previous WIB business date at 00:00.
- Runs an idempotent retry at 00:10 WIB.
- Reads the employee collection with Firebase ETag and commits a conditional update to avoid overwriting concurrent changes.
- Automated tests include a 300-employee batch.

### SPV Auth and Operational API — `workers/spv-auth.mjs`

Configuration: `wrangler.spv-auth.toml`.

- Verifies Firebase ID-token signature, issuer, audience, expiry, disabled-account state, and revocation.
- Checks SPV/Admin Firebase UID allowlists and the matching RTDB role registry.
- Uses the shared `OPERATIONAL_STORE` Durable Object for Session Lease fencing and server-side Ledger transactions.
- Exposes authenticated session routes: `POST /api/spv/session/claim`, `heartbeat`, `check`, and `release`.
- Exposes authenticated operational mutation and online Pop Quiz routes.
- Contains an Admin-only, one-time zero-score migration endpoint. This is destructive and must not be run without a separate backup, review, and explicit approval.

### Ledger Projector — `workers/ledger-projector.mjs`

Configuration: `wrangler.ledger-projector.toml`.

- Runs on a five-minute schedule.
- Reads committed events from the protected OperationalStore outbox.
- Writes idempotent event projections to `soppulse_v11/ledgerProjection`.
- Uses Firebase conditional writes and event-payload comparison to prevent duplicate or conflicting projection.
- Acknowledges an outbox event only after its Firebase projection is durable.

## Production deployment

Follow [Production Worker deployment preparation](../docs/PRODUCTION-WORKERS-SETUP.md).

The GitHub Actions workflow requires the exact manual confirmation `DEPLOY SOPPULSE PRODUCTION`. It deploys the SPV Auth, Ledger Projector, and daily rollover Workers using the production TOML files.

Required production configuration includes:

- `FIREBASE_PROJECT_ID` and `FIREBASE_DATABASE_URL`.
- `SPV_UID_ALLOWLIST` and `ADMIN_UID_ALLOWLIST`.
- `APP_ORIGIN` and `LEDGER_PROJECTOR_URL`.
- Encrypted secrets: `FIREBASE_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_JSON`, and `LEDGER_PROJECTOR_TOKEN`.
- Cloudflare account credentials and the production GitHub Environment settings.

The Ledger Projector and SPV Auth Worker must share the same `LEDGER_PROJECTOR_TOKEN`. Keep the service-account JSON and all tokens in encrypted Worker secrets; never commit or paste them into source files or chat.

## Security and data boundaries

- The QR code is only a shareable application URL. There is no attendance, check-in, check-out, shift, lateness, or attendance-point API.
- SPV operational writes require a verified Firebase identity and a current Session Lease.
- The Session Lease fences server-side Ledger commits. It does not automatically fence unrelated direct Firebase client writes.
- Worker deployment does not publish Firebase Realtime Database Rules.
- Worker deployment does not run the zero-score migration or delete historical Firebase data.
- Firebase Rules publication and destructive data migrations are separate operations requiring a secure backup and explicit owner approval.
- CI validates source code and automated behavior. It does not prove which Worker version, bindings, secrets, cron triggers, or Firebase project are live.

## Post-deployment verification

In Cloudflare Dashboard, verify each production Worker:

1. Correct Worker name and deployed version.
2. Correct Durable Object binding and migration state on SPV Auth.
3. Correct production Firebase project/database and allowlists.
4. Encrypted secrets are present and no credentials are exposed in logs.
5. Cron triggers are present for daily rollover and Ledger projection.
6. Observability logs show successful lease, projection, and rollover activity.

Do not infer successful production integration from a green GitHub Actions run alone.
