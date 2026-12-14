import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const auth=readFileSync(new URL('../wrangler.spv-auth.staging.toml',import.meta.url),'utf8');
const projector=readFileSync(new URL('../wrangler.ledger-projector.staging.toml',import.meta.url),'utf8');
const legacyAuth=readFileSync(new URL('../wrangler.spv-auth.toml',import.meta.url),'utf8');

assert.match(auth,/name = "soppulse-spv-auth-staging"/);
assert.match(projector,/name = "soppulse-ledger-projector-staging"/);
assert.match(auth,/class_name = "OperationalStore"/);
assert.match(auth,/APP_ORIGIN = "https:\/\/SET_STAGING_APP_ORIGIN"/);
assert.match(auth,/FIREBASE_PROJECT_ID = "SET_STAGING_FIREBASE_PROJECT_ID"/);
assert.match(auth,/FIREBASE_DATABASE_URL = "https:\/\/SET_STAGING_FIREBASE_DATABASE_HOST"/);
assert.match(projector,/FIREBASE_DATABASE_URL = "https:\/\/SET_STAGING_FIREBASE_DATABASE_HOST"/);
assert.match(projector,/LEDGER_OUTBOX_API_URL = "https:\/\/SET_STAGING_SPV_AUTH_WORKER_HOST"/);
assert.match(projector,/crons = \["\*\/5 \* \* \* \*"/);
assert.match(auth,/SPV_UID_ALLOWLIST = ""/);
assert.match(auth,/ADMIN_UID_ALLOWLIST = ""/);
assert.doesNotMatch(auth,/irwnsyh109\.github\.io/);
assert.doesNotMatch(legacyAuth,/irwnsyh109\.github\.io/);
assert.doesNotMatch(auth,/CLOUDFLARE_API_TOKEN|private_key|BEGIN PRIVATE KEY/);
assert.doesNotMatch(projector,/CLOUDFLARE_API_TOKEN|private_key|BEGIN PRIVATE KEY/);
console.log('Staging Worker templates are isolated, placeholder-only, and contain no production app origin or credentials.');
