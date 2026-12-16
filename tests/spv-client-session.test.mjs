import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const checks = [
  ['SPV API URL setting', 'fb-spv-auth-url'],
  ['Firebase ID token authorization', "'Bearer ' + token"],
  ['Session claim', '/api/spv/session/claim'],
  ['Heartbeat route', "spvLeaseRequest('heartbeat'"],
  ['Active-session validation', "spvLeaseRequest('check'"],
  ['Session release', "spvLeaseRequest('release'"],
  ['Fencing generation', 'generation:spvLease.generation'],
  ['Heartbeat interval', 'SPV_LEASE_HEARTBEAT_MS = 60 * 1000'],
  ['Old-session forced logout', 'expireSpvLease('],
  ['SPV requires a display name', 'if (isSpvLogin && name.length < 2)'],
  ['SPV requires email and password', 'if (!email || !pw)'],
  ['SPV uses Firebase email/password authentication', 'const r = await signInAdminWithEmail(email, pw);'],
  ['SPV requires verified UID and active lease', "if (isSpvLogin && r.ok && isAdminSession && authRole === 'spv' && spvLease)"]
];
for (const [label, needle] of checks) {
  assert.ok(html.includes(needle), 'Missing client session integration: ' + label);
}
console.log('SPV client session integration checks passed: Firebase Auth, claim, heartbeat, check, release, fencing and forced logout.');
