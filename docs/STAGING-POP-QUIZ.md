# SOPPulse staging Worker setup

This guide prepares the dedicated staging Workers for the Online Pop Quiz. It does not deploy production Workers and does not touch production Firebase data.

## 1. Create an isolated Firebase project

Create a **new Firebase project** for testing (for example, `soppulse-staging`) and keep it on the **Spark plan**. Do not attach a billing account. This is separate from the production project, so it gets its own default Realtime Database without requiring a second database instance inside production.

In the new project:
- Enable Firebase Authentication and the sign-in providers used by the staging app (for example, Email/Password).
- Create its one default Realtime Database in **locked mode**.
- Register a Web App and copy its Firebase config values.
- Create only synthetic staging SPV, Admin, and employee accounts; record their Firebase UIDs for the allowlists.
- Create a staging-only service account for the Ledger projector and grant only the database access it needs.

Do not import production employee records, reuse production credentials, or use the production database URL. Copy the staging Firebase Project ID, default Realtime Database URL, and Web API key. Spark Realtime Database has usage caps (including 100 simultaneous connections); exceeding a Spark quota can temporarily disable that product for the project, rather than automatically charging you.

## 2. Prepare a dedicated Cloudflare staging environment

In GitHub repository Settings → Environments, create an environment named `staging`.

Add these environment variables:

| Variable | Value |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| `STAGING_APP_ORIGIN` | Exact HTTPS origin allowed to call staging API |
| `STAGING_FIREBASE_PROJECT_ID` | Staging Firebase Project ID |
| `STAGING_FIREBASE_DATABASE_URL` | Staging RTDB root URL |
| `STAGING_SPV_AUTH_URL` | Full workers.dev URL for `soppulse-spv-auth-staging` |
| `STAGING_LEDGER_PROJECTOR_URL` | Full workers.dev URL for `soppulse-ledger-projector-staging` |
| `STAGING_SPV_UID_ALLOWLIST` | Comma-separated Firebase UIDs of test SPVs |
| `STAGING_ADMIN_UID_ALLOWLIST` | Comma-separated Firebase UIDs of test Admins |

Add these environment secrets:

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token limited to Workers deployment for this account |
| `STAGING_FIREBASE_API_KEY` | Web API key from the staging Firebase project |
| `STAGING_FIREBASE_SERVICE_ACCOUNT_JSON` | Dedicated staging-only service-account JSON with the RTDB access required by the projector |
| `STAGING_LEDGER_PROJECTOR_TOKEN` | Long random token shared only by the two staging Workers |

Never put private keys, API tokens, or service-account JSON in source control or chat. Do not reuse production credentials.

The two Worker URLs must use the exact staging Worker names. The auth Worker URL is configured as `STAGING_SPV_AUTH_URL`; the projector URL is configured as `STAGING_LEDGER_PROJECTOR_URL`. These URLs must match the Cloudflare workers.dev subdomain assigned to the account.

## 3. Deploy only staging

After the Firebase project, test accounts, Cloudflare secrets, and environment variables are ready:

1. Open GitHub Actions.
2. Select **Deploy SOPPulse staging Workers**.
3. Choose **Run workflow** on the `main` branch.
4. Confirm the job targets the GitHub Environment named `staging`.

The workflow has a manual trigger only. It deploys the two explicitly named staging Worker configs. It refuses missing settings, non-Firebase database hosts, and Worker URLs that do not contain the staging Worker names.

## 4. Run the Pop Quiz integration test

Use only synthetic staging accounts and test data:

1. Sign in as an allowlisted SPV and publish a multiple-choice quiz.
2. Sign in as a test employee and read the quiz; verify no answer key is returned.
3. Submit a wrong answer; verify 0 points and no negative Ledger event.
4. Submit a correct answer from another test employee; verify exactly +5 in the server Ledger and projected employee balance.
5. Retry the same submission; verify it is rejected/idempotent and no second +5 event appears.
6. Verify the SPV result list shows correct/wrong outcomes and points.
7. Verify a quiz cannot be edited after the first attempt and is no longer active after the date boundary or store closure.
8. Inspect Worker logs and the staging RTDB projection path for errors or duplicate events.

A successful GitHub Actions deployment is not proof that the end-to-end integration works. Production deployment remains a separate decision and requires explicit approval after these checks pass.
