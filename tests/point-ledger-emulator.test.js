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
  const spv = await createAuthUser('spv001@soppulse.test');
  const spv2 = await createAuthUser('spv002@soppulse.test');
  const spv3 = await createAuthUser('spv003@soppulse.test');

  const now = Date.now();
  const periodKey = jakartaPeriod();
  const seedData = {
    soppulse_admins: { [admin.uid]: true },
    soppulse_ledger_spv_writers: { [spv.uid]: true, [spv2.uid]: true },
    soppulse_v11: {
      employees: {
        'EMP-001': { id: 'EMP-001', name: 'Employee One', checks: { quizSessions: [
          { id: 'EMULATOR-QUIZ-001', passCount: 1, failCount: 0, ts: now },
          { id: 'EMULATOR-QUIZ-CONCURRENT', passCount: 1, failCount: 0, ts: now }
        ] } },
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
      config: { migration: { status: 'active', activePeriod: PERIOD_ID, cutoverAt: 1 }, quizRubric: { version: 'test-v1', pointsPerCorrect: 5, pointsPerWrong: -5 } }
    }
  };
  for (const namespace of DB_NAMESPACES) {
    const seed = await databaseRequest('', 'PUT', seedData, admin.token, namespace);
    assert.equal(seed.ok, true, 'Emulator seed failed for ' + namespace + ': ' + JSON.stringify(seed.body));
  }

  const nonAdminGrant = await call('setSpvLedgerWriter', employee.token, { targetUid: spv3.uid, enabled: true });
  assert.equal(nonAdminGrant.body.error?.status, 'PERMISSION_DENIED',
    'non-admin must not be able to grant SPV ledger access');

  const grant = await call('setSpvLedgerWriter', admin.token, { targetUid: spv3.uid, enabled: true });
  assert.equal(grant.body.result?.status, 'updated', 'admin callable should grant SPV ledger access');
  assert.equal(grant.body.result?.enabled, true);
  const grantedWriter = await databaseRequest('soppulse_ledger_spv_writers/' + spv3.uid, 'GET', undefined, admin.token);
  assert.equal(grantedWriter.body, true, 'grant callable must persist the dedicated allowlist entry');
  const grantAudit = await databaseRequest('soppulse_security_audit/ledger_spv_writer/' + grant.body.result.eventId, 'GET', undefined, admin.token);
  assert.equal(grantAudit.body?.action, 'grant', 'grant must create a security audit event');
  assert.equal(grantAudit.body?.actorUid, admin.uid);
  assert.equal(grantAudit.body?.targetUid, spv3.uid);

  const payload = {
    subjectType: 'employee',
    subjectId: 'EMP-001',
    sourceType: 'pop_quiz_session',
    sourceId: 'EMULATOR-QUIZ-001',
    sessionId: 'EMULATOR-QUIZ-001',
    amount: 5,
    reason: 'Emulator integration test',
    createdAt: now,
    periodKey,
    migrationPeriod: PERIOD_ID,
    idempotencyKey: PERIOD_ID + '__pop_quiz_session__EMULATOR-QUIZ-001__employee__EMP-001',
    metadata: { correctCount: 1, wrongCount: 0, rubricVersion: 'test-v1' }
  };

  const committed = await call('commitPointLedgerTransaction', admin.token, payload);
  assert.equal(committed.body.result?.status, 'committed', 'admin callable commit should succeed: ' + JSON.stringify(committed.body));
  assert.equal(committed.body.result?.created, true);

  const forgedQuizAmount = await call('commitPointLedgerTransaction', admin.token, {
    ...payload,
    sourceId: 'EMULATOR-QUIZ-001',
    sessionId: 'EMULATOR-QUIZ-001',
    idempotencyKey: PERIOD_ID + '__pop_quiz_session__EMULATOR-QUIZ-001__employee__EMP-001',
    amount: 500
  });
  assert.equal(forgedQuizAmount.body.error?.status, 'INVALID_ARGUMENT', 'server must reject a Pop Quiz amount not derived from the trusted rubric');

  const forgedQuizRubric = await call('commitPointLedgerTransaction', admin.token, {
    ...payload,
    sourceId: 'EMULATOR-QUIZ-001',
    sessionId: 'EMULATOR-QUIZ-001',
    idempotencyKey: PERIOD_ID + '__pop_quiz_session__EMULATOR-QUIZ-001__employee__EMP-001',
    metadata: { correctCount: 1, wrongCount: 0, rubricVersion: 'browser-invented' }
  });
  assert.equal(forgedQuizRubric.body.error?.status, 'FAILED_PRECONDITION', 'server must reject a browser-invented Pop Quiz rubric version');

  const missingQuizSession = await call('commitPointLedgerTransaction', admin.token, {
    ...payload,
    sourceId: 'EMULATOR-QUIZ-NOT-SAVED',
    sessionId: 'EMULATOR-QUIZ-NOT-SAVED',
    idempotencyKey: PERIOD_ID + '__pop_quiz_session__EMULATOR-QUIZ-NOT-SAVED__employee__EMP-001'
  });
  assert.equal(missingQuizSession.body.error?.status, 'FAILED_PRECONDITION',
    'server must reject a Pop Quiz session that was never persisted for the employee');

  const duplicate = await call('commitPointLedgerTransaction', admin.token, payload);
  assert.equal(duplicate.body.result?.created, false, 'idempotent retry must not create another transaction');

  const concurrentPayload = {
    ...payload,
    sourceId: 'EMULATOR-QUIZ-CONCURRENT',
    sessionId: 'EMULATOR-QUIZ-CONCURRENT',
    idempotencyKey: PERIOD_ID + '__pop_quiz_session__EMULATOR-QUIZ-CONCURRENT__employee__EMP-001'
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
  const activeNamespace = transactionSnapshots.find(item => item.count > 0).namespace;

  const spvPayload = {
    ...payload,
    sourceType: 'individual_audit_session',
    sourceId: 'EMULATOR-SPV-AUDIT-001',
    sessionId: 'EMULATOR-SPV-AUDIT-001',
    amount: -5,
    reason: 'SPV audit test',
    idempotencyKey: PERIOD_ID + '__individual_audit_session__EMULATOR-SPV-AUDIT-001__employee__EMP-001',
    metadata: { values: { grooming: -5 }, reasons: { grooming: 'Tidak rapi' } }
  };
  const spvCommit = await call('commitPointLedgerTransaction', spv.token, spvPayload);
  assert.equal(spvCommit.body.result?.status, 'committed', 'allowlisted SPV operational write should succeed: ' + JSON.stringify(spvCommit.body));

  const teamPayload = {
    ...payload,
    subjectType: 'team',
    subjectId: 'TEAM-001',
    teamId: 'TEAM-001',
    sourceType: 'area_audit',
    amount: -5,
    reason: 'Concurrent SPV team audit',
    metadata: { severity: 'ringan' }
  };
  const multiSpvResults = await Promise.all([
    call('commitPointLedgerTransaction', spv.token, {
      ...teamPayload,
      sourceId: 'EMULATOR-SPV-TEAM-A',
      idempotencyKey: PERIOD_ID + '__area_audit__EMULATOR-SPV-TEAM-A__team__TEAM-001'
    }),
    call('commitPointLedgerTransaction', spv2.token, {
      ...teamPayload,
      sourceId: 'EMULATOR-SPV-TEAM-B',
      idempotencyKey: PERIOD_ID + '__area_audit__EMULATOR-SPV-TEAM-B__team__TEAM-001'
    })
  ]);
  assert.ok(multiSpvResults.every(x => x.body.result?.status === 'committed'),
    'two separately allowlisted SPVs should commit concurrent team transactions');

  const revoke = await call('setSpvLedgerWriter', admin.token, { targetUid: spv2.uid, enabled: false });
  assert.equal(revoke.body.result?.status, 'updated', 'admin callable should revoke SPV ledger access');
  assert.equal(revoke.body.result?.enabled, false);
  const revokedWriter = await databaseRequest('soppulse_ledger_spv_writers/' + spv2.uid, 'GET', undefined, admin.token);
  assert.equal(revokedWriter.body, null, 'revocation callable must remove the allowlist entry');
  const revokeAudit = await databaseRequest('soppulse_security_audit/ledger_spv_writer/' + revoke.body.result.eventId, 'GET', undefined, admin.token);
  assert.equal(revokeAudit.body?.action, 'revoke', 'revocation must create a security audit event');
  const revokedWrite = await call('commitPointLedgerTransaction', spv2.token, {
    ...teamPayload,
    sourceId: 'EMULATOR-SPV-REVOKED',
    idempotencyKey: PERIOD_ID + '__area_audit__EMULATOR-SPV-REVOKED__team__TEAM-001'
  });
  assert.equal(revokedWrite.body.error?.status, 'PERMISSION_DENIED',
    'revoked SPV UID must lose server-side ledger write access immediately');

  const spvEmployeeWrite = await databaseRequest(
    'soppulse_v11/employees/EMP-001',
    'PUT',
    { id: 'EMP-001', name: 'Unauthorized SPV overwrite', division: 'X', shift: 'Pagi' },
    spv.token,
    activeNamespace
  );
  assert.equal(spvEmployeeWrite.ok, false,
    'ledger allowlist must not grant SPV broad writes to application employee records');

  const appreciationPayload = {
    ...payload,
    sourceType: 'spv_appreciation',
    sourceId: 'APP-EVENT-001',
    amount: 3,
    reason: 'Pelayanan pelanggan sangat baik',
    evidenceRefs: ['https://example.test/evidence.jpg'],
    idempotencyKey: PERIOD_ID + '__spv_appreciation__APP-EVENT-001',
    metadata: { eventRef: 'APP-EVENT-001', category: 'service' }
  };
  const appreciation = await call('commitPointLedgerTransaction', spv.token, appreciationPayload);
  assert.equal(appreciation.body.result?.status, 'committed', 'SPV appreciation with reason and evidence should succeed');

  const mismatchedAppreciation = await call('commitPointLedgerTransaction', spv.token, {
    ...appreciationPayload,
    sourceId: 'APP-EVENT-002',
    idempotencyKey: PERIOD_ID + '__spv_appreciation__APP-EVENT-002'
  });
  assert.equal(mismatchedAppreciation.body.error?.status, 'INVALID_ARGUMENT', 'appreciation event ID must match metadata');

  const spvManualCorrection = await call('commitPointLedgerTransaction', spv.token, {
    ...spvPayload,
    sourceType: 'manual_correction',
    sourceId: 'SPV-MANUAL-001',
    amount: 10,
    idempotencyKey: PERIOD_ID + '__manual_correction__SPV-MANUAL-001'
  });
  assert.equal(spvManualCorrection.body.error?.status, 'PERMISSION_DENIED', 'SPV must not create manual corrections');

  const invalidPositiveAudit = await call('commitPointLedgerTransaction', spv.token, {
    ...spvPayload,
    sourceId: 'SPV-AUDIT-POSITIVE',
    amount: 5,
    idempotencyKey: PERIOD_ID + '__individual_audit_session__SPV-AUDIT-POSITIVE'
  });
  assert.equal(invalidPositiveAudit.body.error?.status, 'INVALID_ARGUMENT', 'individual audit must never grant positive points');

  const nonAdminWrite = await call('commitPointLedgerTransaction', employee.token, {
    ...payload,
    sourceId: 'EMPLOYEE-ILLEGAL-WRITE',
    idempotencyKey: PERIOD_ID + '__illegal'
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

  console.log('PASS: Firebase Emulator integration tests (SPV allowlist, role-scoped writes, validation, idempotency and read/write isolation)');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
