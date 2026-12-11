'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const crypto = require('node:crypto');

initializeApp();
const ROOT = 'soppulse_points_v1';
const ALLOWED_SOURCES = new Set([
  'individual_audit_session', 'area_audit', 'area_improvement',
  'pop_quiz_session', 'spv_appreciation', 'manual_correction', 'reversal'
]);

function fail(code, message) { throw new HttpsError(code, message); }
function required(value, label, max=120) {
  const v = String(value == null ? '' : value).trim();
  if (!v) fail('invalid-argument', label + ' wajib diisi.');
  if (v.length > max) fail('invalid-argument', label + ' terlalu panjang.');
  return v;
}
function safeKey(value, label) {
  const v = required(value, label, 120);
  if (/[.#$\[\]/]/.test(v)) fail('invalid-argument', label + ' mengandung karakter tidak valid.');
  return v;
}
function sanitizeMetadata(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out = {};
  for (const [k,v] of Object.entries(value).slice(0,20)) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0,160);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

exports.commitPointLedgerTransaction = onCall({ enforceAppCheck: false, timeoutSeconds: 30, memory: '256MiB' }, async (request) => {
  if (!request.auth) fail('unauthenticated', 'Silakan login kembali.');
  const uid = request.auth.uid;
  const db = getDatabase();
  const adminSnap = await db.ref('soppulse_admins/' + uid).once('value');
  if (adminSnap.val() !== true) fail('permission-denied', 'Hanya akun admin SOPPulse yang dapat menulis ledger.');

  const input = request.data || {};
  const subjectType = required(input.subjectType, 'subjectType', 20);
  if (!['employee','team'].includes(subjectType)) fail('invalid-argument', 'subjectType tidak valid.');
  const sourceType = required(input.sourceType, 'sourceType', 40);
  if (!ALLOWED_SOURCES.has(sourceType)) fail('invalid-argument', 'sourceType tidak dikenal.');
  const amount = Number(input.amount);
  if (!Number.isSafeInteger(amount)) fail('invalid-argument', 'amount harus bilangan bulat.');
  if (amount === 0 && !['pop_quiz_session','individual_audit_session'].includes(sourceType)) fail('invalid-argument', 'Transaksi nol tidak diizinkan untuk sumber ini.');
  if (sourceType === 'area_audit' && subjectType !== 'team') fail('invalid-argument', 'Audit Area wajib menjadi transaksi tim.');
  if (sourceType === 'pop_quiz_session' && subjectType !== 'employee') fail('invalid-argument', 'Pop Quiz wajib menjadi transaksi karyawan.');
  const subjectId = safeKey(input.subjectId, 'subjectId');
  const sourceId = safeKey(input.sourceId, 'sourceId');
  const migrationPeriod = required(input.migrationPeriod, 'migrationPeriod', 80);
  const periodKey = required(input.periodKey, 'periodKey', 7);
  if (!/^\d{4}-\d{2}$/.test(periodKey)) fail('invalid-argument', 'periodKey harus YYYY-MM.');
  const createdAt = Number(input.createdAt || Date.now());
  if (!Number.isSafeInteger(createdAt) || createdAt <= 0 || createdAt > Date.now() + 300000) fail('invalid-argument', 'createdAt tidak valid.');
  const reason = String(input.reason || '').trim().slice(0,500);
  const evidenceRefs = Array.isArray(input.evidenceRefs) ? input.evidenceRefs.map(x=>String(x).trim()).filter(Boolean).slice(0,10) : [];
  if (sourceType === 'spv_appreciation') {
    if (!reason) fail('invalid-argument', 'Apresiasi SPV wajib memiliki alasan.');
    if (!evidenceRefs.length || evidenceRefs.some(x=>!/^https?:\/\//i.test(x))) fail('invalid-argument', 'Apresiasi SPV wajib memiliki URL bukti HTTP(S).');
    if (amount <= 0 || amount > 10) fail('invalid-argument', 'Nilai apresiasi harus positif dan maksimal 10.');
  }
  const idempotencyKey = safeKey(input.idempotencyKey, 'idempotencyKey');
  const ref = db.ref(ROOT);
  const configSnap = await db.ref(ROOT + '/config/migration').once('value');
  const config = configSnap.val() || {};
  if (config.status !== 'active' || config.activePeriod !== migrationPeriod) fail('failed-precondition', 'Point Ledger belum aktif untuk periode ini.');
  if (!Number.isSafeInteger(Number(config.cutoverAt)) || Number(config.cutoverAt) <= 0 || createdAt < Number(config.cutoverAt)) fail('failed-precondition', 'Transaksi berada sebelum cutover.');

  const txId = crypto.randomUUID().replace(/-/g,'');
  const record = {
    transactionId: txId, subjectType, subjectId, sourceType, sourceId, amount,
    reason, createdBy: uid, createdAt, periodKey, migrationPeriod,
    idempotencyKey, status: 'committed'
  };
  if (input.teamId) record.teamId = safeKey(input.teamId, 'teamId');
  if (input.areaId) record.areaId = safeKey(input.areaId, 'areaId');
  if (input.sessionId) record.sessionId = safeKey(input.sessionId, 'sessionId');
  if (evidenceRefs.length) record.evidenceRefs = evidenceRefs;
  if (input.reversesTransactionId) record.reversesTransactionId = safeKey(input.reversesTransactionId, 'reversesTransactionId');
  const metadata = sanitizeMetadata(input.metadata);
  if (metadata) record.metadata = metadata;

  let committedRecord = null;
  let created = false;
  const result = await ref.transaction(state => {
    committedRecord = null; created = false;
    state = state && typeof state === 'object' ? state : {};
    state.transactions = state.transactions || {};
    state.idempotency = state.idempotency || {};
    state.indexes = state.indexes || { employees: {}, teams: {} };
    const existingId = state.idempotency[idempotencyKey];
    if (existingId) {
      const existing = state.transactions[existingId];
      if (!existing) return;
      const same = existing.subjectType === subjectType && existing.subjectId === subjectId
        && existing.sourceType === sourceType && existing.sourceId === sourceId
        && Number(existing.amount) === amount && existing.periodKey === periodKey
        && existing.migrationPeriod === migrationPeriod;
      if (!same) return;
      committedRecord = existing;
      return state;
    }
    if (input.reversesTransactionId) {
      const original = state.transactions[input.reversesTransactionId];
      if (!original) return;
      const reversed = Object.values(state.transactions).some(x=>x && x.reversesTransactionId === input.reversesTransactionId);
      if (reversed || amount !== -Number(original.amount)) return;
    }
    state.transactions[txId] = record;
    state.idempotency[idempotencyKey] = txId;
    const group = subjectType === 'employee' ? 'employees' : 'teams';
    state.indexes[group] = state.indexes[group] || {};
    state.indexes[group][subjectId] = state.indexes[group][subjectId] || {};
    state.indexes[group][subjectId][periodKey] = state.indexes[group][subjectId][periodKey] || {};
    state.indexes[group][subjectId][periodKey][txId] = true;
    committedRecord = record; created = true;
    return state;
  }, undefined, false);

  if (!result.committed) fail('aborted', 'Transaksi ditolak: periksa idempotensi atau transaksi reversal.');
  if (!committedRecord) fail('internal', 'Transaksi ledger tidak dapat diverifikasi setelah penyimpanan.');
  return { status:'committed', transactionId:committedRecord.transactionId, created, transaction:committedRecord };
});
