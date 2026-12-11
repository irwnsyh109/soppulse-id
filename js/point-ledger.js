/* SOPPulse Point Ledger v1
 * Isolated append-only ledger adapter for Firebase Realtime Database (compat SDK).
 * Does not modify legacy employee scores or legacy pointlog.
 */
(function (global) {
  'use strict';

  const ROOT = 'soppulse_points_v1';

  function required(value, label) {
    const v = String(value == null ? '' : value).trim();
    if (!v) throw new Error(label + ' wajib diisi.');
    return v;
  }

  function safeKey(value, label) {
    const v = required(value, label);
    if (/[.#$\[\]/]/.test(v)) throw new Error(label + ' mengandung karakter yang tidak valid.');
    return v;
  }

  function signedInteger(value) {
    const n = Number(value);
    if (!Number.isSafeInteger(n)) throw new Error('amount harus bilangan bulat yang valid.');
    return n;
  }

  function createPointLedger(options) {
    options = options || {};
    const db = options.database;
    if (!db || typeof db.ref !== 'function') throw new Error('Firebase Realtime Database belum tersedia.');
    const rootPath = options.rootPath || ROOT;
    const now = options.now || Date.now;
    const idFactory = options.idFactory || function () {
      return db.ref(rootPath + '/transactions').push().key;
    };

    function normalize(input) {
      const subjectType = required(input.subjectType, 'subjectType');
      if (subjectType !== 'employee' && subjectType !== 'team') throw new Error('subjectType harus employee atau team.');
      const sourceType = required(input.sourceType, 'sourceType');
      const allowedSources = [
        'individual_audit_session', 'area_audit', 'area_improvement',
        'pop_quiz_session', 'spv_appreciation', 'manual_correction', 'reversal'
      ];
      if (!allowedSources.includes(sourceType)) throw new Error('sourceType tidak dikenal.');
      const amount = signedInteger(input.amount);
      if (amount === 0 && !['pop_quiz_session','individual_audit_session'].includes(sourceType)) throw new Error('Transaksi nol hanya diizinkan untuk sesi Pop Quiz atau Audit Individu yang netral.');
      if (sourceType === 'spv_appreciation') {
        required(input.reason, 'Alasan apresiasi');
        if (!Array.isArray(input.evidenceRefs) || !input.evidenceRefs.length) {
          throw new Error('Apresiasi SPV wajib memiliki minimal satu bukti.');
        }
      }
      if (sourceType === 'individual_audit_session' && amount > 0) throw new Error('Audit Individu tidak boleh menambah poin karyawan.');
      if (sourceType === 'area_audit' && ![-5, -10, -15].includes(amount)) throw new Error('Audit Area hanya menerima pengurangan -5, -10, atau -15 poin tim.');
      if (sourceType === 'area_improvement' && amount !== 5) throw new Error('Perbaikan Area harus bernilai +5 poin tim.');
      if (sourceType === 'area_audit' && subjectType !== 'team') {
        throw new Error('Audit Area hanya boleh dicatat sebagai transaksi tim.');
      }
      if (sourceType === 'pop_quiz_session' && subjectType !== 'employee') {
        throw new Error('Pop Quiz harus dicatat ke karyawan.');
      }
      const periodKey = required(input.periodKey, 'periodKey');
      if (!/^\d{4}-\d{2}$/.test(periodKey)) throw new Error('periodKey harus berformat YYYY-MM.');
      const sourceId = safeKey(input.sourceId, 'sourceId');
      const subjectId = safeKey(input.subjectId, 'subjectId');
      const idempotencyKey = safeKey(input.idempotencyKey || [
        input.migrationPeriod || 'unassigned', sourceType, sourceId, subjectType, subjectId
      ].join('|').replace(/[.#$\[\]/]/g, '_'), 'idempotencyKey');
      const transactionId = safeKey(input.transactionId || idFactory(), 'transactionId');
      const record = {
        transactionId: transactionId,
        subjectType: subjectType,
        subjectId: subjectId,
        sourceType: sourceType,
        sourceId: sourceId,
        amount: amount,
        reason: String(input.reason || '').trim().slice(0, 500),
        createdBy: required(input.createdBy, 'createdBy'),
        createdAt: input.createdAt || now(),
        periodKey: periodKey,
        migrationPeriod: required(input.migrationPeriod, 'migrationPeriod'),
        idempotencyKey: idempotencyKey,
        status: 'committed'
      };
      if (input.teamId) record.teamId = safeKey(input.teamId, 'teamId');
      if (input.areaId) record.areaId = safeKey(input.areaId, 'areaId');
      if (input.sessionId) record.sessionId = safeKey(input.sessionId, 'sessionId');
      if (Array.isArray(input.evidenceRefs) && input.evidenceRefs.length) {
        record.evidenceRefs = input.evidenceRefs.map((x) => String(x).trim()).filter(Boolean).slice(0, 10);
      }
      if (input.reversesTransactionId) record.reversesTransactionId = safeKey(input.reversesTransactionId, 'reversesTransactionId');
      if (input.metadata && typeof input.metadata === 'object') record.metadata = input.metadata;
      return record;
    }

    async function commit(input) {
      const record = normalize(input);
      const migrationSnap = await db.ref(rootPath + '/config/migration').once('value');
      const migration = migrationSnap.val() || {};
      if (migration.status !== 'active' || migration.activePeriod !== record.migrationPeriod) {
        throw new Error('Point Ledger belum aktif untuk periode ini.');
      }
      const cutoverAt = Number(migration.cutoverAt);
      if (!Number.isFinite(cutoverAt) || cutoverAt <= 0 || Number(record.createdAt) < cutoverAt) {
        throw new Error('Transaksi berada sebelum cutover atau waktu cutover belum dikonfigurasi.');
      }
      const rootRef = db.ref(rootPath);
      let resultRecord = null;
      let wasExisting = false;
      const result = await rootRef.transaction(function (current) {
        resultRecord = null;
        wasExisting = false;
        const state = current && typeof current === 'object' ? current : {};
        state.transactions = state.transactions || {};
        state.idempotency = state.idempotency || {};
        state.indexes = state.indexes || { employees: {}, teams: {} };
        const existingId = state.idempotency[record.idempotencyKey];
        if (existingId) {
          const existing = state.transactions[existingId] || null;
          if (!existing) throw new Error('Penanda idempotensi tidak memiliki transaksi tujuan.');
          const samePayload = existing.subjectType === record.subjectType
            && existing.subjectId === record.subjectId
            && existing.sourceType === record.sourceType
            && existing.sourceId === record.sourceId
            && Number(existing.amount) === record.amount
            && existing.periodKey === record.periodKey
            && existing.migrationPeriod === record.migrationPeriod;
          if (!samePayload) throw new Error('Konflik: idempotencyKey sudah digunakan untuk transaksi berbeda.');
          resultRecord = existing;
          wasExisting = true;
          return state;
        }
        if (state.transactions[record.transactionId]) return;
        if (record.reversesTransactionId) {
          const original = state.transactions[record.reversesTransactionId];
          if (!original) throw new Error('Transaksi asal untuk reversal tidak ditemukan.');
          const alreadyReversed = Object.values(state.transactions).some(function (tx) {
            return tx && tx.reversesTransactionId === record.reversesTransactionId;
          });
          if (alreadyReversed) throw new Error('Transaksi asal sudah pernah dibalik.');
          if (record.amount !== -Number(original.amount)) throw new Error('Nilai reversal harus berlawanan persis dengan transaksi asal.');
        }
        state.transactions[record.transactionId] = record;
        state.idempotency[record.idempotencyKey] = record.transactionId;
        const group = record.subjectType === 'employee' ? 'employees' : 'teams';
        state.indexes[group] = state.indexes[group] || {};
        state.indexes[group][record.subjectId] = state.indexes[group][record.subjectId] || {};
        state.indexes[group][record.subjectId][record.periodKey] = state.indexes[group][record.subjectId][record.periodKey] || {};
        state.indexes[group][record.subjectId][record.periodKey][record.transactionId] = true;
        resultRecord = record;
        return state;
      }, undefined, false);
      if (!result.committed) throw new Error('Transaksi ledger tidak berhasil dikomit.');
      if (!resultRecord) {
        const latest = result.snapshot && result.snapshot.val();
        const existingId = latest && latest.idempotency && latest.idempotency[record.idempotencyKey];
        resultRecord = existingId && latest.transactions && latest.transactions[existingId];
      }
      if (!resultRecord) throw new Error('Ledger tersimpan, tetapi hasil transaksi tidak dapat dibaca.');
      return { created: !wasExisting, transaction: resultRecord };
    }

    async function list(subjectType, subjectId, periodKey) {
      const snap = await db.ref(rootPath + '/transactions').once('value');
      const rows = [];
      snap.forEach(function (child) {
        const tx = child.val();
        if (!tx || tx.status !== 'committed') return;
        if (subjectType && tx.subjectType !== subjectType) return;
        if (subjectId && tx.subjectId !== subjectId) return;
        if (periodKey && tx.periodKey !== periodKey) return;
        rows.push(tx);
      });
      return rows.sort(function (a, b) {
        return Number(a.createdAt || 0) - Number(b.createdAt || 0);
      });
    }

    async function balance(subjectType, subjectId, periodKey) {
      const rows = await list(subjectType, subjectId, periodKey);
      return rows.reduce(function (sum, tx) { return sum + Number(tx.amount || 0); }, 0);
    }

    return Object.freeze({ commit: commit, list: list, balance: balance, rootPath: rootPath });
  }

  global.SOPPulsePointLedger = Object.freeze({
    ROOT: ROOT,
    create: createPointLedger
  });
})(typeof window !== 'undefined' ? window : globalThis);
