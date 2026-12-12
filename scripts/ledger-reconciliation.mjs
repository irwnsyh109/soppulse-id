#!/usr/bin/env node
/**
 * SOPPulse read-only Ledger reconciliation.
 * Usage: node scripts/ledger-reconciliation.mjs <firebase-rtdb-export.json>
 * Accepts either a full RTDB export or an object containing soppulse_v11.
 * Never writes to Firebase or modifies the input.
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const WIB = 'Asia/Jakarta';
const dateKey = value => {
  if (!Number.isFinite(Number(value))) return null;
  return new Intl.DateTimeFormat('en-CA', {timeZone:WIB,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Number(value)));
};
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const arr = value => Array.isArray(value) ? value : [];
const num = value => Number.isFinite(Number(value)) ? Number(value) : null;
const sum = values => values.reduce((a,b)=>a+(Number(b)||0),0);
const safeId = value => String(value ?? '');
const round = value => Math.round(value*100)/100;

function unwrap(root) {
  if (root.soppulse_v11 && typeof root.soppulse_v11 === 'object') return root.soppulse_v11;
  return root;
}
export function analyze(input) {
  const root = unwrap(object(input));
  const employees = object(root.employees);
  const projection = object(root.ledgerProjection);
  const meta = object(root.meta);
  const report = {
    generatedAt: new Date().toISOString(),
    timezone: WIB,
    mode: 'READ_ONLY',
    sourceCoverage: {
      ledgerProjection: 'Append-only mirror of events committed through the new Ledger only; not yet a complete historical score source.',
      pointlog: 'Legacy score-change log; often overlaps Pop Quiz/Audit Individu and has no reliable event date field beyond ts.',
      dailySnapshots: 'Daily net snapshots are authoritative for historical daily/monthly archive totals when schemaVersion >= 2 and source is qr_attendance_v2.',
      monthlyArchives: 'Legacy average-only archives cannot be safely converted into monthly net totals.'
    },
    summary: {
      employees: 0, ledgerProjectionIncluded: Object.hasOwn(root,'ledgerProjection'), ledgerEvents: 0, ledgerDelta: 0, datedLedgerEvents: 0,
      undatedLedgerEvents: 0, pointlogEntries: 0, pointlogDelta: 0,
      matchedLedgerPointlogIds: 0, pendingQuiz: 0, pendingIndividualAudit: 0,
      validDailySnapshots: 0, legacyAverageArchives: 0, warnings: 0
    },
    employees: [],
    warnings: []
  };
  const globalEventIds = new Map();
  const globalPointIds = new Map();
  for (const [employeeId, raw] of Object.entries(employees)) {
    if (!raw || typeof raw !== 'object') continue;
    const emp = raw;
    const pointlogRaw = emp.pointlog;
    const pointlog = Array.isArray(pointlogRaw)
      ? pointlogRaw.map((v,i)=>[safeId(v?.id || 'legacy_'+i),v])
      : Object.entries(object(pointlogRaw));
    const pointMap = new Map(pointlog);
    const projectedEvents = Object.values(object(object(projection[employeeId]).events))
      .filter(x=>x && typeof x==='object');
    const localWarnings = [];
    const ledgerIds = new Set();
    let ledgerDelta = 0, datedCount = 0, undatedCount = 0;
    const ledgerByDate = {};
    const ledgerTypes = {};
    for (const event of projectedEvents) {
      const id=safeId(event.eventId);
      if (!id) { localWarnings.push('Ledger projection contains event without eventId.'); continue; }
      if (ledgerIds.has(id)) localWarnings.push('Duplicate eventId inside employee projection: '+id);
      ledgerIds.add(id);
      if (globalEventIds.has(id) && globalEventIds.get(id)!==employeeId) localWarnings.push('eventId reused across employees: '+id);
      globalEventIds.set(id,employeeId);
      const delta=num(event.delta);
      if (delta===null) localWarnings.push('Ledger event has invalid delta: '+id);
      else ledgerDelta+=delta;
      ledgerTypes[event.type]=(ledgerTypes[event.type]||0)+1;
      const day=/^\d{4}-\d{2}-\d{2}$/.test(String(event.scoreDate||'')) ? String(event.scoreDate) : dateKey(event.createdAt);
      if (day) { datedCount++; ledgerByDate[day]=(ledgerByDate[day]||0)+(delta||0); }
      else undatedCount++;
    }
    let pointlogDelta=0, matchedIds=0, pointlogCount=0;
    for (const [id,entry] of pointlog) {
      if (!entry || typeof entry!=='object') continue;
      pointlogCount++;
      const delta=num(entry.delta);
      if (delta!==null) pointlogDelta+=delta;
      if (id && ledgerIds.has(id)) {
        matchedIds++;
        const ledgerEvent=projectedEvents.find(x=>safeId(x.eventId)===id);
        if (ledgerEvent && delta!==null && num(ledgerEvent.delta)!==delta)
          localWarnings.push('Same eventId has different pointlog/Ledger deltas: '+id);
      }
      if (globalPointIds.has(id) && globalPointIds.get(id)!==employeeId) localWarnings.push('pointlog ID reused across employees: '+id);
      globalPointIds.set(id,employeeId);
    }
    const snapshots=Object.values(object(emp.dailySnapshots)).filter(s=>
      s && Number(s.schemaVersion)>=2 && s.source==='qr_attendance_v2' &&
      /^\d{4}-\d{2}-\d{2}$/.test(String(s.date||'')) && num(s.netScore)!==null);
    const snapshotRows=snapshots.map(s=>({
      date:s.date, netScore:num(s.netScore), countedDay:!!s.countedDay,
      ledgerKnownDelta:round(ledgerByDate[s.date]||0),
      unexplainedVsKnownLedger:round(num(s.netScore)-(ledgerByDate[s.date]||0))
    })).sort((a,b)=>a.date.localeCompare(b.date));
    const quizSessions=arr(emp.checks?.quizSessions);
    const auditHistory=arr(emp.checks?.individualAuditHistory);
    const pendingQuiz=quizSessions.filter(x=>x?.ledgerStatus==='pending').length;
    const pendingAudit=auditHistory.filter(x=>x?.ledgerStatus==='pending').length;
    const archiveSource={...object(root.months),...object(root.monthlyArchives)};
    const legacyAverageMonths=Object.entries(archiveSource)
      .filter(([key,archive])=>{
        const month=String(key).match(/([0-9]{4}-[0-9]{2})$/)?.[1] || String(archive?.month||'');
        const row=archive?.[employeeId] || archive?.employees?.[employeeId];
        return /^[0-9]{4}-[0-9]{2}$/.test(month) && row && row.net==null && Number.isFinite(Number(row.avg));
      })
      .map(([key,archive])=>String(key).match(/([0-9]{4}-[0-9]{2})$/)?.[1] || String(archive?.month||''));
    const legacyScore={finalScore:num(emp.finalScore),liveScore:num(emp.liveScore),closingScore:num(emp.closingScore),scoreDate:emp.scoreDate||null};
    const row={
      employeeId, name:String(emp.name||emp.employeeName||''),
      legacyScore, ledger:{eventCount:projectedEvents.length,deltaSum:round(ledgerDelta),types:ledgerTypes,datedEvents:datedCount,undatedEvents:undatedCount,deltaByWibDate:Object.fromEntries(Object.entries(ledgerByDate).map(([k,v])=>[k,round(v)]))},
      pointlog:{entryCount:pointlogCount,deltaSum:round(pointlogDelta),matchedLedgerIds:matchedIds},
      overlap:{matchedEventIds:matchedIds,pointlogOnly:Math.max(0,pointlogCount-matchedIds),ledgerOnly:Math.max(0,projectedEvents.length-matchedIds)},
      pending:{quiz:pendingQuiz,individualAudit:pendingAudit},
      dailySnapshots:snapshotRows, legacyAverageArchiveMonths:legacyAverageMonths,
      warnings:localWarnings
    };
    report.employees.push(row);
    report.summary.employees++;
    report.summary.ledgerEvents+=projectedEvents.length;
    report.summary.ledgerDelta+=ledgerDelta;
    report.summary.datedLedgerEvents+=datedCount;
    report.summary.undatedLedgerEvents+=undatedCount;
    report.summary.pointlogEntries+=pointlogCount;
    report.summary.pointlogDelta+=pointlogDelta;
    report.summary.matchedLedgerPointlogIds+=matchedIds;
    report.summary.pendingQuiz+=pendingQuiz;
    report.summary.pendingIndividualAudit+=pendingAudit;
    report.summary.validDailySnapshots+=snapshots.length;
    report.summary.legacyAverageArchives+=legacyAverageMonths.length;
    for(const warning of localWarnings) report.warnings.push({employeeId,message:warning});
  }
  report.summary.ledgerDelta=round(report.summary.ledgerDelta);
  report.summary.pointlogDelta=round(report.summary.pointlogDelta);
  report.summary.warnings=report.warnings.length;
  report.warnings.unshift({
    scope:'global',
    message:'Do not add Ledger delta, pointlog delta, current employee score, and dailySnapshots together. These are overlapping representations and different time scopes.'
  });
  if (!report.summary.ledgerProjectionIncluded) report.warnings.unshift({scope:'global',message:'ledgerProjection is absent from the input. Zero Ledger events must not be interpreted as zero committed transactions; provide a full RTDB export containing soppulse_v11/ledgerProjection.'});
  report.summary.warnings=report.warnings.length;
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file=process.argv[2];
  if(!file){console.error('Usage: node scripts/ledger-reconciliation.mjs <firebase-rtdb-export.json>');process.exit(2);}
  let parsed;
  try{parsed=JSON.parse(fs.readFileSync(file,'utf8'));}catch(error){console.error('Cannot read/parse Firebase export:',error.message);process.exit(2);}
  const result=analyze(parsed);
  process.stdout.write(JSON.stringify(result,null,2)+'\\n');
}
