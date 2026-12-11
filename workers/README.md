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
