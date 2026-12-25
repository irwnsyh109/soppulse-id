# SOPPulse production Worker deployment preparation

This workflow deploys the production SPV Auth, Ledger Projector, and daily rollover Workers only after an explicit manual confirmation. It does **not** run the score reset or modify employee scoring data by itself.

## Cloudflare setup (Free plan)

1. Create/sign in to Cloudflare and open Workers & Pages. Keep the account on the Free plan; do not add a paid plan.
2. Create a scoped API token with Workers Scripts: Edit and Account Settings: Read for the correct account. Keep the token in GitHub Actions secrets only.
3. Note the Cloudflare Account ID.
4. Confirm the production Worker names in the repository configs: `soppulse-spv-auth`, `soppulse-ledger-projector`, and `soppulse-daily-rollover`.

## GitHub environment

In repository Settings → Environments, create an environment named `production`. Add required reviewers if the repository/account offers that protection.

Add these environment variables (the workflow reads them from the `production` environment):
- `FIREBASE_DATABASE_URL`: exact production RTDB root URL.
- `SPV_UID_ALLOWLIST`: comma-separated Firebase Auth UIDs for approved SPV identities.
- `ADMIN_UID_ALLOWLIST`: comma-separated Firebase Auth UIDs for Admin identities. Keep this limited to the intended administrator.

Add these environment secrets:
- `CF_API_TOKEN` or `CLOUDFLARE_API_TOKEN`: scoped Cloudflare API token.
- `FIREBASE_API_KEY`: production Firebase Web API key (not a service-account key).
- `FIREBASE_SERVICE_ACCOUNT_JSON`: dedicated service-account JSON for the Ledger projector and daily rollover, with only required RTDB access.

The workflow currently pins the Cloudflare Account ID, workers.dev subdomain, and GitHub Pages app origin in the workflow file. Verify those values against the intended Cloudflare account before dispatching. It derives `FIREBASE_PROJECT_ID` from the service-account JSON and verifies its project binding. It generates the internal Ledger token automatically. The same Firebase service account is installed on the daily rollover Worker; there is no separate attendance service account or attendance Worker endpoint.

Never place service-account JSON, private keys, API tokens, or the projector token in repository files, issues, or chat. Do not send credentials to the assistant.

## Firebase Rules update (separate from Worker deployment)

The Worker workflow does not publish Realtime Database Rules. The current app contains the access-controlled Rules template and no longer defines attendance or employee-QR token paths.

Before publishing:
1. Export a backup of the current Realtime Database data and save a copy of the current Rules outside the repository.
2. Confirm the Firebase project and RTDB instance are the production ones.
3. In SOPPulse Admin settings, use **Salin** beside the **Rules** panel. In Firebase Console → Realtime Database → Rules, review and publish the copied template.
4. Test employee sign-up/login, employee self-profile access, SPV/Admin access, scoring, audit, requests, announcements, and notifications.

Publishing Rules is separate from deploying Workers. It does not delete legacy attendance data; those old records remain untouched unless an Admin deliberately removes them in Firebase.

## Deployment gate

After the environment variables/secrets have been added and independently checked against the production Firebase project, confirm the production backup and exact Worker targets, then open GitHub Actions → **Deploy SOPPulse production Workers** → Run workflow on `main`. The required confirmation is exactly `DEPLOY SOPPULSE PRODUCTION`. This deploys SPV Auth, Ledger Projector, and the daily rollover Worker. It does not execute the zero-score reset or publish Firebase Rules.
 
## Before the zero-score migration

Do not click the Admin reset yet. First:
1. Export a read-only backup of the production RTDB and retain it securely outside the repository.
2. Verify the app origin, Firebase project ID, RTDB host, Cloudflare Worker URLs, and allowlists.
3. Verify Worker health, Firebase authentication/account lookup, and the SPV lease flow.
4. Do not run the zero-score migration as part of source cleanup. It is a separate destructive one-time operation that clears historical scoring data and requires a separate explicit approval.

## Cost note

Cloudflare Workers Free and Firebase Spark can be used within their quotas. This workflow does not attach billing or upgrade Firebase. Monitor Cloudflare and Firebase usage; do not approve a paid upgrade without separate consent.
