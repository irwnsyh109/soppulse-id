'use strict';

const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('../functions/node_modules/firebase-admin/app');
const { getDatabase } = require('../functions/node_modules/firebase-admin/database');

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-soppulse';
const AUTH_URL = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const DB_URL = 'http://127.0.0.1:9000';
const FUNCTIONS_URL = 'http://127.0.0.1:5001/' + PROJECT_ID + '/us-central1';
const PERIOD_ID = 'emulator-test-period';

async function createAuthUser(email) {
  const response = await fetch(AUTH_URL + '/accounts:signUp?key=fake-api-key', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Emulator-Test-123!', returnSecureToken: true })
  });
  const body = await response.json();
  assert.equal(response.ok, true, 'Auth Emulator sign-up failed: ' + JSON.stringify(body));
  return { uid: body.localId, token: body.idToken };
}

async function call(name, token, data) {
  const response = await fetch(FUNCTIONS_URL + '/' + name, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {})
    },
    body: JSON.stringify({ data: data || {} })
  });
  return { httpStatus: response.status, body: await response.json() };
}

function jakartaPeriod() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit'
  }).formatToParts(new Date());
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return p.year + '-' + p.month;
}

async function main() {
  const adminApp = initializeApp({
    projectId: PROJECT_ID,
    databaseURL: 'http://127.0.0.1:9000?ns=' + PROJECT_ID + '-default-rtdb'
  }, 'ledger-emulator-test');
  const db = getDatabase(adminApp);

  const admin = await createAuthUser('ledger-admin@example.test');
  const employee = await createAuthUser('emp001@karyawan.soppulse.app');
  const pending = await createAuthUser('emp003@karyawan.soppulse.app');
  const mismatch = await createAuthUser('emp002@karyawan.soppulse.app');

  const now = Date.now();
  const periodKey = jakartaPeriod();
  await db.ref().set({
    soppulse_admins: { [admin.uid]: true },
    soppulse_v11: {
      employees: {
        'EMP-001': { id: 'EMP-001', name: 'Employee One' },
        'EMP-002': { id: 'EMP-002', name: 'Employee Two' },
        'EMP-003': { id: 'EMP-003', name: 'Employee Three' }
      }
    },
    soppulse_members_v11: {
      [employee.uid]: { status: 'approved', empId: 'EMP-001', ts: now },
      [pending.uid]: { status: 'pending', empId: 'EMP-003', ts: now },
      [mismatch.uid]: { status: 'approved', empId: 'EMP-001', ts: now }
    },
    soppulse_points_v1: {
      config: { migration: { status: 'active', activePeriod: PERIOD_ID, cutoverAt: 1 } }
    }
  });

  const payload = {
    subjectType: 'employee',
    subjectId: 'EMP-001',
    sourceType: 'pop_quiz_session',
    sourceId: 'EMULATOR-QUIZ-001',
    sessionId: 'EMULATOR-QUIZ-001',
    amount: 4,
    reason: 'Emulator integration test',
    createdAt: now,
    periodKey,
    migrationPeriod: PERIOD_ID,
    idempotencyKey: PERIOD_ID + '|pop_quiz_session|EMULATOR-QUIZ-001|employee|EMP-001'
  };

  const committed = await call('commitPointLedgerTransaction', admin.token, payload);
  assert.equal(committed.body.result?.status, 'committed', 'admin callable commit should succeed: ' + JSON.stringify(committed.body));
  assert.equal(committed.body.result?.created, true);

  const duplicate = await call('commitPointLedgerTransaction', admin.token, payload);
  assert.equal(duplicate.body.result?.created, false, 'idempotent retry must not create another transaction');
  assert.equal(
    Object.keys((await db.ref('soppulse_points_v1/transactions').get()).val() || {}).length,
    1,
    'idempotent retry must leave exactly one ledger transaction'
  );

  const nonAdminWrite = await call('commitPointLedgerTransaction', employee.token, {
    ...payload,
    sourceId: 'EMPLOYEE-ILLEGAL-WRITE',
    idempotencyKey: PERIOD_ID + '|illegal'
  });
  assert.ok(nonAdminWrite.body.error, 'non-admin ledger write must be denied');

  const summary = await call('getMyPointSummary', employee.token);
  assert.equal(summary.body.result?.status, 'active', 'approved employee summary should succeed: ' + JSON.stringify(summary.body));
  assert.equal(summary.body.result?.employeeId, 'EMP-001');
  assert.equal(summary.body.result?.todayNet, 4);
  assert.equal(summary.body.result?.monthNet, 4);

  const pendingSummary = await call('getMyPointSummary', pending.token);
  assert.ok(pendingSummary.body.error, 'pending employee must not read ledger summary');

  const mismatchedSummary = await call('getMyPointSummary', mismatch.token);
  assert.ok(mismatchedSummary.body.error, 'approved UID mapped to a different empId must be denied');

  const directRead = await fetch(DB_URL + '/soppulse_points_v1.json?ns=' + PROJECT_ID + '&auth=' + employee.token);
  assert.equal(directRead.ok, false, 'employee direct ledger read must be denied by emulator rules');

  const directWrite = await fetch(DB_URL + '/soppulse_points_v1/transactions/forged.json?ns=' + PROJECT_ID + '&auth=' + employee.token, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ amount: 999, subjectId: 'EMP-002' })
  });
  assert.equal(directWrite.ok, false, 'employee direct ledger write must be denied by emulator rules');

  console.log('PASS: Firebase Emulator integration tests (8 security/idempotency assertions)');
  await deleteApp(adminApp);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
