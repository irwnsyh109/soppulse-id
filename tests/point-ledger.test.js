/* Run with: node tests/point-ledger.test.js */
const assert = require('node:assert/strict');
require('../js/point-ledger.js');

function createMockDatabase(initialState) {
  let state = initialState || {};
  let sequence = 0;
  function readPath(path) {
    return String(path).split('/').filter(Boolean).reduce((value, key) => value && value[key], state);
  }
  function writePath(path, value) {
    const keys = String(path).split('/').filter(Boolean);
    let parent = state;
    for (const key of keys.slice(0, -1)) parent = parent[key] || (parent[key] = {});
    parent[keys[keys.length - 1]] = value;
  }
  return {
    ref(path) {
      return {
        push() { return { key: 'mock-push-' + (++sequence) }; },
        async once() {
          const value = readPath(path);
          return {
            val: () => value,
            forEach(callback) {
              Object.entries(value || {}).forEach(([key, item]) => callback({
                key,
                val: () => item
              }));
            }
          };
        },
        async transaction(update) {
          const current = readPath(path);
          const next = update(current == null ? null : structuredClone(current));
          if (next === undefined) return { committed: false, snapshot: { val: () => current } };
          writePath(path, next);
          return { committed: true, snapshot: { val: () => next } };
        }
      };
    },
    getState() { return state; }
  };
}

function input(overrides) {
  return {
    subjectType: 'employee',
    subjectId: 'EMP-001',
    sourceType: 'pop_quiz_session',
    sourceId: 'QUIZ-001',
    sessionId: 'QUIZ-001',
    amount: 5,
    reason: 'Quiz test',
    createdBy: 'admin-uid',
    createdAt: 2000,
    periodKey: '2026-12',
    migrationPeriod: 'test-period',
    idempotencyKey: 'test-period|pop_quiz_session|QUIZ-001|employee|EMP-001',
    ...overrides
  };
}

async function main() {
  const db = createMockDatabase({
    soppulse_points_v1: {
      config: { migration: { status: 'active', activePeriod: 'test-period', cutoverAt: 1000 } }
    }
  });
  let txSequence = 0;
  const ledger = globalThis.SOPPulsePointLedger.create({
    database: db,
    now: () => 2000,
    idFactory: () => 'TX-MOCK-' + (++txSequence)
  });

  const first = await ledger.commit(input());
  assert.equal(first.created, true, 'first event should be created');

  const duplicate = await ledger.commit(input());
  assert.equal(duplicate.created, false, 'same idempotency key should not create a duplicate');

  await assert.rejects(
    ledger.commit(input({ amount: 10 })),
    /Konflik: idempotencyKey/,
    'reusing an idempotency key with a different payload must fail'
  );

  await assert.rejects(
    ledger.commit(input({
      sourceType: 'individual_audit_session',
      sourceId: 'AUDIT-POSITIVE',
      sessionId: 'AUDIT-POSITIVE',
      amount: 5,
      idempotencyKey: 'test-period|individual_audit_session|AUDIT-POSITIVE|employee|EMP-001'
    })),
    /Audit Individu tidak boleh menambah poin karyawan/
  );

  const zeroNet = await ledger.commit(input({
    sourceId: 'QUIZ-ZERO',
    sessionId: 'QUIZ-ZERO',
    amount: 0,
    idempotencyKey: 'test-period|pop_quiz_session|QUIZ-ZERO|employee|EMP-001'
  }));
  assert.equal(zeroNet.transaction.amount, 0, 'zero-net quiz should remain auditable');

  const neutralAudit = await ledger.commit(input({
    sourceType: 'individual_audit_session',
    sourceId: 'AUDIT-ZERO',
    sessionId: 'AUDIT-ZERO',
    amount: 0,
    idempotencyKey: 'test-period|individual_audit_session|AUDIT-ZERO|employee|EMP-001'
  }));
  assert.equal(neutralAudit.transaction.amount, 0, 'neutral individual audit session should remain auditable');

  const teamAudit = await ledger.commit(input({
    subjectType: 'team',
    subjectId: 'TEAM_FASHION',
    teamId: 'TEAM_FASHION',
    sourceType: 'area_audit',
    sourceId: 'AREA-TEAM-001',
    amount: -10,
    idempotencyKey: 'test-period|area_audit|AREA-TEAM-001|team|TEAM_FASHION'
  }));
  assert.equal(teamAudit.transaction.subjectType, 'team', 'Area Audit must be a team transaction');
  assert.equal(teamAudit.transaction.amount, -10);

  await assert.rejects(
    ledger.commit(input({
      subjectType: 'team',
      subjectId: 'TEAM_FASHION',
      sourceType: 'area_audit',
      sourceId: 'AREA-INVALID',
      amount: -7,
      idempotencyKey: 'test-period|area_audit|AREA-INVALID|team|TEAM_FASHION'
    })),
    /Audit Area hanya menerima pengurangan/
  );

  const teamImprovement = await ledger.commit(input({
    subjectType: 'team',
    subjectId: 'TEAM_FASHION',
    teamId: 'TEAM_FASHION',
    sourceType: 'area_improvement',
    sourceId: 'FIX-TEAM-001',
    amount: 5,
    idempotencyKey: 'test-period|area_improvement|FIX-TEAM-001|team|TEAM_FASHION'
  }));
  assert.equal(teamImprovement.transaction.subjectType, 'team', 'Area improvement should be recorded at team level');

  await assert.rejects(
    ledger.commit(input({
      subjectType: 'team',
      subjectId: 'TEAM_FASHION',
      sourceType: 'area_improvement',
      sourceId: 'FIX-INVALID',
      amount: 10,
      idempotencyKey: 'test-period|area_improvement|FIX-INVALID|team|TEAM_FASHION'
    })),
    /Perbaikan Area harus bernilai \+5/
  );

  const teamReversal = await ledger.commit(input({
    subjectType: 'team',
    subjectId: 'TEAM_FASHION',
    teamId: 'TEAM_FASHION',
    sourceType: 'reversal',
    sourceId: 'AREA-REV-001',
    amount: 10,
    reversesTransactionId: teamAudit.transaction.transactionId,
    idempotencyKey: 'test-period|reversal|AREA-REV-001|team|TEAM_FASHION'
  }));
  assert.equal(teamReversal.transaction.subjectType, 'team', 'team reversal must remain a team transaction');
  assert.equal(teamReversal.transaction.reversesTransactionId, teamAudit.transaction.transactionId);

  const negative = await ledger.commit(input({
    sourceId: 'QUIZ-NEG',
    sessionId: 'QUIZ-NEG',
    amount: -5,
    idempotencyKey: 'test-period|pop_quiz_session|QUIZ-NEG|employee|EMP-001'
  }));
  assert.equal(negative.transaction.amount, -5);

  const net = await ledger.balance('employee', 'EMP-001', '2026-12');
  assert.equal(net, 0, 'positive and negative quiz transactions should net to zero');

  await assert.rejects(
    ledger.commit(input({
      sourceId: 'QUIZ-OLD',
      sessionId: 'QUIZ-OLD',
      createdAt: 999,
      idempotencyKey: 'test-period|pop_quiz_session|QUIZ-OLD|employee|EMP-001'
    })),
    /sebelum cutover/,
    'events before cutover must be rejected'
  );

  await assert.rejects(
    ledger.commit(input({
      sourceType: 'area_audit',
      subjectType: 'employee',
      sourceId: 'AREA-001',
      idempotencyKey: 'test-period|area_audit|AREA-001|employee|EMP-001'
    })),
    /Audit Area hanya boleh dicatat sebagai transaksi tim/
  );

  const reversal = await ledger.commit(input({
    sourceType: 'reversal',
    sourceId: 'CORR-001',
    amount: -5,
    reversesTransactionId: first.transaction.transactionId,
    idempotencyKey: 'test-period|reversal|CORR-001|employee|EMP-001'
  }));
  assert.equal(reversal.transaction.reversesTransactionId, first.transaction.transactionId);

  await assert.rejects(
    ledger.commit(input({
      sourceType: 'reversal',
      sourceId: 'CORR-002',
      amount: -5,
      reversesTransactionId: first.transaction.transactionId,
      idempotencyKey: 'test-period|reversal|CORR-002|employee|EMP-001'
    })),
    /sudah pernah dibalik/
  );

  await assert.rejects(
    ledger.commit(input({
      sourceType: 'spv_appreciation',
      sourceId: 'EVENT-NO-EVIDENCE',
      amount: 3,
      reason: 'Apresiasi',
      evidenceRefs: [],
      idempotencyKey: 'test-period|spv_appreciation|EVENT-NO-EVIDENCE'
    })),
    /minimal satu bukti/,
    'SPV appreciation must require evidence'
  );

  const appreciation = await ledger.commit(input({
    sourceType: 'spv_appreciation',
    sourceId: 'EVENT-APP-001',
    amount: 3,
    reason: 'Pelayanan pelanggan sangat baik',
    evidenceRefs: ['https://example.com/evidence.jpg'],
    idempotencyKey: 'test-period|spv_appreciation|EVENT-APP-001'
  }));
  assert.equal(appreciation.transaction.amount, 3);
  await assert.rejects(
    ledger.commit(input({
      subjectId: 'EMP-002',
      sourceType: 'spv_appreciation',
      sourceId: 'EVENT-APP-001',
      amount: 3,
      reason: 'Pelayanan pelanggan sangat baik',
      evidenceRefs: ['https://example.com/evidence.jpg'],
      idempotencyKey: 'test-period|spv_appreciation|EVENT-APP-001'
    })),
    /Konflik: idempotencyKey/,
    'same appreciation event must not be rewarded twice across employees'
  );

  const rows = await ledger.list('employee', 'EMP-001', '2026-12');
  assert.equal(rows.length, 6, 'employee history should contain quiz, individual audit, appreciation, and reversal events');
  const teamRows = await ledger.list('team', 'TEAM_FASHION', '2026-12');
  assert.equal(teamRows.length, 3, 'team history should contain area audit, improvement, and reversal');
  assert.equal(await ledger.balance('team', 'TEAM_FASHION', '2026-12'), 5, 'team balance should net area audit, improvement, and reversal');

  console.log('PASS: Point Ledger adapter tests');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
