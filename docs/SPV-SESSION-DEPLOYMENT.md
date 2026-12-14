# SOPPulse SPV Session API

The SPV browser client requires this Worker URL in Admin Settings → Firebase → **SPV Session API URL**.

## Configure and deploy

1. Use a **dedicated staging Firebase project** and a **staging-only app origin**. Edit `wrangler.spv-auth.staging.toml` and replace all placeholders: `SET_STAGING_FIREBASE_PROJECT_ID`, `SET_STAGING_FIREBASE_DATABASE_HOST`, `SET_STAGING_LEDGER_PROJECTOR_WORKER_HOST`, and `SET_STAGING_APP_ORIGIN`. Set `APP_ORIGIN` to the exact HTTPS origin serving the staging copy of the app (scheme + hostname only; no path or trailing slash). The template intentionally has no production origin as its default.
2. Keep `workers_dev = true` for the isolated test endpoint. Do not add production routes or point this Worker at the production Firebase project.
3. Install/authenticate Wrangler in the deployment environment, then set the Firebase Web API key for the **staging project** as a Worker secret:

   ```sh
   npx wrangler secret put FIREBASE_API_KEY --config wrangler.spv-auth.staging.toml
   ```

4. Set only dedicated staging Firebase Auth UIDs in `SPV_UID_ALLOWLIST` and `ADMIN_UID_ALLOWLIST` under `[vars]`. Use Firebase Authentication UIDs, comma-separated; do not use email addresses.
5. Deploy only after reviewing the resolved staging values:

   ```sh
   npx wrangler deploy --config wrangler.spv-auth.staging.toml
   ```

6. Copy the deployed staging `workers.dev` origin (no path or trailing slash) into the staging app's Admin Settings → Firebase → SPV Session API URL, then save/reconnect the staging Firebase project.

## Session behavior

- The Worker verifies Firebase ID token signature, issuer, audience, account status, disabled status, revocation timestamp, and UID allowlist.
- A claim is keyed by the verified Firebase UID in the shared `OperationalStore` Durable Object.
- Each new claim advances a fencing generation. A previous device cannot heartbeat, check, release, or commit a ledger event using its stale tuple.
- Browser heartbeat runs every 60 seconds against a five-minute lease. A stale-session response signs out the old browser.
- No Firebase employee records, point history, PIN, or operational data are deleted by this session integration.

The Worker is not deployed by committing this configuration. Deployment and the Firebase UID allowlists must be completed in the Cloudflare account before SPV login is enabled.

## Deployment workflow safety

The repository's existing manual GitHub Actions deployment workflow is not the staging workflow. Do not run it as part of staging setup; it targets the default Worker configuration. Use the explicit staging TOML files and the Wrangler commands below only after all staging values and secrets are provisioned and reviewed. Never add secrets to Git or chat.

## Ledger projector staging deployment

Use only `wrangler.ledger-projector.staging.toml`. Replace `SET_STAGING_FIREBASE_DATABASE_HOST` with the same staging RTDB host used by the staging SPV Worker, and replace `SET_STAGING_SPV_AUTH_WORKER_HOST` with the staging SPV auth Worker origin. Set these secrets on the staging projector Worker:

```sh
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON --config wrangler.ledger-projector.staging.toml
npx wrangler secret put LEDGER_PROJECTOR_TOKEN --config wrangler.ledger-projector.staging.toml
```

Set the exact same staging-only `LEDGER_PROJECTOR_TOKEN` on the staging SPV auth Worker:

```sh
npx wrangler secret put LEDGER_PROJECTOR_TOKEN --config wrangler.spv-auth.staging.toml
```

Only after the staging SPV Worker is deployed and its origin is known, update the projector config and deploy it:

```sh
npx wrangler deploy --config wrangler.ledger-projector.staging.toml
```

Do not use the production/default `wrangler.ledger-projector.toml` for staging. The five-minute cron is active after deployment, so the staging RTDB and outbox must be isolated before deploying this Worker.

## Staging isolation checklist (mandatory)

- The staging app must use a separate Firebase project and separate test accounts.
- `APP_ORIGIN` must exactly match the staging app origin. Never use the production GitHub Pages origin for a staging Worker.
- Use staging-only SPV/Admin UIDs. Keep allowlists empty until test accounts are provisioned.
- Use a separate staging Worker name/configuration and dedicated Durable Object namespace; do not point a test Worker at production bindings or databases.
- The Ledger projector must use the same staging Firebase RTDB and staging SPV auth Worker, with a dedicated staging `LEDGER_PROJECTOR_TOKEN` shared only between those two staging Workers.
- Use a dedicated least-privilege staging service account for the projector. Do not reuse the daily-rollover or production service account.
- Confirm the RTDB URL host and Firebase Project ID belong to the same staging project before deploying either Worker.
- Do not publish Firebase Rules, run a zero-score reset, acknowledge production outbox rows, or deploy production Workers as part of staging setup.

If the staging Firebase project, app origin, Worker names/bindings, and credentials are not all available and verified, stop before deployment. A successful local test or CI run is not permission to deploy.


The staging-specific Worker templates are `wrangler.spv-auth.staging.toml` and `wrangler.ledger-projector.staging.toml`. They use distinct Worker names and Durable Object namespaces. They intentionally contain placeholders and empty UID allowlists; they are not deployable until the owner provisions and verifies a dedicated staging Firebase project, staging app origin, test UIDs, and secrets.

## Separate Admin and SPV authorization

The browser now distinguishes the Worker-verified role instead of treating every operator as an Admin.

- **Admin:** UID must be present in the Worker `ADMIN_UID_ALLOWLIST` and `soppulse_admins/{uid} = true` in Firebase RTDB. Admin-only tools include account approval, user/access/security management, membership audit, disabled-account recovery, monthly archives, and score reset.
- **SPV:** UID must be present in the Worker `SPV_UID_ALLOWLIST` and `soppulse_spv_uids/{uid} = true` in Firebase RTDB. The RTDB registry value must be the boolean `true`, not the string `"true"`. Clients cannot write either role registry.
- Add or remove the same Firebase Authentication UID in both places. A mismatch intentionally fails closed. Never add an SPV UID to `soppulse_admins` as a workaround.
- Both roles use the same one-device Session Lease when entering the operational SPV workspace. The separate Admin Dashboard direct-login path remains Admin-only and read-only for operational writes until a lease is claimed.
- SPV operational access includes employee directory, attendance, daily operational logs, requests/appeals, Ledger read models, notifications, and announcements. SPV may publish announcements. Monthly archives, pending signup approvals, disabled-account recovery, Admin panels, employee account/profile mutations, and score reset remain Admin-only. Protected score, attendance, request, appeal, log, and audit mutations remain Worker/server-projected; the RTDB client Rules do not grant SPV direct write access to those records. SPV may directly publish announcements and issue permitted notifications through the scoped operator Rules.
- The Firebase Rules template in the app now contains `SPV_COND` and `OPERATOR_COND`. Review the generated JSON carefully before publishing it in Firebase Console. Editing or deploying the HTML does **not** publish Firebase Rules.
- The `soppulse_spv_uids` registry is self-readable by the matching UID and client-nonwritable. Provision it through a trusted Firebase Console/Admin SDK process only after the matching Worker allowlist entry is ready.

These source changes do not provision UIDs, publish active Firebase Rules, or deploy Cloudflare Workers. Keep those actions as separate reviewed release gates. Do not test SPV access against production until the Worker origin, allowlists, Firebase registry, and matching Rules have been reviewed together.

