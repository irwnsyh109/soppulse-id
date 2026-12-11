#!/usr/bin/env node
/**
 * Read-only SOPPulse legacy point reconciliation.
 *
 * Usage:
 *   node tools/reconcile-point-ledger.mjs <sanitized-rtdb-export.json> <YYYY-MM-DD>
 *
 * The input must be a sanitized Firebase RTDB JSON export containing, where
 * available: soppulse_v11/employees, soppulse_v11/meta,
 * soppulse_v11/pointlog, soppulse_attendance_v11, and soppulse_members_v11.
 *
 * This tool never connects to Firebase and never writes to the source export.
 * It prints JSON to stdout and writes nothing unless the shell redirects output.
 */

import fs from 'node:fs';

const DEFAULT_RULES = {
  dirtyLight: -5,
  dirtyMedium: -10,
  dirtyHeavy: -15,
  remedial: 5,
  quizPass: 5,
  quizFail: -5,
};
const EMP_ID_RE = /^[A-Za-z0-9_-]{3,20}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function number(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function asRows(value) {
  if (Array.isArray(value)) return value.filter(x => x && typeof x === 'object');
  if (value && typeof value === 'object') return Object.values(value).filter(x => x && typeof x === 'object');
  return [];
}
function getPts(meta) {
  const p = meta?.rules?.pts || {};
  return {
    dirtyLight: clamp(Math.round(number(p.dirtyLight, DEFAULT_RULES.dirtyLight)), -100, 0),
    dirtyMedium: clamp(Math.round(number(p.dirtyMedium, DEFAULT_RULES.dirtyMedium)), -100, 0),
    dirtyHeavy: clamp(Math.round(number(p.dirtyHeavy, DEFAULT_RULES.dirtyHeavy)), -100, 0),
    remedial: clamp(Math.round(number(p.remedial, DEFAULT_RULES.remedial)), 0, 100),
    quizPass: clamp(Math.round(number(p.quizPass, DEFAULT_RULES.quizPass)), 0, 100),
    quizFail: clamp(Math.round(number(p.quizFail, DEFAULT_RULES.quizFail)), -100, 0),
  };
}
function attendanceIndex(root, date) {
  const members = root?.soppulse_members_v11 || {};
  const attendance = root?.soppulse_attendance_v11 || {};
  const byEmp = new Map();
  const memberByUid = new Map(Object.entries(members).map(([uid, m]) => [uid, m || {}]));
  for (const [uid, days] of Object.entries(attendance)) {
    const a = days?.[date];
    if (!a || a.date !== date || a.status !== 'present' || !a.checkIn || !EMP_ID_RE.test(String(a.empId || ''))) continue;
    const member = memberByUid.get(uid);
    const mappingValid = !!member && member.status === 'approved' && String(member.empId) === String(a.empId);
    const previous = byEmp.get(String(a.empId));
    byEmp.set(String(a.empId), {
      checkedIn: true,
      checkIn: String(a.checkIn),
      uid,
      mappingValid,
      mappingStatus: !member ? 'membership_missing' : member.status !== 'approved' ? 'membership_not_approved' : String(member.empId) !== String(a.empId) ? 'membership_empid_mismatch' : 'ok',
      duplicateAttendanceUid: !!previous,
    });
  }
  return byEmp;
}
function embeddedPointRows(emp) {
  return asRows(emp?.pointlog ?? emp?.pointLog);
}
function wibDate(timestamp) {
  const ts = number(timestamp, NaN);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(ts));
}
function pointlogStats(rows, date) {
  const dated = rows.filter(row => wibDate(row.ts ?? row.timestamp) === date);
  const undatedCount = rows.filter(row => !wibDate(row.ts ?? row.timestamp)).length;
  const sum = list => list.reduce((total, row) => total + number(row.delta, NaN), 0);
  return {
    count: rows.length,
    dailyCount: dated.length,
    dailyDeltaSum: dated.length ? sum(dated) : null,
    allTimeDeltaSum: rows.length ? sum(rows) : null,
    undatedCount,
  };
}
function inspectEmployee(id, emp, date, pts, attendance, separatePointlog) {
  const c = emp?.checks || {};
  const att = attendance.get(String(id)) || { checkedIn: false, mappingValid: false, mappingStatus: 'attendance_missing' };
  const scoreDateMatches = String(emp?.scoreDate || '') === date;
  const eligibleByLegacyLogic = att.checkedIn && scoreDateMatches;
  const areaFindings = asRows(c.areaFindings).slice(0, 100);
  const areaImprovements = asRows(c.areaImprovements).slice(0, 100);
  const individual = c.individualAudit || {};
  const individualDelta = ['grooming', 'uniform', 'hygiene', 'posture']
    .reduce((sum, key) => sum + clamp(Math.round(number(individual[key], 0) / 5) * 5, -15, 0), 0);
  const areaDelta = areaFindings.reduce((sum, f) => sum + (
    f.severity === 'berat' ? pts.dirtyHeavy :
    f.severity === 'sedang' ? pts.dirtyMedium : pts.dirtyLight
  ), 0);
  const improvementDelta = areaImprovements.length * pts.remedial;
  const quizPassCount = clamp(Math.floor(number(c.quizPassCount ?? c.quizPass, 0)), 0, 50);
  const quizFailCount = clamp(Math.floor(number(c.quizFailCount ?? c.quizFail, 0)), 0, 50);
  const manualAdj = Math.round(number(emp?.manualAdj, 0));
  const computedLegacyScore = eligibleByLegacyLogic
    ? areaDelta + improvementDelta + individualDelta + quizPassCount * pts.quizPass + quizFailCount * pts.quizFail + manualAdj
    : 0;

  const embedded = embeddedPointRows(emp);
  const separate = asRows(separatePointlog?.[id]);
  const missingReasons = [];
  for (const [key, value] of Object.entries(individual)) {
    if (number(value) !== 0 && !asRows(c.individualAuditHistory).some(h => number(h.values?.[key]) === number(value) && String(h.reasons?.[key] || '').trim())) {
      missingReasons.push('individual:' + key);
    }
  }
  for (const f of areaFindings) if (!String(f.note || '').trim()) missingReasons.push('area_finding:' + String(f.id || 'unknown'));
  for (const f of areaImprovements) if (!String(f.note || '').trim()) missingReasons.push('area_improvement:' + String(f.id || 'unknown'));

  const storedFinal = emp?.finalScore == null ? null : number(emp.finalScore, NaN);
  const storedClosing = emp?.closingScore == null ? null : number(emp.closingScore, NaN);
  const embeddedStats = pointlogStats(embedded, date);
  const separateStats = pointlogStats(separate, date);
  const discrepancies = [];
  if (storedFinal !== null && storedFinal !== computedLegacyScore) discrepancies.push('finalScore_vs_legacy_computed');
  if (storedClosing !== null && storedClosing !== computedLegacyScore) discrepancies.push('closingScore_vs_legacy_computed');
  if (embeddedStats.dailyDeltaSum !== null && embeddedStats.dailyDeltaSum !== computedLegacyScore) discrepancies.push('embedded_pointlog_daily_vs_legacy_computed');
  if (separateStats.dailyDeltaSum !== null && separateStats.dailyDeltaSum !== computedLegacyScore) discrepancies.push('separate_pointlog_daily_vs_legacy_computed');
  if (embeddedStats.undatedCount || separateStats.undatedCount) discrepancies.push('pointlog_entries_without_timestamp');
  if (!att.checkedIn) discrepancies.push('attendance_missing_for_date');
  else if (!att.mappingValid) discrepancies.push(att.mappingStatus);

  const ids = [...embedded, ...separate].map(x => String(x.id || x.txId || '')).filter(Boolean);
  const duplicateIds = [...new Set(ids.filter((value, index) => ids.indexOf(value) !== index))];
  return {
    employeeId: String(id),
    employeeName: String(emp?.name || ''),
    businessDate: date,
    attendance: { checkedIn: att.checkedIn, checkIn: att.checkIn || null, membershipMapping: att.mappingStatus },
    scoreDateMatches,
    eligibleByLegacyLogic,
    components: { areaDelta, improvementDelta, individualDelta, quizPassCount, quizFailCount, manualAdj },
    computedLegacyScore,
    storedFinalScore: storedFinal,
    storedClosingScore: storedClosing,
    embeddedPointlog: embeddedStats,
    separatePointlog: separateStats,
    areaFindingCount: areaFindings.length,
    areaImprovementCount: areaImprovements.length,
    individualAuditHistoryCount: asRows(c.individualAuditHistory).slice(-100).length,
    quizSessionCount: asRows(c.quizSessions).slice(-100).length,
    missingReasons,
    duplicateTransactionIds: duplicateIds,
    duplicateIdScope: 'Potential duplicate IDs across embedded and separate legacy paths; review before treating as duplicate application.',
    discrepancies,
  };
}

function main() {
  const [inputPath, date] = process.argv.slice(2);
  if (!inputPath || !date || !DATE_RE.test(date)) {
    process.stderr.write('Usage: node tools/reconcile-point-ledger.mjs <sanitized-export.json> <YYYY-MM-DD>\n');
    process.exitCode = 2;
    return;
  }
  const raw = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const root = raw?.soppulse_v11 ? raw : raw?.root?.soppulse_v11 ? raw.root : raw;
  const employees = root?.soppulse_v11?.employees || root?.employees || {};
  const meta = root?.soppulse_v11?.meta || root?.meta || {};
  const separatePointlog = root?.soppulse_v11?.pointlog || root?.pointlog || {};
  const attendance = attendanceIndex(root, date);
  const pts = getPts(meta);
  const rows = Object.entries(employees).map(([id, emp]) => inspectEmployee(id, emp || {}, date, pts, attendance, separatePointlog));
  const summary = {
    tool: 'SOPPulse read-only legacy point reconciliation',
    businessDate: date,
    employeeCount: rows.length,
    discrepancyEmployeeCount: rows.filter(x => x.discrepancies.length).length,
    missingAttendanceCount: rows.filter(x => x.discrepancies.includes('attendance_missing_for_date')).length,
    invalidMembershipMappingCount: rows.filter(x => x.attendance.checkedIn && x.attendance.membershipMapping !== 'ok').length,
    duplicateTransactionIdCount: rows.reduce((sum, x) => sum + x.duplicateTransactionIds.length, 0),
    note: 'Diagnostic only. No values are corrected, no Firebase connection is made, and no source data is written.',
  };
  process.stdout.write(JSON.stringify({ summary, employees: rows }, null, 2) + '\n');
}
main();
