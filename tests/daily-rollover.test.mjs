import assert from 'node:assert/strict';
import { wibDateKey, calculateNetScore, normalizeChecks } from '../workers/daily-rollover.mjs';
import { readFileSync } from 'node:fs';
const workerSource = readFileSync(new URL('../workers/daily-rollover.mjs', import.meta.url), 'utf8');

assert.equal(wibDateKey(Date.UTC(2026,11,10,16,59,59)), '2026-12-10',
  'one second before midnight WIB must remain on the prior date');
assert.equal(wibDateKey(Date.UTC(2026,11,10,17,0,0)), '2026-12-11',
  '17:00 UTC must be midnight WIB on the next date');

const employee = {
  manualAdj:2,
  checks:{
    individualAudit:{grooming:-5},
    areaFindings:[{severity:'berat'}],
    areaImprovements:[{note:'re-layout'}],
    quizPassCount:2,
    quizFailCount:1
  }
};
const rules={dirtyLight:-5,dirtyMedium:-10,dirtyHeavy:-15,remedial:5,quizPass:5,quizFail:-5};
assert.equal(calculateNetScore(employee,false,rules),0,
  'no verified check-in means no score regardless of assessment fields');
assert.equal(calculateNetScore(employee,true,rules),-8,
  'checked-in employee receives the uncapped net of all scoring categories');

const normalized=normalizeChecks({individualAudit:{grooming:-100,uniform:3},quizPassCount:100});
assert.equal(normalized.individualAudit.grooming,-15,'individual audit values remain capped at -15');
assert.equal(normalized.individualAudit.uniform,0,'positive individual audit values must not create reward points');
assert.equal(normalized.quizPassCount,50,'quiz counts remain capped at 50');
assert(workerSource.includes('emp.scoreDate === priorDate'), 'previous-day points must match the employee score date');
assert(workerSource.includes('emp.scoreDate = today'), 'rollover must stamp the new WIB score date');
assert(workerSource.includes("source:'qr_attendance_v2'"), 'server snapshots must be tagged as QR attendance v2');
assert(workerSource.includes('schemaVersion:2'), 'server rollover must not create legacy-version snapshots');

console.log('WIB clock and daily net rollover tests passed.');
