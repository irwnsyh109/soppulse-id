# SOPPulse SPV Session API

The SPV browser client requires this Worker URL in Admin Settings → Firebase → **SPV Session API URL**.

## Configure and deploy

1. Use a **dedicated staging Firebase project** and a **staging-only app origin**. Edit `wrangler.spv-auth.toml` and replace all placeholders: `SET_FIREBASE_PROJECT_ID`, `SET_FIREBASE_DATABASE_HOST`, `SET_LEDGER_PROJECTOR_WORKER_HOST`, and `SET_STAGING_APP_ORIGIN`. Set `APP_ORIGIN` to the exact HTTPS origin serving the staging copy of the app (scheme + hostname only; no path or trailing slash). The template intentionally has no production origin as its default.
2. Keep `workers_dev = true` for the isolated test endpoint. Do not add production routes or point this Worker at the production Firebase project.
3. Install/authenticate Wrangler in the deployment environment, then set the Firebase Web API key for the **staging project** as a Worker secret:

   ```sh
   npx wrangler secret put FIREBASE_API_KEY --config wrangler.spv-auth.toml
   ```

4. Set only dedicated staging Firebase Auth UIDs in `SPV_UID_ALLOWLIST` and `ADMIN_UID_ALLOWLIST` under `[vars]`. Use Firebase Authentication UIDs, comma-separated; do not use email addresses.
5. Deploy only after reviewing the resolved staging values:

   ```sh
   npx wrangler deploy --config wrangler.spv-auth.toml
   ```

6. Copy the deployed staging `workers.dev` origin (no path or trailing slash) into the staging app's Admin Settings → Firebase → SPV Session API URL, then save/reconnect the staging Firebase project.

## Session behavior

- The Worker verifies Firebase ID token signature, issuer, audience, account status, disabled status, revocation timestamp, and UID allowlist.
- A claim is keyed by the verified Firebase UID in the shared `OperationalStore` Durable Object.
- Each new claim advances a fencing generation. A previous device cannot heartbeat, check, release, or commit a ledger event using its stale tuple.
- Browser heartbeat runs every 60 seconds against a five-minute lease. A stale-session response signs out the old browser.
- No Firebase employee records, point history, PIN, or operational data are deleted by this session integration.

The Worker is not deployed by committing this configuration. Deployment and the Firebase UID allowlists must be completed in the Cloudflare account before SPV login is enabled.

## Optional one-click GitHub Actions deployment

The repository includes a manual workflow at **Actions → Deploy SPV Session API → Run workflow**. Before running it, add these repository settings in **Settings → Secrets and variables → Actions**:

**Secrets**
- `CLOUDFLARE_API_TOKEN`: Cloudflare API token with permission to deploy Workers and manage Worker secrets for this account.
- `FIREBASE_API_KEY`: the Firebase Web API key for the project.

**Repository variables**
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare account ID.
- `FIREBASE_PROJECT_ID`: exact Firebase project ID.
- `SPV_UID_ALLOWLIST`: comma-separated Firebase UIDs allowed to log in as SPV.
- `ADMIN_UID_ALLOWLIST`: comma-separated Firebase UIDs allowed to log in as Admin (these accounts can also use SPV routes).

Run the workflow manually after saving these settings. It validates required values, uploads the Firebase API key as a Worker secret, and deploys the Worker with the project ID and UID allowlists. Never paste Cloudflare tokens, Firebase passwords, or private keys into chat or commit them to the repository.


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
