import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync('.github/workflows/deploy-production-workers.yml', 'utf8');

assert.match(workflow, /confirm_production_deploy/);
assert.match(workflow, /DEPLOY SOPPULSE PRODUCTION/);

assert.match(workflow, /FB_SERVICE_ACCOUNT:\s*\$\{\{\s*secrets\.FIREBASE_SERVICE_ACCOUNT_JSON\s*\}\}/);
assert.match(workflow, /if \[ -z "\$\{!name\}" \]/);
assert.match(workflow, /ledger\s*=\s*service_account\("FB_SERVICE_ACCOUNT"\)/);
assert.match(workflow, /attendance\s*=\s*service_account\("ATTENDANCE_SERVICE_ACCOUNT"\)/);
assert.match(workflow, /FB_PROJECT_ID=.*FB_SERVICE_ACCOUNT/);
assert.match(workflow, /echo "FB_PROJECT_ID=\$FB_PROJECT_ID" >> "\$GITHUB_ENV"/);
assert.doesNotMatch(workflow, /vars\.FIREBASE_PROJECT_ID/);
assert.match(workflow, /value\["project_id"\]\s*!=\s*project/);
assert.match(workflow, /secret put FIREBASE_ATTENDANCE_SERVICE_ACCOUNT_JSON --config wrangler\.spv-auth\.toml/);
assert.match(workflow, /Generate internal Ledger token/);
assert.match(workflow, /openssl rand -hex 32/);
assert.doesNotMatch(workflow, /secrets\.LEDGER_PROJECTOR_TOKEN/);
assert.match(workflow, /ATTENDANCE_SERVICE_ACCOUNT:\s*\$\{\{\s*secrets\.ATTENDANCE_WORKER_KEY\s*\}\}/);
assert.match(workflow, /ledger\["client_email"\]\s*==\s*attendance\["client_email"\]/);
assert.match(workflow, /FIREBASE_API_KEY --config wrangler\.spv-auth\.toml/);
assert.match(workflow, /LEDGER_PROJECTOR_TOKEN --config wrangler\.spv-auth\.toml/);
assert.match(workflow, /wrangler deploy --config wrangler\.ledger-projector\.toml/);
assert.match(workflow, /wrangler deploy --config wrangler\.spv-auth\.toml/);

console.log('Production Worker deployment configuration guards passed.');

assert.doesNotMatch(workflow, /vars\.APP_ORIGIN/);
assert.match(workflow, /APP_ORIGIN: https:\/\/irwnsyh109\.github\.io/);

assert.doesNotMatch(workflow, /vars\.SPV_AUTH_URL|vars\.LEDGER_PROJECTOR_URL/);
assert.doesNotMatch(workflow, /workers\/subdomain/);
assert.match(workflow, /CF_WORKERS_SUBDOMAIN="soppulse"/);
assert.match(workflow, /c1c62256815e842654c676dbbf3ae4d8/);
assert.doesNotMatch(workflow, /vars\.CLOUDFLARE_ACCOUNT_ID/);
assert.match(workflow, /CF_ACCOUNT_ID.*\[a-f0-9\]\{32\}/);
assert.match(workflow, /SPV_AUTH_URL="https:\/\/soppulse-spv-auth\.\$CF_WORKERS_SUBDOMAIN\.workers\.dev"/);
assert.match(workflow, /LEDGER_PROJECTOR_URL="https:\/\/soppulse-ledger-projector\.\$CF_WORKERS_SUBDOMAIN\.workers\.dev"/);
assert.match(workflow, /echo "SPV_AUTH_URL=\$SPV_AUTH_URL" >> "\$GITHUB_ENV"/);
assert.match(workflow, /echo "LEDGER_PROJECTOR_URL=\$LEDGER_PROJECTOR_URL" >> "\$GITHUB_ENV"/);