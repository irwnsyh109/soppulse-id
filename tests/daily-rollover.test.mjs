import assert from 'node:assert/strict';
import { wibDateKey, calculateNetScore, buildRolloverEmployee } from '../workers/daily-rollover.mjs';
import { readFileSync } from 'node:fs';
const workerSource = readFileSync(new URL('../workers/daily-rollover.mjs', import.meta.url), 'utf8');

assert.equal(wibDateKey(Date.UTC(2026,11,10,16,59,59)), '2026-12-10',
  'one second before midnight WIB must remain on the prior date');
assert.equal(wibDateKey(Date.UTC(2026,11,10,17,0,0)), '2026-12-11',
  '17:00 UTC must be midnight WIB on the next date');

const employee = { ledgerScoreDate:'2026-12-10', ledgerDailyScore:-8, ledgerBalance:30, ledgerVersion:4 };
assert.equal(calculateNetScore(employee,'2026-12-10'),-8,
  'daily snapshot must use the committed server Ledger balance for its date');
assert.equal(calculateNetScore(employee,'2026-12-11'),0,
  'a prior-date Ledger projection must never leak into the next WIB day');
assert.equal(calculateNetScore({...employee,ledgerDailyScore:'invalid'},'2026-12-10'),0,
  'invalid projected values must fail closed');
assert.equal(calculateNetScore({...employee,ledgerScoreDate:''},'2026-12-10'),0,
  'missing Ledger date must produce a zero snapshot');

assert(workerSource.includes('calculateNetScore(emp,priorDate)'), 'rollover must snapshot the Ledger value for the exact WIB date');
assert(workerSource.includes('emp.dailyRolloverDate=today'), 'rollover must stamp its own date independently of attendance');
assert(workerSource.includes("source:'ledger_daily_v3'"), 'server snapshots must use the attendance-independent Ledger source');
assert(workerSource.includes('schemaVersion:3'), 'server rollover must create v3 daily snapshots');
assert(!/attendance|absen|check.?in|qr_attendance/i.test(workerSource),
  'daily rollover must not read or write attendance data');
assert(!workerSource.includes('function pointRules') && !workerSource.includes('function normalizeChecks'),
  'rollover must not retain the legacy client assessment scoring calculator');

const source = {
  ledgerScoreDate:'2026-12-10',ledgerDailyScore:12,ledgerBalance:30,ledgerVersion:4,
  checks:{quizPassCount:99,areaFindings:[{severity:'berat'}]}
};
const rolled = buildRolloverEmployee(source,'EMP1','2026-12-10','2026-12-11',1234);
assert.equal(rolled.dailySnapshots['2026-12-10'].netScore,12);
assert.equal(rolled.dailySnapshots['2026-12-10'].countedDay,true,
  'every active employee day is counted without attendance tracking');
assert.equal(rolled.dailySnapshots['2026-12-10'].source,'ledger_daily_v3');
assert.equal(rolled.dailySnapshots['2026-12-10'].schemaVersion,3);
assert.equal(rolled.ledgerBalance,30,'rollover must preserve lifetime Ledger balance');
assert.equal(rolled.ledgerVersion,4,'rollover must preserve Ledger sequence');
assert.equal(rolled.ledgerDailyScore,0,'new-day daily Ledger balance must reset to zero');
assert.equal(rolled.ledgerScoreDate,'2026-12-11');
assert.equal(rolled.dailyRolloverDate,'2026-12-11');
assert.equal('attendanceStatus' in rolled,false);
assert.equal('checkIn' in rolled,false);
assert.equal('scoreDate' in rolled,false);

const retried = buildRolloverEmployee({...rolled,ledgerDailyScore:18,ledgerScoreDate:'2026-12-10'},
  'EMP1','2026-12-10','2026-12-11',5678);
assert.equal(retried.dailySnapshots['2026-12-10'].netScore,12,
  'partial rollover retry must not replace an already-created prior-day snapshot');
assert(workerSource.includes('getJson(base,EMP_PATH+\'/\'+id,token,true)'),
  'each employee must be read with an ETag before rollover writes');
assert(workerSource.includes('putJson(base,EMP_PATH+\'/\'+id,token,next,current.etag'),
  'employee rollover writes must use ETag compare-and-set against concurrent Ledger projection');
assert(workerSource.includes('if (!alreadyRolled)'),
  'rollover must preserve partial-run retry safety');

console.log('WIB clock and attendance-independent Ledger rollover tests passed.');
