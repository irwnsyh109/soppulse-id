# SOPPulse SPV Session API

The SPV browser client requires this Worker URL in Admin Settings → Firebase → **SPV Session API URL**.

## Configure and deploy

1. Edit `wrangler.spv-auth.toml` and replace `SET_FIREBASE_PROJECT_ID` with the exact Firebase Project ID. Keep `workers_dev = true` so Cloudflare provides a Worker HTTPS endpoint.
2. Install/authenticate Wrangler in the deployment environment, then set the Firebase Web API key as a Worker secret:

   ```sh
   npx wrangler secret put FIREBASE_API_KEY --config wrangler.spv-auth.toml
   ```

3. Set the Firebase Auth UIDs permitted to use SPV/admin operations in `SPV_UID_ALLOWLIST` and `ADMIN_UID_ALLOWLIST` under `[vars]`. Use Firebase Authentication UIDs, comma-separated; do not use email addresses.
4. Deploy:

   ```sh
   npx wrangler deploy --config wrangler.spv-auth.toml
   ```

5. Copy the deployed `workers.dev` origin (no path or trailing slash) into SOPPulse Admin Settings → Firebase → SPV Session API URL, then save/reconnect Firebase.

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
