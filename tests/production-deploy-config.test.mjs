import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const workflow = readFileSync('.github/workflows/deploy-production-workers.yml', 'utf8');

assert.match(workflow, /confirm_production_deploy/);
assert.match(workflow, /DEPLOY SOPPULSE PRODUCTION/);

assert.match(workflow, /FB_SERVICE_ACCOUNT:\s*\$\{\{\s*secrets\.FIREBASE_SERVICE_ACCOUNT_JSON\s*\}\}/);
assert.match(workflow, /for name in CF_API_TOKEN CF_ACCOUNT_ID FB_DATABASE_URL SPV_UIDS ADMIN_UIDS FB_API_KEY FB_SERVICE_ACCOUNT; do/);
assert.match(workflow, /if \[ -z "\$\{!name\}" \]/);
assert.match(workflow, /service_account\("FB_SERVICE_ACCOUNT"\)/);
assert.match(workflow, /FB_PROJECT_ID=.*FB_SERVICE_ACCOUNT/);
assert.match(workflow, /echo "FB_PROJECT_ID=\$FB_PROJECT_ID" >> "\$GITHUB_ENV"/);
assert.doesNotMatch(workflow, /vars\.FIREBASE_PROJECT_ID/);
assert.match(workflow, /value\["project_id"\]\s*!=\s*project/);
assert.match(workflow, /openssl", "pkey", "-in"/);
assert.doesNotMatch(workflow, /ATTENDANCE_SERVICE_ACCOUNT|FIREBASE_ATTENDANCE_SERVICE_ACCOUNT_JSON|ATTENDANCE_WORKER_KEY/);
assert.match(workflow, /Generate internal Ledger token/);
assert.match(workflow, /openssl rand -hex 32/);
assert.doesNotMatch(workflow, /secrets\.LEDGER_PROJECTOR_TOKEN/);
assert.match(workflow, /FIREBASE_API_KEY --config wrangler\.spv-auth\.toml/);
assert.match(workflow, /LEDGER_PROJECTOR_TOKEN --config wrangler\.spv-auth\.toml/);
assert.match(workflow, /wrangler deploy --config wrangler\.ledger-projector\.toml/);
assert.match(workflow, /wrangler deploy --config wrangler\.spv-auth\.toml/);
assert.match(workflow, /secret put FIREBASE_SERVICE_ACCOUNT_JSON --config wrangler\.toml/);
assert.match(workflow, /wrangler deploy --config wrangler\.toml/);

const projectorConfig = readFileSync('wrangler.ledger-projector.toml', 'utf8');
assert.match(projectorConfig, /\[observability\][\s\S]*enabled = true/, 'Ledger projector must publish Worker logs and traces to Cloudflare observability');
const spvAuthConfig = readFileSync('wrangler.spv-auth.toml', 'utf8');
assert.match(spvAuthConfig, /\[observability\][\s\S]*enabled = true/, 'SPV auth Worker must retain Cloudflare observability');
const dailyRolloverConfig = readFileSync('wrangler.toml', 'utf8');
assert.match(dailyRolloverConfig, /\[observability\][\s\S]*enabled = true/, 'daily rollover Worker must retain Cloudflare observability');

console.log('Production Worker deployment configuration guards passed.');

assert.doesNotMatch(workflow, /vars\.APP_ORIGIN/);
assert.match(workflow, /APP_ORIGIN: https:\/\/irwnsyh109\.github\.io/);

assert.doesNotMatch(workflow, /vars\.SPV_AUTH_URL|vars\.LEDGER_PROJECTOR_URL/);
assert.doesNotMatch(workflow, /workers\/subdomain/);
assert.match(workflow, /CF_WORKERS_SUBDOMAIN="soppulse"/);
assert.match(workflow, /c1c62256815e842654c676db6f3ae4d8/);
assert.doesNotMatch(workflow, /vars\.CLOUDFLARE_ACCOUNT_ID/);
assert.match(workflow, /CF_ACCOUNT_ID.*\[a-f0-9\]\{32\}/);
assert.match(workflow, /SPV_AUTH_URL="https:\/\/soppulse-spv-auth\.\$CF_WORKERS_SUBDOMAIN\.workers\.dev"/);
assert.match(workflow, /LEDGER_PROJECTOR_URL="https:\/\/soppulse-ledger-projector\.\$CF_WORKERS_SUBDOMAIN\.workers\.dev"/);
assert.match(workflow, /echo "SPV_AUTH_URL=\$SPV_AUTH_URL" >> "\$GITHUB_ENV"/);
assert.match(workflow, /echo "LEDGER_PROJECTOR_URL=\$LEDGER_PROJECTOR_URL" >> "\$GITHUB_ENV"/);
assert.equal(existsSync('.github/workflows/deploy-spv-auth.yml'), false, 'legacy unguarded SPV deployment workflow must remain retired');
const rolloverConfig = readFileSync('wrangler.toml', 'utf8');
assert.ok(rolloverConfig.includes('crons = ["0 17 * * *", "10 17 * * *"]'), 'daily rollover must retain its two WIB-aligned retry triggers');
