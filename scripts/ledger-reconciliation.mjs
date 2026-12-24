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
      dailySnapshots: 'Daily net snapshots are authoritative for historical daily/monthly archive totals when schemaVersion >= 2 and source is daily_ledger_v3 (or retained legacy qr_attendance_v2).',
      monthlyArchives: 'Legacy average-only archives cannot be safely converted into monthly net totals.'
    },
    summary: {
      employees: 0, ledgerProjectionIncluded: Object.hasOwn(root,'ledgerProjection'), ledgerEvents: 0, ledgerDelta: 0, datedLedgerEvents: 0,
      undatedLedgerEvents: 0, pointlogEntries: 0, pointlogDelta: 0,
      matchedLedgerPointlogIds: 0, pendingQuiz: 0, pendingIndividualAudit: 0,
      validDailySnapshots: 0, legacyAverageArchives: 0, teamProjections: 0, teamLedgerEvents: 0, warnings: 0
    },
    employees: [], teams: [],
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
    // Reconcile the append-only event chain against the employee's projected balance/version.
    const versionRows=projectedEvents.map(event=>({version:num(event.ledgerVersion),event}))
      .filter(row=>Number.isSafeInteger(row.version)&&row.version>0)
      .sort((a,b)=>a.version-b.version);
    let expectedVersion=1, previousBalance=0, chainValid=true;
    const dailyRunning={};
    for(const row of versionRows){
      if(row.version!==expectedVersion){
        localWarnings.push('Ledger version gap or duplicate: expected '+expectedVersion+' but found '+row.version);
        chainValid=false;
      }
      const delta=num(row.event.delta), balanceAfter=num(row.event.balanceAfter);
      const isEmployeeReset=row.event.type==='employee_ledger_reset';
      const day=String(row.event.scoreDate||'');
      if(isEmployeeReset){
        // Explicit restore boundary: historical events remain immutable, but the new employee epoch opens at zero.
        previousBalance=0;
        if(/^\\d{4}-\\d{2}-\\d{2}$/.test(day))dailyRunning[day]=0;
      }
      if(delta!==null && balanceAfter!==null && chainValid &&
         round(balanceAfter)!==round(previousBalance+delta))
        localWarnings.push('balanceAfter does not reconcile at Ledger version '+row.version);
      if(balanceAfter!==null) previousBalance=balanceAfter;
      if(/^\\d{4}-\\d{2}-\\d{2}$/.test(day) && delta!==null){
        dailyRunning[day]=(dailyRunning[day]||0)+delta;
        const dailyAfter=num(row.event.dailyBalanceAfter);
        if(dailyAfter!==null && round(dailyAfter)!==round(dailyRunning[day]))
          localWarnings.push('dailyBalanceAfter does not reconcile by scoreDate at event '+safeId(row.event.eventId));
      }
      expectedVersion=row.version+1;
    }
    const projectedMaxVersion=versionRows.length?versionRows[versionRows.length-1].version:0;
    const employeeLedgerVersion=num(emp.ledgerVersion), employeeLedgerBalance=num(emp.ledgerBalance);
    if(employeeLedgerVersion!==null && employeeLedgerVersion!==projectedMaxVersion)
      localWarnings.push('Employee ledgerVersion does not match highest projected event version.');
    if(employeeLedgerBalance!==null && versionRows.length &&
       round(employeeLedgerBalance)!==round(previousBalance))
      localWarnings.push('Employee ledgerBalance does not match latest projected balanceAfter.');
    if(employeeLedgerBalance!==null && !versionRows.length && employeeLedgerBalance!==0)
      localWarnings.push('Employee has non-zero ledgerBalance but no projected Ledger events.');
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
      s && Number(s.schemaVersion)>=2 && ['daily_ledger_v3','qr_attendance_v2'].includes(String(s.source||'')) &&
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
      legacyScore, ledger:{eventCount:projectedEvents.length,deltaSum:round(ledgerDelta),types:ledgerTypes,datedEvents:datedCount,undatedEvents:undatedCount,projectedMaxVersion,employeeLedgerVersion,employeeLedgerBalance,latestProjectedBalance:versionRows.length?num(versionRows[versionRows.length-1].event.balanceAfter):null,deltaByWibDate:Object.fromEntries(Object.entries(ledgerByDate).map(([k,v])=>[k,round(v)]))},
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
  // Reconcile Brand/Team projection from the same immutable Ledger event mirror.
  const teamEvents=new Map();
  for(const [employeeId,raw] of Object.entries(employees)){
    const events=Object.values(object(object(projection[employeeId]).events)).filter(x=>x&&typeof x==='object');
    for(const event of events){
      if(event.attributionScope!=='brand'||!['audit_area','area_improvement'].includes(String(event.type||'')))continue;
      const teamId=safeId(event.teamId);
      if(!teamId){report.warnings.push({scope:'team',employeeId,message:'Brand Ledger event is missing teamId: '+safeId(event.eventId)});continue;}
      const rows=teamEvents.get(teamId)||[];
      rows.push({...event,employeeId:String(event.employeeId||employeeId)});
      teamEvents.set(teamId,rows);
    }
  }
  const teamProjection=object(root.teamLedgerProjection);
  for(const [teamId,events] of teamEvents){
    const localWarnings=[];
    const versions=events.map(event=>({version:num(event.teamLedgerVersion),event}))
      .filter(row=>Number.isSafeInteger(row.version)&&row.version>0)
      .sort((a,b)=>a.version-b.version);
    let expectedVersion=1,previousBalance=0,chainValid=true;
    const dailyRunning={},monthlyRunning={};
    for(const row of versions){
      const event=row.event,delta=num(event.delta),balanceAfter=num(event.teamBalanceAfter);
      const day=String(event.scoreDate||''),month=/^\d{4}-\d{2}-\d{2}$/.test(day)?day.slice(0,7):null;
      if(row.version!==expectedVersion){localWarnings.push('Team Ledger version gap or duplicate: expected '+expectedVersion+' but found '+row.version);chainValid=false;}
      if(delta===null)localWarnings.push('Team Ledger event has invalid delta: '+safeId(event.eventId));
      if(balanceAfter===null)localWarnings.push('Team Ledger event has invalid balanceAfter: '+safeId(event.eventId));
      if(chainValid&&delta!==null&&balanceAfter!==null&&round(balanceAfter)!==round(previousBalance+delta))
        localWarnings.push('Team balanceAfter does not reconcile at team Ledger version '+row.version);
      if(balanceAfter!==null)previousBalance=balanceAfter;
      if(month&&delta!==null){
        dailyRunning[day]=(dailyRunning[day]||0)+delta;
        monthlyRunning[month]=(monthlyRunning[month]||0)+delta;
        const dailyAfter=num(event.teamDailyBalanceAfter);
        if(dailyAfter!==null&&round(dailyAfter)!==round(dailyRunning[day]))
          localWarnings.push('Team dailyBalanceAfter does not reconcile at event '+safeId(event.eventId));
      }
      expectedVersion=row.version+1;
    }
    const stored=teamProjection[teamId];
    if(!stored||typeof stored!=='object'||Array.isArray(stored)){
      localWarnings.push('Team Ledger projection record is missing.');
    }else{
      const latestVersion=versions.length?versions[versions.length-1].version:0;
      if(num(stored.ledgerVersion)!==latestVersion)localWarnings.push('Team projection ledgerVersion does not match highest event version.');
      if(versions.length&&num(stored.ledgerBalance)!==previousBalance)localWarnings.push('Team projection lifetime balance does not match latest event.');
      if(!versions.length&&num(stored.ledgerBalance)!==0)localWarnings.push('Team projection has a non-zero balance without projected Ledger events.');
      const storedDaily=object(stored.dailyBalances),storedMonthly=object(stored.monthlyBalances);
      for(const [day,value] of Object.entries(dailyRunning))if(num(storedDaily[day])!==round(value))localWarnings.push('Team daily rollup does not reconcile for '+day+'.');
      for(const [month,value] of Object.entries(monthlyRunning))if(num(storedMonthly[month])!==round(value))localWarnings.push('Team monthly rollup does not reconcile for '+month+'.');
      for(const [day,value] of Object.entries(storedDaily))if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||num(value)===null)localWarnings.push('Team daily rollup contains an invalid entry: '+day);
      for(const [month,value] of Object.entries(storedMonthly))if(!/^\d{4}-\d{2}$/.test(month)||num(value)===null)localWarnings.push('Team monthly rollup contains an invalid entry: '+month);
    }
    report.teams.push({teamId,eventCount:events.length,projectedMaxVersion:versions.length?versions[versions.length-1].version:0,latestProjectedBalance:versions.length?num(versions[versions.length-1].event.teamBalanceAfter):null,deltaByMonth:Object.fromEntries(Object.entries(monthlyRunning).map(([k,v])=>[k,round(v)])),warnings:localWarnings});
    report.summary.teamLedgerEvents+=events.length;
    report.summary.teamProjections++;
    for(const message of localWarnings)report.warnings.push({scope:'team',teamId,message});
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
