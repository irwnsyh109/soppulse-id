'use strict';

const assert = require('node:assert/strict');

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-soppulse';
const AUTH_URL = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const DB_URL = 'http://127.0.0.1:9000';
const DB_NAMESPACES = [PROJECT_ID + '-default-rtdb'];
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

async function databaseRequest(path, method, value, authToken, namespace) {
  const query = new URLSearchParams({ ns: namespace || DB_NAMESPACES[0], auth: authToken || '' });
  const response = await fetch(DB_URL + '/' + path + '.json?' + query.toString(), {
    method: method || 'GET',
    headers: { 'content-type': 'application/json' },
    ...(value === undefined ? {} : { body: JSON.stringify(value) })
  });
  const body = await response.json();
  return { ok: response.ok, status: response.status, body };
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
  const admin = await createAuthUser('ledger-admin@example.test');
  const employee = await createAuthUser('emp001@karyawan.soppulse.app');
  const pending = await createAuthUser('emp003@karyawan.soppulse.app');
  const mismatch = await createAuthUser('emp002@karyawan.soppulse.app');

  const now = Date.now();
  const periodKey = jakartaPeriod();
  const seedData = {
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
  };
  for (const namespace of DB_NAMESPACES) {
    const seed = await databaseRequest('', 'PUT', seedData, admin.token, namespace);
    assert.equal(seed.ok, true, 'Emulator seed failed for ' + namespace + ': ' + JSON.stringify(seed.body));
  }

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

  const concurrentPayload = {
    ...payload,
    sourceId: 'EMULATOR-QUIZ-CONCURRENT',
    sessionId: 'EMULATOR-QUIZ-CONCURRENT',
    idempotencyKey: PERIOD_ID + '|pop_quiz_session|EMULATOR-QUIZ-CONCURRENT|employee|EMP-001'
  };
  const concurrentResults = await Promise.all([
    call('commitPointLedgerTransaction', admin.token, concurrentPayload),
    call('commitPointLedgerTransaction', admin.token, concurrentPayload)
  ]);
  assert.ok(concurrentResults.every(x => x.body.result?.status === 'committed'), 'both concurrent retries should resolve to the committed transaction');
  assert.equal(concurrentResults.filter(x => x.body.result?.created === true).length, 1, 'exactly one concurrent request should create the transaction');
  assert.equal(concurrentResults.filter(x => x.body.result?.created === false).length, 1, 'the other concurrent request should resolve as an idempotent retry');

  const transactionSnapshots = await Promise.all(DB_NAMESPACES.map(async namespace => {
    const result = await databaseRequest('soppulse_points_v1/transactions', 'GET', undefined, admin.token, namespace);
    return { namespace, count: Object.keys(result.body || {}).length };
  }));
  assert.equal(transactionSnapshots.reduce((sum, item) => sum + item.count, 0), 2, 'sequential and concurrent idempotent retries must leave exactly two distinct ledger transactions');
  const activeNamespace = transactionSnapshots.find(item => item.count === 1).namespace;

  const nonAdminWrite = await call('commitPointLedgerTransaction', employee.token, {
    ...payload,
    sourceId: 'EMPLOYEE-ILLEGAL-WRITE',
    idempotencyKey: PERIOD_ID + '|illegal'
  });
  assert.ok(nonAdminWrite.body.error, 'non-admin ledger write must be denied');

  const summary = await call('getMyPointSummary', employee.token);
  assert.equal(summary.body.result?.status, 'active', 'approved employee summary should succeed: ' + JSON.stringify(summary.body));
  assert.equal(summary.body.result?.employeeId, 'EMP-001');
  assert.equal(summary.body.result?.todayNet, 8);
  assert.equal(summary.body.result?.monthNet, 8);

  const pendingSummary = await call('getMyPointSummary', pending.token);
  assert.ok(pendingSummary.body.error, 'pending employee must not read ledger summary');

  const mismatchedSummary = await call('getMyPointSummary', mismatch.token);
  assert.ok(mismatchedSummary.body.error, 'approved UID mapped to a different empId must be denied');

  const directWrite = await databaseRequest(
    'soppulse_points_v1/transactions/forged',
    'PUT',
    { amount: 999, subjectId: 'EMP-002' },
    employee.token,
    activeNamespace
  );
  assert.equal(directWrite.ok, false, 'employee direct ledger write must be denied by emulator rules: ' + JSON.stringify(directWrite));

  const directRead = await databaseRequest('soppulse_points_v1/transactions', 'GET', undefined, employee.token, activeNamespace);
  assert.ok(
    !directRead.ok || directRead.body === null,
    'employee direct ledger read must not expose transaction data: ' + JSON.stringify(directRead)
  );

  console.log('PASS: Firebase Emulator integration tests (11 security/idempotency assertions)');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
