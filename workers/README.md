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
- The Workers Free plan allows 50 external subrequests per invocation and 10 ms CPU time; Cron wall time is capped at 15 minutes. The rollover reads the employee collection once with a Firebase ETag, transforms the roster in memory, then uses one conditional `PUT` for the collection. A concurrent Ledger/profile write changes the collection ETag and forces a fresh read/rebuild (up to five attempts), so roster size does not multiply Firebase subrequests per employee. The test suite covers a 300-employee batch. Monitor invocation subrequests, CPU/wall time, and retry failures after deployment; a real production-size rehearsal is still required.
- Cron trigger changes can take up to 15 minutes to propagate; scheduled invocations may be missed until propagation finishes. The app's Firebase-backed rollover remains available when an authorized SPV session reconnects.
- No Firebase Blaze upgrade or paid Firebase scheduler is required for this Worker.


## SPV authorization gate (separate Worker; verify deployment in Cloudflare)

The separate `wrangler.spv-auth.toml` targets `workers/spv-auth.mjs`. It verifies Firebase ID tokens and account status, enforces UID role allowlists, coordinates one active SPV session per UID, and accepts server-authoritative Ledger commits. It also exposes Admin-only, resumable zero-score reset and finalization routes. Employee attendance and QR-token validation are retired; the QR is only a shareable app link.

Before deployment, provision dedicated Firebase Authentication accounts for each SPV. The v13 client uses the shared Firebase email/password login dialog and collects the SPV display name separately. There is no SPV PIN field, embedded master PIN, or PIN-only fallback. Bind each SPV account to its own Firebase UID in the Worker allowlist.

Required Worker secrets/variables:
- `FIREBASE_PROJECT_ID`: exact Firebase Project ID.
- `FIREBASE_DATABASE_URL`: exact HTTPS Realtime Database root URL used to verify the role registry.
- `SPV_UID_ALLOWLIST`: comma-separated Firebase UIDs authorized as SPV.
- `ADMIN_UID_ALLOWLIST`: comma-separated Firebase UIDs authorized as Admin.
- `APP_ORIGIN`: exact production/test app origin, e.g. the GitHub Pages origin.

Configure these only through the reviewed production deployment workflow after explicit owner approval. Do not copy the daily-rollover or Ledger-projector service-account key into this Worker. The auth gate verifies Firebase ID-token signature, issuer, audience, issue/expiry times, UID allowlist, and then calls Firebase Identity Toolkit `accounts:lookup` to reject disabled accounts and sessions older than `validSince` (revoked sessions). Set `FIREBASE_API_KEY` as a secret on the SPV auth Worker (`npx wrangler secret put FIREBASE_API_KEY --config wrangler.spv-auth.toml`); it is the Firebase project's web API key, not a service-account credential. Account-status lookup fails closed if the key is missing or Firebase cannot confirm the account. Every SPV/Admin request also checks that the UID is present in the matching Worker allowlist AND that the authenticated user can read their own matching Firebase role-registry node (`soppulse_spv_uids/{uid}` or `soppulse_admins/{uid}`) with the exact boolean value `true`. A mismatch or unavailable registry fails closed. No attendance service-account secret or QR-token validation is required; the QR is a public link to the app.

The checked-in SPV auth config uses `workers_dev = true` and does not define a custom production route. This describes repository configuration only; it does not prove which Worker version or variables are currently deployed in Cloudflare. Verify the live Worker URL, version, bindings, allowlists, and encrypted secrets in the Cloudflare dashboard before relying on it. Token/account revocation checks, dual-source role verification, session coordinator routes, and client login/session integration are implemented in source and covered by automated tests. Live production Firebase/Cloudflare integration and real-account login still require verification. The session lease fences server-side Ledger commits; it does not automatically fence every remaining direct Firebase write path.


## SPV single-session lease coordinator (implemented in source; deployment must be verified)

The SPV auth Worker uses the `OPERATIONAL_STORE` Durable Object binding and a store-scoped `OperationalStore` instance. Per-UID leases are stored in the shared coordinator; claims use monotonically increasing fencing generations so an older device cannot refresh or release a newer device's lease.

Routes:
- `POST /api/spv/session/claim`, `/heartbeat`, `/check`, `/release` — authenticated SPV/Admin session lease lifecycle.
- `POST /api/spv/ledger/commit` — authenticated, lease-fenced server-side point transaction.
- `POST /api/spv/ledger/reset` and `/api/spv/ledger/reset/complete` — Admin-only, one-time zero-baseline migration lifecycle. These reset routes require Firebase Admin UID allowlisting and the protected projector Worker configuration.

Lease TTL is five minutes. Clients should heartbeat more frequently while foregrounded and must re-check after reconnect. A network failure is not proof of ownership. A stale or expired tuple receives HTTP 409. Session IDs are opaque; generation is a fencing token.

Session lease and server-side Ledger enforcement are integrated in source and covered by automated tests. Repository CI does not establish the live deployment state. Verify the deployed Worker version, bindings, allowlists, and encrypted secrets before relying on production access.


## Server-authoritative Pop Quiz Ledger event (test gate)

The `/api/spv/ledger/commit` route accepts Pop Quiz outcome counts (`passCount`, `failCount`) and the quiz session identity, not a browser-supplied point delta. The Worker reads `soppulse_v11/meta/rules/pts` from Realtime Database using the authenticated SPV's Firebase ID token, normalizes the current `quizPass` and `quizFail` values, and forwards this trusted snapshot to the store-scoped Durable Object. The Durable Object derives the net session delta inside the same transaction that validates the SPV lease, checks the idempotency key, and appends the event. The event retains separate correct-answer and wrong-answer deltas; a zero-net quiz is still recorded.

Before a production Worker deployment, set `FIREBASE_DATABASE_URL` to the exact HTTPS Realtime Database root URL in the production Worker environment. It must be a Firebase RTDB host (`*.firebaseio.com` or `*.firebasedatabase.app`). Do not use the placeholder in `wrangler.spv-auth.toml`. The authenticated SPV must have read access to `soppulse_v11/meta/rules/pts`; the current embedded Firebase Rules permit authenticated reads of `meta`.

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

The Firebase Rules reserve `soppulse_v11/ledgerProjection` as admin-readable and client-nonwritable. The projector's service-account access bypasses RTDB client rules; protect and scope that credential carefully. Each committed scoring event also carries a monotonically increasing per-employee `ledgerVersion`; the projector applies lifetime/daily balance fields with Firebase ETag compare-and-set, rejects sequence gaps, and updates an existing legacy daily snapshot's `netScore` without changing unrelated historical metadata. This becomes the leaderboard's score source only after the projector is deployed and tested. Automated tests do not replace a live Firebase/Cloudflare test.


## Individual Audit per-session Ledger event

The SPV client now submits `individual_audit_session` with a stable event ID, the previous four-aspect snapshot, changed aspect values, and a reason for every changed aspect. The Durable Object validates aspect keys and allowed values (`0, -5, -10, -15`), requires reasons, derives the net delta as the sum of each changed value minus its previous value, and stores the employee's latest four-aspect state in the same transaction as the event, balance, and outbox. Positive improvement, negative deterioration, and zero-net sessions are all supported. Replays are idempotent; a new event whose previous snapshot does not match the last committed audit state is rejected.

Existing employees bootstrap their first server-side audit state from the previous snapshot submitted by the authenticated SPV client. This is a migration bridge, not cryptographic proof of historical state; historical baseline reconciliation is still required before leaderboard cutover. Client history records keep `ledgerStatus` and expose a retry action when the event remains pending.

Audit Area remains intentionally unconnected to point transactions: the current application does not expose a verified team ID / membership source, while the agreed rule requires team attribution. Do not infer a team from an employee division or award individual points for a team finding.


## One-time zero-score reset migration (Admin only; not deployed)

The Admin settings panel exposes a guarded **Reset seluruh penilaian ke 0** action. It is a one-time migration (\`soppulse_v11/meta/scoreReset\`, version 1), not a routine reset button. It requires a Firebase Admin UID in \`ADMIN_UID_ALLOWLIST\`, an authenticated Admin session, a confirmation prompt, and the exact phrase \`RESET SKOR 0\`.

The migration:
- Sets each employee's compatibility score fields and the four Individual Audit aspects to zero.
- Clears old employee point logs, old assessment histories/findings, old monthly score archives, legacy scoring log rows, and the old Firebase Ledger projection.
- Resets each existing daily snapshot's \`netScore\` to zero **while retaining its date, attendance status, \`countedDay\`, schema version, and other attendance metadata**.
- Preserves employee accounts/profiles, authentication identifiers, requests, and non-scoring operational data. Legacy attendance records are not read or modified by the active app or rollover Worker.
- Deletes all pre-reset pending as well as committed Pop Quiz and Individual Audit history so no old assessment can be replayed after the zero reset.
- Clears the Durable Object's old balances/events/outbox and fences old leases. New Ledger commits are locked while the migration is in progress. The Admin route finalizes the reset only after Firebase cleanup completes. A completed reset cannot be repeated against post-reset transactions.

The reset spans the SPV auth Worker, the OperationalStore Durable Object, the Ledger projector Worker, and Firebase RTDB. **Do not run it until the production Worker targets, variables/secrets, and a secure RTDB backup have been independently verified and the owner has explicitly approved the destructive migration.** The source-code change alone does not alter live Firebase data.

Additional SPV auth Worker variable:
- \`LEDGER_PROJECTOR_URL\`: HTTPS origin of the dedicated Ledger projector Worker (no path/query).

Additional projector Worker configuration:
- Vars: \`FIREBASE_DATABASE_URL\` and the existing \`LEDGER_OUTBOX_API_URL\`.
- Secrets: \`FIREBASE_SERVICE_ACCOUNT_JSON\` (dedicated RTDB service account) and \`LEDGER_PROJECTOR_TOKEN\`.

The SPV auth Worker also needs the same \`LEDGER_PROJECTOR_TOKEN\` secret, plus its existing Firebase Auth configuration and allowlists. Configure \`LEDGER_PROJECTOR_URL\` in the SPV auth Worker vars. Never put service-account private keys or tokens in the repository or chat.

The reset endpoint deletes only the legacy scoring paths \`soppulse_v11/ledgerProjection\`, \`soppulse_v11/pointlog\`, and \`soppulse_v11/audits\` from Firebase. Review the actual RTDB export and environment paths before deploying. It does not delete the root employee, request, or authentication trees; any legacy attendance data remains untouched and is no longer used. Keep PR #6 in draft until CI passes and a read-only export has been reviewed. No production reset or deployment is authorized by this code change.


## Production Worker observability

All three production Worker configs enable Cloudflare Observability (`[observability] enabled = true`): SPV auth, Ledger projector, and daily rollover. The Ledger projector previously relied only on its scheduled console summary; its config now explicitly enables the same platform log/trace collection. After deploying a config change, inspect each Worker in Cloudflare Dashboard → Workers & Pages → Worker → Observability/Logs. Check the scheduled projector summary for `status`, `ledger.failed`, `operations.failed`, and `lockReleased`; inspect error logs for failed projection runs. These are operational signals, not a substitute for verifying Firebase projection state or outbox reconciliation. Avoid logging bearer tokens, service-account JSON, employee personal data, or full event payloads.
