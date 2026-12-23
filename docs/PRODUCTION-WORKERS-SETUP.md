# SOPPulse production Worker deployment preparation

This workflow deploys the production SPV Auth, Ledger Projector, and daily rollover Workers only after an explicit manual confirmation. It does **not** run the score reset or modify employee scoring data by itself.

## Cloudflare setup (Free plan)

1. Create/sign in to Cloudflare and open Workers & Pages. Keep the account on the Free plan; do not add a paid plan.
2. Create a scoped API token with Workers Scripts: Edit and Account Settings: Read for the correct account. Keep the token in GitHub Actions secrets only.
3. Note the Cloudflare Account ID.
4. Confirm the production Worker names in the repository configs: `soppulse-spv-auth` and `soppulse-ledger-projector`.

## GitHub environment

In repository Settings → Environments, create an environment named `production`. Add required reviewers if the repository/account offers that protection.

Add these environment variables:
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare Account ID.
- `APP_ORIGIN`: exact HTTPS origin of the SOPPulse GitHub Pages app (origin only, no path).
- `FIREBASE_DATABASE_URL`: exact production RTDB root URL.
- `SPV_AUTH_URL`: full HTTPS workers.dev URL for `soppulse-spv-auth`.
- `LEDGER_PROJECTOR_URL`: full HTTPS workers.dev URL for `soppulse-ledger-projector`.
- `SPV_UID_ALLOWLIST`: comma-separated Firebase Auth UIDs for approved SPV identities.
- `ADMIN_UID_ALLOWLIST`: comma-separated Firebase Auth UIDs for Admin identities. Keep this limited to the intended administrator.

Add these environment secrets:
- `CLOUDFLARE_API_TOKEN`: scoped Cloudflare API token.
- `FIREBASE_API_KEY`: production Firebase Web API key (not a service-account key).
- `FIREBASE_SERVICE_ACCOUNT_JSON`: dedicated service-account JSON for the Ledger projector and daily rollover, with only required RTDB access.

The workflow derives `FIREBASE_PROJECT_ID` from the Ledger service-account JSON and verifies its project binding. It also generates the internal Ledger token automatically; you do not need to create a GitHub secret for it. No separate attendance service account or attendance Worker endpoint is used. The same Firebase service account is installed as a secret on the daily rollover Worker.

Never place service-account JSON, private keys, API tokens, or the projector token in repository files, issues, or chat. Do not send credentials to the assistant.

## Deployment gate

After the environment variables/secrets have been added and independently checked against the production Firebase project, open GitHub Actions → **Deploy SOPPulse production Workers** → Run workflow on `main`. The required confirmation is exactly `DEPLOY SOPPULSE PRODUCTION`. This deploys the two Workers but does not execute the zero-score reset.

## Before the zero-score migration

Do not click the Admin reset yet. First:
1. Export a read-only backup of the production RTDB and retain it securely outside the repository.
2. Verify the app origin, Firebase project ID, RTDB host, Cloudflare Worker URLs, and allowlists.
3. Verify Worker health, Firebase authentication/account lookup, and the SPV lease flow.
4. Run the migration only after confirming the backup and the exact affected scoring paths. The reset is one-time and clears historical scoring data; it is not reversible from SOPPulse.

## Cost note

Cloudflare Workers Free and Firebase Spark can be used within their quotas. This workflow does not attach billing or upgrade Firebase. Monitor Cloudflare and Firebase usage; do not approve a paid upgrade without separate consent.
