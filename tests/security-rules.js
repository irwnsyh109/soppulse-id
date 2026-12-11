const fs = require('node:fs');
const assert = require('node:assert/strict');

const html = fs.readFileSync('index.html', 'utf8');
const adminMatch = html.match(/const ADMIN_COND = ("(?:\\\\.|[^"])*");/);
assert(adminMatch, 'ADMIN_COND must exist');
const adminCondition = JSON.parse(adminMatch[1]);

const rulesMatch = html.match(/const FIREBASE_RULES = `([\\s\\S]*?)`;/);
assert(rulesMatch, 'FIREBASE_RULES template must exist');
const jsonText = rulesMatch[1].replaceAll('${ADMIN_COND}', adminCondition);
const config = JSON.parse(jsonText);
const rules = config.rules;

assert(rules.soppulse_v11, 'soppulse_v11 rules must exist');
assert.equal(
  Object.hasOwn(rules.soppulse_v11, '.read'),
  false,
  'soppulse_v11 must not grant a broad parent-level read'
);
assert.equal(
  rules.soppulse_v11.employees['.read'],
  adminCondition,
  'employee directory reads must be restricted to verified admins'
);

for (const path of ['logs', 'requests', 'appeals', 'pointlog', 'audits']) {
  assert.equal(
    rules.soppulse_v11[path]['.read'],
    adminCondition,
    path + ' reads must be restricted to verified admins'
  );
}

assert.equal(rules.soppulse_admins['$uid']['.write'], false,
  'clients must not be able to grant themselves admin status');
assert.equal(rules.soppulse_employee_qr['.read'], true,
  'public QR token read is intentional for the employee QR entry flow');

for (const path of ['soppulse_members_v11', 'soppulse_attendance_v11', 'soppulse_employee_requests_v11', 'soppulse_notifications_v1']) {
  assert(rules[path], path + ' rules must exist');
}

console.log('Firebase Rules structure checks passed.');
