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
  const ledger = globalThis.SOPPulsePointLedger.create({
    database: db,
    now: () => 2000,
    idFactory: () => 'TX-MOCK'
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

  const zeroNet = await ledger.commit(input({
    sourceId: 'QUIZ-ZERO',
    sessionId: 'QUIZ-ZERO',
    amount: 0,
    idempotencyKey: 'test-period|pop_quiz_session|QUIZ-ZERO|employee|EMP-001'
  }));
  assert.equal(zeroNet.transaction.amount, 0, 'zero-net quiz should remain auditable');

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

  const rows = await ledger.list('employee', 'EMP-001', '2026-12');
  assert.equal(rows.length, 4, 'history should contain the quiz, zero-net quiz, negative quiz, and reversal');

  console.log('PASS: Point Ledger adapter tests');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
