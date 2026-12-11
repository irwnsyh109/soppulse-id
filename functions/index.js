'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { getAuth } = require('firebase-admin/auth');
const crypto = require('node:crypto');
const { resolveEmployeeIdentity } = require('./employee-identity');

const adminApp = initializeApp(
  process.env.FIREBASE_DATABASE_URL
    ? { databaseURL: process.env.FIREBASE_DATABASE_URL }
    : {}
);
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
  const db = getDatabase(adminApp);
  const [adminSnap, spvWriterSnap] = await Promise.all([
    db.ref('soppulse_admins/' + uid).once('value'),
    db.ref('soppulse_ledger_spv_writers/' + uid).once('value')
  ]);
  const isAdmin = adminSnap.val() === true;
  const isApprovedSpvWriter = spvWriterSnap.val() === true;
  if (!isAdmin && !isApprovedSpvWriter) {
    fail('permission-denied', 'Akun tidak memiliki otorisasi penulisan ledger.');
  }

  const input = request.data || {};
  const subjectType = required(input.subjectType, 'subjectType', 20);
  if (!['employee','team'].includes(subjectType)) fail('invalid-argument', 'subjectType tidak valid.');
  const sourceType = required(input.sourceType, 'sourceType', 40);
  if (!ALLOWED_SOURCES.has(sourceType)) fail('invalid-argument', 'sourceType tidak dikenal.');
  const amount = Number(input.amount);
  if (!Number.isSafeInteger(amount)) fail('invalid-argument', 'amount harus bilangan bulat.');
  if (amount === 0 && !['pop_quiz_session','individual_audit_session'].includes(sourceType)) fail('invalid-argument', 'Transaksi nol tidak diizinkan untuk sumber ini.');
  if (['area_audit','area_improvement'].includes(sourceType) && subjectType !== 'team') fail('invalid-argument', 'Audit dan perbaikan Area wajib menjadi transaksi tim.');
  if (sourceType === 'individual_audit_session' && (amount > 0 || amount < -60)) fail('invalid-argument', 'Audit Individu hanya boleh mengurangi 0 sampai 60 poin per sesi.');
  if (sourceType === 'area_audit' && ![-5,-10,-15].includes(amount)) fail('invalid-argument', 'Audit Area hanya menerima pengurangan -5, -10, atau -15 poin tim.');
  if (sourceType === 'area_improvement' && amount !== 5) fail('invalid-argument', 'Perbaikan Area harus bernilai +5 poin tim.');
  if (sourceType === 'pop_quiz_session' && Math.abs(amount) > 5000) fail('invalid-argument', 'Nilai Pop Quiz melewati batas maksimum sesi.');
  let validatedAmount = amount;
  if (sourceType === 'pop_quiz_session') {
    const meta = input.metadata || {};
    const correctCount = Number(meta.correctCount), wrongCount = Number(meta.wrongCount);
    const employeeIdForQuiz = safeKey(input.subjectId, 'subjectId');
    const quizSessionId = safeKey(input.sessionId || input.sourceId, 'sessionId');
    if (quizSessionId !== safeKey(input.sourceId, 'sourceId')) {
      fail('invalid-argument', 'sessionId Pop Quiz harus sama dengan sourceId.');
    }
    // Bind the callable to a session already saved by the application.
    const sessionsSnap = await db.ref('soppulse_v11/employees/' + employeeIdForQuiz + '/checks/quizSessions').once('value');
    const sessions = sessionsSnap.val();
    const quizSession = Array.isArray(sessions)
      ? sessions.find(item => item && item.id === quizSessionId)
      : sessions && typeof sessions === 'object'
        ? Object.values(sessions).find(item => item && item.id === quizSessionId)
        : null;
    if (!quizSession) fail('failed-precondition', 'Sesi Pop Quiz tidak ditemukan pada data karyawan yang tersimpan.');
    const savedCorrect = Number(quizSession.passCount);
    const savedWrong = Number(quizSession.failCount);
    const savedAt = Number(quizSession.ts);
    if (!Number.isInteger(savedCorrect) || savedCorrect < 0 || savedCorrect > 50
        || !Number.isInteger(savedWrong) || savedWrong < 0 || savedWrong > 50
        || savedCorrect + savedWrong < 1
        || !Number.isSafeInteger(savedAt) || savedAt <= 0
        || savedAt !== Number(input.createdAt)) {
      fail('failed-precondition', 'Data sesi Pop Quiz tersimpan tidak valid atau tidak cocok dengan waktu transaksi.');
    }
    if (!Number.isInteger(correctCount) || correctCount !== savedCorrect
        || !Number.isInteger(wrongCount) || wrongCount !== savedWrong) {
      fail('invalid-argument', 'Jumlah jawaban Pop Quiz tidak cocok dengan sesi yang tersimpan.');
    }
    // The rubric is provisioned in the trusted RTDB config, never accepted from the browser.
    const rubricSnap = await db.ref(ROOT + '/config/quizRubric').once('value');
    const rubric = rubricSnap.val() || {};
    const passPoints = Number(rubric.pointsPerCorrect);
    const failPoints = Number(rubric.pointsPerWrong);
    const rubricVersion = required(rubric.version, 'quizRubric.version', 40);
    if (!Number.isSafeInteger(passPoints) || passPoints < 0 || passPoints > 100
        || !Number.isSafeInteger(failPoints) || failPoints > 0 || failPoints < -100) {
      fail('failed-precondition', 'Rubrik Pop Quiz server belum dikonfigurasi dengan benar.');
    }
    if (String(meta.rubricVersion || '') !== rubricVersion) {
      fail('failed-precondition', 'Versi rubrik Pop Quiz sesi tidak sesuai dengan rubrik server.');
    }
    validatedAmount = savedCorrect * passPoints + savedWrong * failPoints;
    if (!Number.isSafeInteger(validatedAmount) || amount !== validatedAmount) {
      fail('invalid-argument', 'Nominal Pop Quiz tidak sesuai sesi tersimpan dan rubrik server.');
    }
  }
  if (['pop_quiz_session','individual_audit_session','spv_appreciation'].includes(sourceType) && subjectType !== 'employee') fail('invalid-argument', 'Sumber ini wajib menjadi transaksi karyawan.');
  if (['area_audit','area_improvement'].includes(sourceType)) {
    const teamId = safeKey(input.teamId, 'teamId');
    if (teamId !== safeKey(input.subjectId, 'subjectId')) fail('invalid-argument', 'teamId harus sama dengan subjectId transaksi tim.');
  }
  if (!isAdmin && !['individual_audit_session','area_audit','area_improvement','pop_quiz_session','spv_appreciation'].includes(sourceType)) {
    fail('permission-denied', 'SPV tidak memiliki hak untuk koreksi manual atau reversal ledger.');
  }
  if (sourceType === 'reversal' && !input.reversesTransactionId) fail('invalid-argument', 'Reversal wajib menunjuk transaksi asal.');
  if (sourceType !== 'reversal' && input.reversesTransactionId) fail('invalid-argument', 'Referensi reversal tidak valid untuk sumber ini.');
  const subjectId = safeKey(input.subjectId, 'subjectId');
  const sourceId = safeKey(input.sourceId, 'sourceId');
  const migrationPeriod = required(input.migrationPeriod, 'migrationPeriod', 80);
  const periodKey = required(input.periodKey, 'periodKey', 7);
  if (!/^\d{4}-\d{2}$/.test(periodKey)) fail('invalid-argument', 'periodKey harus YYYY-MM.');
  const createdAt = Number(input.createdAt || Date.now());
  if (!Number.isSafeInteger(createdAt) || createdAt <= 0 || createdAt > Date.now() + 300000) fail('invalid-argument', 'createdAt tidak valid.');
  if (jakartaKeys(createdAt).month !== periodKey) fail('invalid-argument', 'periodKey tidak sesuai tanggal transaksi Asia/Jakarta.');
  const reason = String(input.reason || '').trim().slice(0,500);
  const evidenceRefs = Array.isArray(input.evidenceRefs) ? input.evidenceRefs.map(x=>String(x).trim()).filter(Boolean).slice(0,10) : [];
  if (sourceType === 'spv_appreciation') {
    if (!reason) fail('invalid-argument', 'Apresiasi SPV wajib memiliki alasan.');
    if (!evidenceRefs.length || evidenceRefs.some(x => {
      try { const u = new URL(x); return !['http:','https:'].includes(u.protocol) || !u.hostname || !!u.username || !!u.password; }
      catch (_) { return true; }
    })) fail('invalid-argument', 'Apresiasi SPV wajib memiliki URL bukti HTTP(S) yang valid.');
    if (![3,5,6,7,8,9,10].includes(amount)) fail('invalid-argument', 'Nilai apresiasi tidak termasuk pilihan reward yang diizinkan.');
    if (String(input.sourceId || '') !== String((input.metadata || {}).eventRef || '')) fail('invalid-argument', 'ID kejadian apresiasi tidak cocok dengan sourceId.');
  }
  const expectedIdempotencyKey = [
    migrationPeriod, sourceType, sourceId,
    ...(sourceType === 'spv_appreciation' ? [] : [subjectType, subjectId])
  ].join('__').replace(/[.#$]/g, '_').replace(/[\\/\\[\\]]/g, '_')
    .replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100) || 'UNKNOWN';
  const suppliedIdempotencyKey = safeKey(input.idempotencyKey, 'idempotencyKey');
  if (suppliedIdempotencyKey !== expectedIdempotencyKey) {
    fail('invalid-argument', 'idempotencyKey tidak sesuai identitas sumber transaksi.');
  }
  const idempotencyKey = expectedIdempotencyKey;
  const ref = db.ref(ROOT);
  const configSnap = await db.ref(ROOT + '/config/migration').once('value');
  const config = configSnap.val() || {};
  if (config.status !== 'active' || config.activePeriod !== migrationPeriod) fail('failed-precondition', 'Point Ledger belum aktif untuk periode ini.');
  if (!Number.isSafeInteger(Number(config.cutoverAt)) || Number(config.cutoverAt) <= 0 || createdAt < Number(config.cutoverAt)) fail('failed-precondition', 'Transaksi berada sebelum cutover.');

  const txId = crypto.randomUUID().replace(/-/g,'');
  const record = {
    transactionId: txId, subjectType, subjectId, sourceType, sourceId, amount:validatedAmount,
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
        && existing.migrationPeriod === migrationPeriod
        && String(existing.reason || '') === reason
        && JSON.stringify(existing.evidenceRefs || []) === JSON.stringify(evidenceRefs);
      if (!same) return;
      committedRecord = existing;
      return state;
    }
    if (input.reversesTransactionId) {
      const original = state.transactions[input.reversesTransactionId];
      if (!original || original.status !== 'committed') return;
      const reversed = Object.values(state.transactions).some(x=>x && x.reversesTransactionId === input.reversesTransactionId);
      if (reversed || amount !== -Number(original.amount) || original.subjectType !== subjectType
        || original.subjectId !== subjectId || original.migrationPeriod !== migrationPeriod) return;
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


// Admin-only control plane for the dedicated SPV ledger-writer allowlist.
// This does not grant RTDB employee-record access or Firebase admin status.
exports.setSpvLedgerWriter = onCall({ timeoutSeconds: 20, memory: '256MiB' }, async (request) => {
  if (!request.auth) fail('unauthenticated', 'Silakan login sebagai admin.');
  const db = getDatabase(adminApp);
  const actorUid = request.auth.uid;
  const adminSnap = await db.ref('soppulse_admins/' + actorUid).once('value');
  if (adminSnap.val() !== true) fail('permission-denied', 'Hanya admin SOPPulse yang dapat mengatur akses SPV.');

  const input = request.data || {};
  const targetUid = String(input.targetUid || '').trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(targetUid)) fail('invalid-argument', 'UID SPV tidak valid.');
  if (typeof input.enabled !== 'boolean') fail('invalid-argument', 'enabled wajib bernilai true atau false.');

  try {
    await getAuth(adminApp).getUser(targetUid);
  } catch (error) {
    if (error && error.code === 'auth/user-not-found') fail('not-found', 'Akun Firebase SPV tidak ditemukan.');
    throw error;
  }

  const eventId = crypto.randomUUID().replace(/-/g, '');
  const now = Date.now();
  const updates = {};
  updates['soppulse_ledger_spv_writers/' + targetUid] = input.enabled ? true : null;
  updates['soppulse_security_audit/ledger_spv_writer/' + eventId] = {
    action: input.enabled ? 'grant' : 'revoke',
    actorUid,
    targetUid,
    createdAt: now
  };
  await db.ref().update(updates);
  return { status: 'updated', targetUid, enabled: input.enabled, eventId };
});


function jakartaKeys(timestamp) {
  const date = new Date(timestamp);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone:'Asia/Jakarta', year:'numeric', month:'2-digit', day:'2-digit'
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map(x=>[x.type,x.value]));
  return { day:p.year+'-'+p.month+'-'+p.day, month:p.year+'-'+p.month };
}

exports.getMyPointSummary = onCall({ timeoutSeconds: 20, memory: '256MiB' }, async (request) => {
  if (!request.auth) fail('unauthenticated', 'Silakan login terlebih dahulu.');
  const db = getDatabase(adminApp);
  const employeesSnap = await db.ref('soppulse_v11/employees').once('value');
  const memberSnap = await db.ref('soppulse_members_v11/' + request.auth.uid).once('value');
  const identity = resolveEmployeeIdentity({
    email: request.auth.token.email,
    employees: employeesSnap.val() || {},
    membership: memberSnap.val()
  });
  if (!identity.ok) {
    fail('permission-denied', identity.reason === 'membership'
      ? 'Akun karyawan belum disetujui atau tidak cocok dengan data keanggotaan. Hubungi admin.'
      : 'Identitas karyawan tidak ditemukan, tidak valid, atau tidak unik. Hubungi admin.');
  }
  const employeeId = identity.employeeId;

  const configSnap = await db.ref(ROOT + '/config/migration').once('value');
  const config = configSnap.val() || {};
  if (config.status !== 'active' || !config.activePeriod) {
    return { status:'awaiting_activation', employeeId, todayNet:0, monthNet:0 };
  }
  const now = Date.now();
  const keys = jakartaKeys(now);
  const txSnap = await db.ref(ROOT + '/transactions').once('value');
  const transactions = txSnap.val() || {};
  let todayNet = 0, monthNet = 0, todayCount = 0, monthCount = 0;
  for (const tx of Object.values(transactions)) {
    if (!tx || tx.status !== 'committed' || tx.subjectType !== 'employee'
      || tx.subjectId !== employeeId || tx.migrationPeriod !== config.activePeriod) continue;
    const txKeys = jakartaKeys(Number(tx.createdAt || 0));
    if (txKeys.day === keys.day) { todayNet += Number(tx.amount || 0); todayCount++; }
    if (tx.periodKey === keys.month) { monthNet += Number(tx.amount || 0); monthCount++; }
  }
  return { status:'active', employeeId, todayNet, monthNet, todayTransactions:todayCount, monthTransactions:monthCount, period:keys.month };
});
