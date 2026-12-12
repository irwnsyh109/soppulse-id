const META_PATH = 'soppulse_v11/meta';
const EMP_PATH = 'soppulse_v11/employees';
const ATT_PATH = 'soppulse_attendance_v11';
const LOCK_PATH = META_PATH + '/rolloverLock';
const WIB_TZ = 'Asia/Jakarta';

const num = (value, fallback=0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function wibDateKey(timestamp=Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone:WIB_TZ, year:'numeric', month:'2-digit', day:'2-digit'
  }).formatToParts(new Date(timestamp));
  const p = Object.fromEntries(parts.filter(x => x.type !== 'literal').map(x => [x.type,x.value]));
  return p.year + '-' + p.month + '-' + p.day;
}

function addDays(key, amount) {
  const [year,month,day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month-1, day+amount)).toISOString().slice(0,10);
}

export function calculateNetScore(emp={}, checkedIn=false, scoreDate='') {
  if (!checkedIn || String(emp.ledgerScoreDate || '') !== String(scoreDate || '')) return 0;
  const value = Number(emp.ledgerDailyScore);
  if (!Number.isFinite(value)) return 0;
  return Math.max(-Number.MAX_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(value)));
}

export function buildRolloverEmployee(source,id,priorDate,today,attendanceDays={},now=Date.now()) {
  const emp = {...(source || {}),id};
  const snapshots = emp.dailySnapshots && typeof emp.dailySnapshots === 'object' && !Array.isArray(emp.dailySnapshots)
    ? {...emp.dailySnapshots} : {};
  const alreadyRolled = emp.scoreDate === today &&
    snapshots[priorDate]?.schemaVersion === 2 &&
    snapshots[priorDate]?.source === 'qr_attendance_v2';
  const priorAttendance = attendanceDays[priorDate];
  const hasAttendancePrior = !!priorAttendance;

  // A retry after a partial rollover must preserve the already-created snapshot.
  if (!alreadyRolled) {
    snapshots[priorDate] = {
      date:priorDate,
      netScore:calculateNetScore(emp,hasAttendancePrior && emp.scoreDate === priorDate,priorDate),
      attendanceStatus:hasAttendancePrior ? 'present' : 'off',
      countedDay:hasAttendancePrior,
      snapshotAt:now,
      schemaVersion:2,
      source:'qr_attendance_v2'
    };
  }
  Object.entries(attendanceDays).forEach(([date]) => {
    if (date !== priorDate && !snapshots[date]) {
      snapshots[date] = {
        date,netScore:0,attendanceStatus:'present',countedDay:true,
        snapshotAt:now,schemaVersion:2,source:'qr_attendance_v2'
      };
    }
  });

  const oldChecks = emp.checks || {};
  emp.dailySnapshots = snapshots;
  emp.checks = {
    individualAudit:{grooming:0,uniform:0,hygiene:0,posture:0},
    individualAuditHistory:Array.isArray(oldChecks.individualAuditHistory) ? oldChecks.individualAuditHistory.filter(x=>x&&typeof x==='object').slice(-100) : [],
    quizDraftPassCount:0,quizDraftFailCount:0,quizLocked:false,
    quizSessions:Array.isArray(oldChecks.quizSessions) ? oldChecks.quizSessions.filter(x=>x&&typeof x==='object').slice(-100) : [],
    areaFindings:[],areaImprovements:[],dirtyCount:0,remedialFixed:false,
    quizPassCount:0,quizFailCount:0,quizQuestion:''
  };
  emp.checkIn='';
  emp.attendanceStatus='off';
  emp.scoreDate=today;
  emp.manualAdj=0;
  emp.isClosed=false;
  emp.baseScore=0;emp.finalScore=0;emp.liveScore=0;emp.closingScore=0;
  emp.updatedAt=now;
  delete emp.checkOut;delete emp.shift;delete emp.lateWaivedOn;
  delete emp.pwHash;delete emp.firebaseEmail;
  return emp;
}

function pemBytes(pem) {
  const base64 = String(pem || '').replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i=0;i<binary.length;i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64Url(value) {
  const bytes = value instanceof Uint8Array ? value : new TextEncoder().encode(String(value));
  let binary = '';
  for (let i=0;i<bytes.length;i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

async function accessToken(serviceAccount) {
  const now = Math.floor(Date.now()/1000);
  const header = base64Url(JSON.stringify({alg:'RS256',typ:'JWT'}));
  const claim = base64Url(JSON.stringify({
    iss:serviceAccount.client_email,
    scope:'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
    aud:'https://oauth2.googleapis.com/token',
    iat:now, exp:now+3600
  }));
  const unsigned = header + '.' + claim;
  const key = await crypto.subtle.importKey(
    'pkcs8', pemBytes(serviceAccount.private_key),
    {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'}, false, ['sign']
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)
  ));
  const assertion = unsigned + '.' + base64Url(signature);
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method:'POST',
    headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({
      grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  });
  if (!response.ok) throw new Error('Google OAuth token error: HTTP ' + response.status);
  const data = await response.json();
  if (!data.access_token) throw new Error('Google OAuth did not return an access token.');
  return data.access_token;
}

function firebaseUrl(base, path, token) {
  return base.replace(/\/+$/,'') + '/' + path + '.json?auth=' + encodeURIComponent(token);
}

async function getJson(base, path, token, etag=false) {
  const response = await fetch(firebaseUrl(base,path,token), {
    headers:etag ? {'X-Firebase-ETag':'true'} : {}
  });
  if (!response.ok) throw new Error('Firebase read failed at ' + path + ': HTTP ' + response.status);
  return {value:await response.json(), etag:response.headers.get('ETag')};
}

async function putJson(base, path, token, value, etag) {
  const headers = {'Content-Type':'application/json'};
  if (etag) headers['If-Match'] = etag;
  return fetch(firebaseUrl(base,path,token), {
    method:'PUT', headers, body:JSON.stringify(value)
  });
}

async function releaseLock(base, token, owner) {
  try {
    const lock = await getJson(base,LOCK_PATH,token,true);
    if (lock.value?.owner === owner && lock.etag) {
      await putJson(base,LOCK_PATH,token,null,lock.etag);
    }
  } catch (_) {}
}

function validAttendance(record, date) {
  return !!(record && record.date === date && record.status === 'present' &&
    record.checkIn && /^[A-Z0-9_-]{3,20}$/.test(String(record.empId || '')));
}

export async function runRollover(env, scheduledTime=Date.now()) {
  if (!env.FIREBASE_DATABASE_URL || !env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    throw new Error('Set FIREBASE_DATABASE_URL and FIREBASE_SERVICE_ACCOUNT_JSON as Worker secrets.');
  }
  const base = env.FIREBASE_DATABASE_URL;
  const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const token = await accessToken(serviceAccount);
  const today = wibDateKey();
  const metaRead = await getJson(base,META_PATH,token);
  const meta = metaRead.value || {};
  const priorDate = String(meta.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(priorDate)) throw new Error('Firebase meta.date is missing or invalid.');
  if (priorDate >= today) return {status:'already-current',date:today};

  const owner = 'cloudflare-cron:' + String(scheduledTime);
  const lockRead = await getJson(base,LOCK_PATH,token,true);
  const lock = lockRead.value;
  const now = Date.now();
  if (lock && lock.date === priorDate && now - num(lock.startedAt) < 120000) {
    return {status:'another-rollover-running',date:priorDate};
  }
  const lockWrite = await putJson(base,LOCK_PATH,token,
    {date:priorDate,owner,startedAt:now},lockRead.etag || 'null_etag');
  if (lockWrite.status === 412) return {status:'lock-conflict',date:priorDate};
  if (!lockWrite.ok) throw new Error('Could not acquire rollover lock: HTTP ' + lockWrite.status);

  let lockOwned = true;
  try {
    const [freshMetaRead, employeesRead, attendanceRead] = await Promise.all([
      getJson(base,META_PATH,token),
      getJson(base,EMP_PATH,token),
      getJson(base,ATT_PATH,token)
    ]);
    const freshMeta = freshMetaRead.value || {};
    if (String(freshMeta.date || '') !== priorDate) {
      await releaseLock(base,token,owner);
      lockOwned = false;
      return {status:'date-already-advanced',date:wibDateKey()};
    }
    const employees = employeesRead.value || {};
    const attendance = attendanceRead.value || {};
    const attendanceByEmployee = {};
    Object.entries(attendance).forEach(([uid,days]) => {
      Object.entries(days || {}).forEach(([date,record]) => {
        if (date >= priorDate && date < today && validAttendance(record,date)) {
          const id = String(record.empId);
          attendanceByEmployee[id] ||= {};
          attendanceByEmployee[id][date] = record;
        }
      });
    });

    // Update each employee with an ETag compare-and-set. If the Ledger projector
    // changes a balance after our read, refetch and rebuild instead of clobbering it.
    for (const id of Object.keys(employees)) {
      if (!/^[A-Za-z0-9_-]{2,40}$/.test(id)) continue;
      let saved = false;
      for (let attempt=0;attempt<5;attempt++) {
        const current = await getJson(base,EMP_PATH+'/'+id,token,true);
        if (!current.value || typeof current.value !== 'object') break;
        const next = buildRolloverEmployee(current.value,id,priorDate,today,attendanceByEmployee[id] || {},now);
        const write = await putJson(base,EMP_PATH+'/'+id,token,next,current.etag || 'null_etag');
        if (write.status === 412) continue;
        if (!write.ok) throw new Error('Firebase employee rollover failed for '+id+': HTTP '+write.status);
        saved = true;
        break;
      }
      if (!saved) throw new Error('Employee rollover remained contended for '+id+'; retry will resume safely.');
    }

    // Advance the date only after every employee write is durable. A retry is safe:
    // buildRolloverEmployee preserves a snapshot already written for this priorDate.
    const latestMeta = await getJson(base,META_PATH,token,true);
    if (String(latestMeta.value?.date || '') !== priorDate) {
      await releaseLock(base,token,owner);
      lockOwned = false;
      return {status:'date-already-advanced',date:wibDateKey()};
    }
    if (latestMeta.value?.rolloverLock?.owner !== owner) {
      throw new Error('Rollover lock ownership changed before finalization.');
    }
    const nextMeta = {...latestMeta.value,isClosed:false,date:today,lastUpdated:now,rolloverLock:null};
    const metaWrite = await putJson(base,META_PATH,token,nextMeta,latestMeta.etag || 'null_etag');
    if (metaWrite.status === 412) throw new Error('Rollover metadata changed during finalization; retry safely.');
    if (!metaWrite.ok) throw new Error('Firebase rollover metadata update failed: HTTP '+metaWrite.status);
    lockOwned = false;
    return {status:'rolled-over',from:priorDate,to:today,employees:Object.keys(employees).length};
  } finally {
    if (lockOwned) await releaseLock(base,token,owner);
  }
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runRollover(env,controller.scheduledTime).then(result => {
      console.log('SOPPulse daily rollover:', JSON.stringify(result));
    }).catch(error => {
      console.error('SOPPulse daily rollover failed:', error?.message || error);
    }));
  }
};
