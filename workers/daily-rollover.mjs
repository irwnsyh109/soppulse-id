const META_PATH = 'soppulse_v11/meta';
const EMP_PATH = 'soppulse_v11/employees';
const ATT_PATH = 'soppulse_attendance_v11';
const LOCK_PATH = META_PATH + '/rolloverLock';
const WIB_TZ = 'Asia/Jakarta';
const DEFAULT_POINTS = { dirtyLight:-5, dirtyMedium:-10, dirtyHeavy:-15, remedial:5, quizPass:5, quizFail:-5 };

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

export function normalizeChecks(raw={}) {
  const individualAudit = Object.fromEntries(
    ['grooming','uniform','hygiene','posture'].map(key => [
      key, clamp(Math.round(num(raw.individualAudit?.[key])/5)*5, -15, 0)
    ])
  );
  const areaFindings = Array.isArray(raw.areaFindings)
    ? raw.areaFindings.filter(x => x && typeof x === 'object').slice(0,100).map(x => ({
        severity:['ringan','sedang','berat'].includes(x.severity) ? x.severity : 'ringan'
      }))
    : [];
  const areaImprovements = Array.isArray(raw.areaImprovements)
    ? raw.areaImprovements.filter(x => x && typeof x === 'object').slice(0,100)
    : [];
  return {
    individualAudit,
    areaFindings,
    areaImprovements,
    quizPassCount:clamp(Math.floor(num(raw.quizPassCount ?? raw.quizPass)),0,50),
    quizFailCount:clamp(Math.floor(num(raw.quizFailCount ?? raw.quizFail)),0,50),
    individualAuditHistory:Array.isArray(raw.individualAuditHistory) ? raw.individualAuditHistory.filter(x => x && typeof x === 'object').slice(-100) : [],
    quizSessions:Array.isArray(raw.quizSessions) ? raw.quizSessions.filter(x => x && typeof x === 'object').slice(-100) : []
  };
}

function pointRules(meta={}) {
  const p = meta.rules?.pts || {};
  return {
    dirtyLight:clamp(Math.round(num(p.dirtyLight,DEFAULT_POINTS.dirtyLight)),-100,0),
    dirtyMedium:clamp(Math.round(num(p.dirtyMedium,DEFAULT_POINTS.dirtyMedium)),-100,0),
    dirtyHeavy:clamp(Math.round(num(p.dirtyHeavy,DEFAULT_POINTS.dirtyHeavy)),-100,0),
    remedial:clamp(Math.round(num(p.remedial,DEFAULT_POINTS.remedial)),0,100),
    quizPass:clamp(Math.round(num(p.quizPass,DEFAULT_POINTS.quizPass)),0,100),
    quizFail:clamp(Math.round(num(p.quizFail,DEFAULT_POINTS.quizFail)),-100,0)
  };
}

export function calculateNetScore(emp={}, checkedIn=false, rules=DEFAULT_POINTS) {
  if (!checkedIn) return 0;
  const c = normalizeChecks(emp.checks || {});
  const p = { ...DEFAULT_POINTS, ...(rules || {}) };
  const areaDelta = c.areaFindings.reduce((sum, item) =>
    sum + (item.severity === 'berat' ? p.dirtyHeavy : item.severity === 'sedang' ? p.dirtyMedium : p.dirtyLight), 0);
  const improvementDelta = c.areaImprovements.length * p.remedial;
  const individualDelta = Object.values(c.individualAudit).reduce((sum, value) => sum + value, 0);
  return areaDelta + improvementDelta + individualDelta +
    c.quizPassCount * p.quizPass + c.quizFailCount * p.quizFail +
    Math.round(num(emp.manualAdj));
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

    const rules = pointRules(freshMeta);
    const updates = {};
    Object.entries(employees).forEach(([id,source]) => {
      if (!source || typeof source !== 'object' || !/^[A-Za-z0-9_-]{2,40}$/.test(id)) return;
      const emp = {...source,id};
      const snapshots = emp.dailySnapshots && typeof emp.dailySnapshots === 'object' && !Array.isArray(emp.dailySnapshots)
        ? {...emp.dailySnapshots} : {};
      const attendanceDays = attendanceByEmployee[id] || {};
      const priorAttendance = attendanceDays[priorDate];
      const hasAttendancePrior = !!priorAttendance;
      const checkedInPrior = hasAttendancePrior && emp.scoreDate === priorDate;
      snapshots[priorDate] = {
        date:priorDate,
        netScore:checkedInPrior ? calculateNetScore(emp,true,rules) : 0,
        attendanceStatus:hasAttendancePrior ? 'present' : 'off',
        countedDay:hasAttendancePrior,
        snapshotAt:now,
        schemaVersion:2, source:'qr_attendance_v2'
      };
      Object.entries(attendanceDays).forEach(([date]) => {
        if (date !== priorDate && !snapshots[date]) {
          snapshots[date] = {
            date, netScore:0, attendanceStatus:'present',
            countedDay:true, snapshotAt:now, schemaVersion:2, source:'qr_attendance_v2'
          };
        }
      });

      const oldChecks = emp.checks || {};
      emp.dailySnapshots = snapshots;
      emp.checks = {
        individualAudit:{grooming:0,uniform:0,hygiene:0,posture:0},
        individualAuditHistory:Array.isArray(oldChecks.individualAuditHistory) ? oldChecks.individualAuditHistory.filter(x=>x&&typeof x==='object').slice(-100) : [],
        quizDraftPassCount:0, quizDraftFailCount:0, quizLocked:false,
        quizSessions:Array.isArray(oldChecks.quizSessions) ? oldChecks.quizSessions.filter(x=>x&&typeof x==='object').slice(-100) : [],
        areaFindings:[], areaImprovements:[], dirtyCount:0, remedialFixed:false,
        quizPassCount:0, quizFailCount:0, quizQuestion:''
      };
      emp.checkIn = '';
      emp.attendanceStatus = 'off';
      emp.scoreDate = today;
      emp.manualAdj = 0;
      emp.isClosed = false;
      emp.baseScore = 0; emp.finalScore = 0; emp.liveScore = 0; emp.closingScore = 0;
      emp.updatedAt = now;
      delete emp.checkOut; delete emp.shift; delete emp.lateWaivedOn;
      delete emp.pwHash; delete emp.firebaseEmail;
      updates[EMP_PATH + '/' + id] = emp;
    });

    const nextMeta = {...freshMeta,isClosed:false,date:today,lastUpdated:now,rolloverLock:null};
    updates[META_PATH] = nextMeta;
    const response = await fetch(firebaseUrl(base,'',token), {
      method:'PATCH',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify(updates)
    });
    if (!response.ok) throw new Error('Firebase rollover update failed: HTTP ' + response.status);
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
