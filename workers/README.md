# SOPPulse daily rollover worker

This Worker closes the previous operational date and snapshots daily net points at **00:00 WIB**. The second cron at 00:10 WIB is an idempotent retry. The HTML app retains its online-client rollover as a fallback.

## Free-tier deployment

1. Create a Cloudflare account and use the Workers Free plan.
2. From the repository root, install Wrangler temporarily and authenticate:
   \`npx wrangler login\`
3. Add the Firebase Realtime Database URL as a Worker secret:
   \`npx wrangler secret put FIREBASE_DATABASE_URL\`
4. Add a dedicated Google service-account JSON as a Worker secret:
   \`npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON\`
   Paste the complete service-account JSON when prompted. Give that service account only the Firebase Realtime Database administrative role required to read/write SOPPulse data. Never commit the JSON or paste its private key into chat.
5. Deploy from the repository root:
   \`npx wrangler deploy\`
6. In Cloudflare Dashboard, open the Worker and verify Settings → Triggers lists 17:00 UTC and 17:10 UTC (00:00 and 00:10 WIB).

The service account credential is highly privileged. Keep it only in Cloudflare's encrypted Worker secrets and rotate it if exposed.

## Important operational notes

- Cloudflare Cron Triggers run in UTC; 17:00 UTC is 00:00 the next day in Jakarta.
- The Free plan has a 10 ms CPU-time limit per Cron invocation. This implementation is intentionally dependency-free, but a very large employee roster or unusually large employee records could exceed that limit. Monitor Worker logs after deployment.
- Cron trigger changes can take up to 15 minutes to propagate; scheduled invocations may be missed until propagation finishes. The app's Firebase-backed rollover remains available when an authorized SPV session reconnects.
- No Firebase Blaze upgrade or paid Firebase scheduler is required for this Worker.


## SPV authorization gate (separate Worker; not deployed)

The separate `wrangler.spv-auth.toml` targets `workers/spv-auth.mjs`. It verifies Firebase ID tokens and account status, enforces UID role allowlists, coordinates one active SPV session per UID, and accepts server-authoritative Ledger commits. It also exposes Admin-only, resumable zero-score reset and finalization routes. It does not directly write employee profiles or attendance.

Before a test deployment, provision dedicated Firebase Authentication accounts for each SPV. Do not use the shared PIN as a server identity. Keep the PIN as the existing local entry gate, then bind each SPV to their own Firebase UID.

Required Worker secrets/variables:
- `FIREBASE_PROJECT_ID`: exact Firebase Project ID.
- `SPV_UID_ALLOWLIST`: comma-separated Firebase UIDs authorized as SPV.
- `ADMIN_UID_ALLOWLIST`: comma-separated Firebase UIDs authorized as Admin.
- `APP_ORIGIN`: exact production/test app origin, e.g. the GitHub Pages origin.

Configure these only in a dedicated test Worker environment first. Do not copy the daily-rollover service-account key into this auth-only Worker. The auth gate verifies Firebase ID-token signature, issuer, audience, issue/expiry times, UID allowlist, and then calls Firebase Identity Toolkit `accounts:lookup` to reject disabled accounts and sessions older than `validSince` (revoked sessions). Set `FIREBASE_API_KEY` as a Worker variable; it is the Firebase project's web API key, not a service-account credential. Account-status lookup fails closed if the key is missing or Firebase cannot confirm the account. This endpoint remains read-only and is not an operational write API.

The Worker config intentionally has `workers_dev = false` and no route. Do not add a production route or deploy it to production yet. Token/account revocation checks, session coordinator routes, and route-level automated tests are implemented on this branch. Remaining gates are a verified test Worker URL/configuration, SPV account provisioning/rotation, safe client integration, and an operational write API. The session lease coordinator alone does not protect Firebase direct writes; every privileged write must be server-validated at commit time before cross-device exclusion can be considered effective.


## SPV single-session lease coordinator (implemented on branch; not deployed)

The SPV auth Worker uses the `OPERATIONAL_STORE` Durable Object binding and a store-scoped `OperationalStore` instance. Per-UID leases are stored in the shared coordinator; claims use monotonically increasing fencing generations so an older device cannot refresh or release a newer device's lease.

Routes:
- `POST /api/spv/session/claim`, `/heartbeat`, `/check`, `/release` — authenticated SPV/Admin session lease lifecycle.
- `POST /api/spv/ledger/commit` — authenticated, lease-fenced server-side point transaction.
- `POST /api/spv/ledger/reset` and `/api/spv/ledger/reset/complete` — Admin-only, one-time zero-baseline migration lifecycle. These reset routes require Firebase Admin UID allowlisting and the protected projector Worker configuration.

Lease TTL is five minutes. Clients should heartbeat more frequently while foregrounded and must re-check after reconnect. A network failure is not proof of ownership. A stale or expired tuple receives HTTP 409. Session IDs are opaque; generation is a fencing token.

Session lease and server-side Ledger enforcement are integrated in the branch and covered by automated tests. This is still not deployed. Configure and test in a dedicated Worker environment first; no production deployment or route is authorized by this commit.


## Server-authoritative Pop Quiz Ledger event (test gate)

The `/api/spv/ledger/commit` route accepts Pop Quiz outcome counts (`passCount`, `failCount`) and the quiz session identity, not a browser-supplied point delta. The Worker reads `soppulse_v11/meta/rules/pts` from Realtime Database using the authenticated SPV's Firebase ID token, normalizes the current `quizPass` and `quizFail` values, and forwards this trusted snapshot to the store-scoped Durable Object. The Durable Object derives the net session delta inside the same transaction that validates the SPV lease, checks the idempotency key, and appends the event. The event retains separate correct-answer and wrong-answer deltas; a zero-net quiz is still recorded.

Before any test Worker deployment, set `FIREBASE_DATABASE_URL` to the exact HTTPS Realtime Database root URL in the Worker environment. It must be a Firebase RTDB host (`*.firebaseio.com` or `*.firebasedatabase.app`). Do not use the placeholder in `wrangler.spv-auth.toml`. The authenticated SPV must have read access to `soppulse_v11/meta/rules/pts`; the current embedded Firebase Rules permit authenticated reads of `meta`.

The server Ledger is the authority for new point transactions; the employee score fields are compatibility fields and the old client-side score calculator has been disabled. Keep the PR in draft and do not deploy until the Admin zero-score migration and a live test of the Workers/Firebase integration are complete.


## Durable Ledger outbox handoff

Ledger commits write `ledger:outbox:<eventId>` in the same Durable Object transaction as the event and employee balance. The internal Worker routes `POST /internal/ledger/outbox/read` and `POST /internal/ledger/outbox/ack` are protected by the `LEDGER_PROJECTOR_TOKEN` secret (header `x-ledger-projector-token`). The read operation returns a cursor-paginated page of up to 100 pending outbox rows with their committed events (continue with nextCursor while hasMore is true); acknowledgement is idempotent and changes a row to `acknowledged`.

**Important:** acknowledgement means a downstream projector has durably applied the event, not merely read it. No RTDB projector or scheduled delivery is enabled yet. Do not acknowledge events until an idempotent Firebase projection and reconciliation process are implemented and tested. The endpoints are internal plumbing, not a completed leaderboard integration.


## Firebase Ledger event projector

`workers/ledger-projector.mjs` is a separate scheduled Worker configured by `wrangler.ledger-projector.toml` (five-minute cron). It drains the protected outbox, writes each committed event to the isolated server-owned path `soppulse_v11/ledgerProjection/<employeeId>/events/<eventId>`, and acknowledges the outbox row only after the Firebase write succeeds.

Projection writes use Firebase RTDB conditional create (`If-Match: null_etag`). If the event already exists, the projector reads it and compares the complete canonical payload; an exact match is treated as a safe replay, while a mismatch stops processing and is never acknowledged. This covers the crash window after Firebase write but before outbox acknowledgement without duplicating events.

Required Worker configuration:
- Vars: `FIREBASE_DATABASE_URL` (exact RTDB root) and `LEDGER_OUTBOX_API_URL` (SPV auth Worker HTTPS origin).
- Secrets on the projector Worker: `FIREBASE_SERVICE_ACCOUNT_JSON` (dedicated service-account JSON) and `LEDGER_PROJECTOR_TOKEN`.
- The SPV auth Worker must have the same `LEDGER_PROJECTOR_TOKEN` secret.
- Do not reuse the daily-rollover service-account key. Keep the projector credential dedicated and rotate it if exposed.

Example setup (run from the repository root after replacing the Worker URL and database root):
```sh
npx wrangler secret put LEDGER_PROJECTOR_TOKEN --config wrangler.spv-auth.toml
npx wrangler secret put LEDGER_PROJECTOR_TOKEN --config wrangler.ledger-projector.toml
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON --config wrangler.ledger-projector.toml
npx wrangler deploy --config wrangler.spv-auth.toml
npx wrangler deploy --config wrangler.ledger-projector.toml
```

The Firebase Rules reserve `soppulse_v11/ledgerProjection` as admin-readable and client-nonwritable. The projector's service-account access bypasses RTDB client rules; protect and scope that credential carefully. The projection is an audit mirror. The Admin reset migration clears this projection, legacy root `pointlog` and `audits`, old employee score fields/history/daily snapshots, monthly archives, and scoring-only log actions. It preserves employee identity/profile, attendance, requests, appeals, and non-scoring operational logs. Automated tests do not replace a live Firebase/Cloudflare test.


## Individual Audit per-session Ledger event

The SPV client now submits `individual_audit_session` with a stable event ID, the previous four-aspect snapshot, changed aspect values, and a reason for every changed aspect. The Durable Object validates aspect keys and allowed values (`0, -5, -10, -15`), requires reasons, derives the net delta as the sum of each changed value minus its previous value, and stores the employee's latest four-aspect state in the same transaction as the event, balance, and outbox. Positive improvement, negative deterioration, and zero-net sessions are all supported. Replays are idempotent; a new event whose previous snapshot does not match the last committed audit state is rejected.

Existing employees bootstrap their first server-side audit state from the previous snapshot submitted by the authenticated SPV client. This is a migration bridge, not cryptographic proof of historical state; historical baseline reconciliation is still required before leaderboard cutover. Client history records keep `ledgerStatus` and expose a retry action when the event remains pending.

Audit Area remains intentionally unconnected to point transactions: the current application does not expose a verified team ID / membership source, while the agreed rule requires team attribution. Do not infer a team from an employee division or award individual points for a team finding.


## One-time zero-point scoring migration (implemented; not run)

The Admin settings panel includes a guarded **Reset seluruh penilaian ke 0** action. It requires an authenticated Firebase Admin UID, an active SPV lease, browser confirmation, and the exact phrase `RESET SKOR 0`. It is versioned and cannot be repeated after completion.

The reset is coordinated across the Durable Object Ledger, Firebase projection, employee records, and monthly archives:
- Durable Object deletes prior `ledger:event`, `ledger:outbox`, lifetime/daily balances, and Individual Audit baseline keys; all active SPV leases are invalidated.
- New point commits are locked while reset status is `in_progress`; the lock is released only by the Admin finalization endpoint after Firebase cleanup succeeds.
- Projector service account deletes `soppulse_v11/ledgerProjection`, legacy root `soppulse_v11/pointlog`, and `soppulse_v11/audits`.
- The app sets all employee compatibility score fields and Ledger opening balances to 0, clears legacy assessment aggregates/history and pending pre-reset Quiz/Audit retries, deletes daily score snapshots and monthly archives, and removes pre-reset scoring-only log actions. Employee profiles, memberships, attendance, requests, appeals, and non-scoring operational logs are preserved.
- A completion marker in `soppulse_v11/meta/scoreReset` clears stale local monthly and assessment-log caches on connected devices.

Additional SPV auth Worker configuration:
- Var: `LEDGER_PROJECTOR_URL` — HTTPS origin of the deployed Ledger projector Worker.
- Secret: `LEDGER_PROJECTOR_TOKEN` — same random secret on the SPV auth and projector Workers.
- Projector Worker must have `FIREBASE_DATABASE_URL` and `FIREBASE_SERVICE_ACCOUNT_JSON` configured.

Do not run the migration until both Workers are deployed to the intended test environment, their URLs/secrets are configured, Firebase Rules are published, and a fresh RTDB export is retained as a backup. The migration code is idempotent/resumable, but it is destructive to historical scoring records. No Firebase data has been changed by repository commits or CI tests.

## One-time zero-score reset migration (Admin only; not deployed)

The Admin settings panel exposes a guarded **Reset seluruh penilaian ke 0** action. It is a one-time migration (\`soppulse_v11/meta/scoreReset\`, version 1), not a routine reset button. It requires a Firebase Admin UID in \`ADMIN_UID_ALLOWLIST\`, an authenticated Admin session, a confirmation prompt, and the exact phrase \`RESET SKOR 0\`.

The migration:
- Sets each employee's compatibility score fields and the four Individual Audit aspects to zero.
- Clears old employee point logs, old assessment histories/findings, old monthly score archives, legacy scoring log rows, and the old Firebase Ledger projection.
- Resets each existing daily snapshot's \`netScore\` to zero **while retaining its date, attendance status, \`countedDay\`, schema version, and other attendance metadata**.
- Preserves employee accounts/profiles, authentication identifiers, attendance records, requests, and non-scoring operational data.
- Retains only uncommitted/pending Pop Quiz and Individual Audit retry rows so a new-rule transaction is not silently lost.
- Clears the Durable Object's old balances/events/outbox and fences old leases. New Ledger commits are locked while the migration is in progress. The Admin route finalizes the reset only after Firebase cleanup completes. A completed reset cannot be repeated against post-reset transactions.

The reset spans the SPV auth Worker, the OperationalStore Durable Object, the Ledger projector Worker, and Firebase RTDB. **Do not run it until both Workers are deployed to a dedicated test environment and all variables/secrets below are configured.** The source-code change alone does not alter live Firebase data.

Additional SPV auth Worker variable:
- \`LEDGER_PROJECTOR_URL\`: HTTPS origin of the dedicated Ledger projector Worker (no path/query).

Additional projector Worker configuration:
- Vars: \`FIREBASE_DATABASE_URL\` and the existing \`LEDGER_OUTBOX_API_URL\`.
- Secrets: \`FIREBASE_SERVICE_ACCOUNT_JSON\` (dedicated RTDB service account) and \`LEDGER_PROJECTOR_TOKEN\`.

The SPV auth Worker also needs the same \`LEDGER_PROJECTOR_TOKEN\` secret, plus its existing Firebase Auth configuration and allowlists. Configure \`LEDGER_PROJECTOR_URL\` in the SPV auth Worker vars. Never put service-account private keys or tokens in the repository or chat.

The reset endpoint deletes only the legacy scoring paths \`soppulse_v11/ledgerProjection\`, \`soppulse_v11/pointlog\`, and \`soppulse_v11/audits\` from Firebase. Review the actual RTDB export and environment paths before deploying. It does not delete the root employee, attendance, request, or authentication trees. Keep PR #6 in draft until CI passes and a read-only export has been reviewed. No production reset or deployment is authorized by this code change.
