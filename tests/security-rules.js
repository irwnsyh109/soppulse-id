const fs = require('node:fs');
const assert = require('node:assert/strict');

const html = fs.readFileSync('index.html', 'utf8');
const v13Html = html;
const rolloverWorker = fs.readFileSync('workers/daily-rollover.mjs', 'utf8');
const scoreResetProjector = fs.readFileSync('workers/ledger-projector.mjs', 'utf8');
const adminMatch = v13Html.match(/const ADMIN_COND = ("(?:\\.|[^"])*");/);
assert(adminMatch, 'ADMIN_COND must exist');
const adminCondition = JSON.parse(adminMatch[1]);
const spvMatch = v13Html.match(/const SPV_COND = ("(?:\\.|[^"])*");/);
assert(spvMatch, 'SPV_COND must exist');
const spvCondition = JSON.parse(spvMatch[1]);
const operatorMatch = v13Html.match(/const OPERATOR_COND = (.*);/);
assert(operatorMatch, 'OPERATOR_COND must exist');
const operatorCondition = '(' + adminCondition + ' || ' + spvCondition + ')';

const rulesMatch = v13Html.match(/const FIREBASE_RULES = \`([\s\S]*?)\`;/);
assert(rulesMatch, 'FIREBASE_RULES template must exist');
const jsonText = rulesMatch[1].replaceAll('${ADMIN_COND}', adminCondition).replaceAll('${OPERATOR_COND}', operatorCondition);
const config = JSON.parse(jsonText);
const rules = config.rules;

assert(rules.soppulse_v11, 'soppulse_v11 rules must exist');
assert.equal(rules.soppulse_v11.ledgerProjection['.read'],operatorCondition,'ledger projection reads must be restricted to verified admins');
assert.equal(rules.soppulse_v11.ledgerProjection['.write'],false,'ledger projection must be server-owned and not client-writable');
assert.equal(
  Object.hasOwn(rules.soppulse_v11, '.read'),
  false,
  'soppulse_v11 must not grant a broad parent-level read'
);
assert.equal(
  rules.soppulse_v11.employees['.read'],
  operatorCondition,
  'employee directory reads must be restricted to verified Admin/SPV operators'
);
assert(rules.soppulse_v11.employees['$id']['.read'].includes('soppulse_members_v11'),
  'approved employees may read only their own Firebase profile');

for (const path of ['logs', 'requests', 'appeals', 'pointlog', 'audits']) {
  assert.equal(
    rules.soppulse_v11[path]['.read'],
    operatorCondition,
    path + ' reads must be restricted to verified Admin/SPV operators'
  );
}

assert.equal(rules.soppulse_spv_uids['$uid']['.write'], false, 'clients must not grant themselves SPV status');
assert.equal(rules.soppulse_spv_uids['$uid']['.read'], 'auth != null && auth.uid === $uid', 'SPV UID registry must be self-readable only');
assert.equal(rules.soppulse_admins['$uid']['.write'], false,
  'clients must not be able to grant themselves admin status');
assert.equal(Object.hasOwn(rules.soppulse_employee_qr, '.read'), false,
  'public QR access must not be granted at the entire node');
assert.equal(rules.soppulse_employee_qr.current['.read'], true,
  'only the current QR token is public for the employee QR entry flow');
assert.equal(rules.soppulse_v11.months['.read'], adminCondition,
  'monthly archives must be restricted to verified admins');
assert.equal(rules.soppulse_pending_v11['.read'], adminCondition,
  'employee signup queue must remain Admin-only');
assert.equal(rules.soppulse_disabled_employees_v1['.read'], adminCondition,
  'disabled employee recovery archive must remain Admin-only');
assert.equal(rules.soppulse_members_v11['.read'], operatorCondition,
  'verified SPV and Admin operators may read membership records for operations');
assert.equal(rules.soppulse_announcements_v1['$id']['.write'], operatorCondition,
  'verified SPV and Admin operators may publish announcements');
assert.equal(rules.soppulse_v11.employees['$id']['.write'], adminCondition,
  'employee directory mutations remain Admin-only and go through trusted server projection');
assert.equal(rules.soppulse_v11.logs['$day']['.write'], adminCondition,
  'operational log writes must remain behind the trusted server projector');
for (const path of ['requests', 'appeals', 'pointlog', 'audits']) {
  const branch = rules.soppulse_v11[path];
  const writeRule = path === 'pointlog' ? branch['$emp']['$tx']['.write'] : path === 'audits' ? branch['$aid']['.write'] : branch['$day']['.write'];
  assert.equal(writeRule, adminCondition, path + ' writes must remain behind trusted server projection');
}
assert.equal(rules.soppulse_employee_requests_v11['$uid']['$rid']['.write'].startsWith(adminCondition), true,
  'employee request decisions must be projected by the trusted server; employees may only create their own pending requests');
assert.equal(rules.soppulse_attendance_v11['$uid']['$day']['.write'].startsWith(adminCondition), true,
  'attendance corrections must remain Admin/server controlled; employees may only self-create check-in');
assert.equal(rules.soppulse_v11.employees['$id']['.write'], adminCondition,
  'employee profile writes must remain Admin/server controlled');

assert.match(v13Html,/async function checkWorkerRole\(u\)[\s\S]*?\/api\/spv\/auth-check/,
  'SPV and Admin role must be verified by the trusted Worker');
assert.match(v13Html,/async function checkSpvUidRecord\(u\)[\s\S]*?soppulse_spv_uids/,
  'SPV UID must also exist in the read-only Firebase SPV registry');

const v13AdminMatch = v13Html.match(/const ADMIN_COND = ("(?:\\.|[^"])*");/);
assert(v13AdminMatch, 'v13 ADMIN_COND must exist');
const v13AdminCondition = JSON.parse(v13AdminMatch[1]);
const v13SpvMatch = v13Html.match(/const SPV_COND = ("(?:\\.|[^"])*");/);
assert(v13SpvMatch, 'v13 SPV_COND must exist');
const v13SpvCondition = JSON.parse(v13SpvMatch[1]);
const v13OperatorCondition = '(' + v13AdminCondition + ' || ' + v13SpvCondition + ')';
const v13RulesMatch = v13Html.match(/const FIREBASE_RULES = \`([\s\S]*?)\`;/);
assert(v13RulesMatch, 'v13 FIREBASE_RULES template must exist');
const v13Config = JSON.parse(v13RulesMatch[1].replaceAll('${ADMIN_COND}', v13AdminCondition).replaceAll('${OPERATOR_COND}', v13OperatorCondition));
const v13Rules = v13Config.rules;
assert.equal(v13Rules.soppulse_v11.ledgerProjection['.read'], v13OperatorCondition,
  'v13 ledger projection reads must be restricted to verified admins');
assert.equal(v13Rules.soppulse_v11.ledgerProjection['.write'], false,
  'v13 ledger projection must be server-owned and not client-writable');
assert.equal(v13Rules.soppulse_v11.teamLedgerProjection['.read'], v13OperatorCondition,
  'v13 Brand/Team Ledger reads must be restricted to verified admins');
assert.equal(v13Rules.soppulse_v11.teamLedgerProjection['.write'], false,
  'v13 Brand/Team Ledger projection must be server-owned and not client-writable');
assert.equal(Object.hasOwn(v13Rules.soppulse_employee_qr, '.read'), false,
  'v13 public QR read must be scoped to current token only');
assert.equal(v13Rules.soppulse_employee_qr.current['.read'], true,
  'v13 employee QR entry must retain public current-token read');
assert.equal(v13Rules.soppulse_v11.months['.read'], v13AdminCondition,
  'v13 monthly archive reads must be restricted to verified admins');
assert.equal(v13Rules.soppulse_disabled_employees_v1['.write'], false,
  'v13 disabled employee recovery archive must not be client-writable');
assert(v13Rules.soppulse_attendance_v11['$uid']['$day']['.write'].includes('!data.exists()'),
  'v13 employees may create attendance once but cannot overwrite their check-in record');
assert(v13Rules.soppulse_attendance_v11['$uid']['$day']['.write'].includes("$day === newData.child('date').val()"),
  'v13 attendance path date must match the date stored in the record');
assert(v13Rules.soppulse_attendance_v11['$uid']['$day']['.write'].includes("newData.child('status').val() === 'present'"),
  'v13 employees may only self-create a present check-in, not self-assign leave or absence');
assert(v13Rules.soppulse_attendance_v11['$uid']['$day']['.validate'].includes("newData.child('checkIn').val().matches(/^([01][0-9]|2[0-3]):[0-5][0-9]$/)"),
  'v13 attendance check-in time must use a valid 24-hour HH:mm value');
assert(v13Rules.soppulse_attendance_v11['$uid']['$day']['.validate'].includes("newData.child('updatedAt').isNumber()"),
  'v13 attendance updatedAt must be numeric');
const attendanceProjectionStart = v13Html.indexOf('function isVerifiedTodayAttendance(');
const attendanceProjectionEnd = v13Html.indexOf('async function refreshTodayAttendance()', attendanceProjectionStart);
assert(attendanceProjectionStart >= 0 && attendanceProjectionEnd > attendanceProjectionStart,
  'v13 must centralize strict realtime attendance validation');
const attendanceProjectionCode = v13Html.slice(attendanceProjectionStart, attendanceProjectionEnd);
assert(attendanceProjectionCode.includes("record.date === todayKey()") &&
  attendanceProjectionCode.includes("record.status === 'present'") &&
  attendanceProjectionCode.includes("/^([01][0-9]|2[0-3]):[0-5][0-9]$/"),
  'realtime attendance must validate WIB date, present status, and HH:mm check-in');

assert(attendanceProjectionCode.includes('Number.isFinite(updatedAt) && updatedAt >= 0'),
  'attendance projection must reject missing, non-numeric, or negative update timestamps');
assert(attendanceProjectionCode.includes('/^[A-Za-z0-9_-]{8,128}$/') &&
  attendanceProjectionCode.includes('if (!employees[empId]) return;'),
  'Admin attendance projection must require a valid Firebase UID key and an existing employee profile');
assert(attendanceProjectionCode.includes('duplicateEmployeeIds') &&
  attendanceProjectionCode.includes('attendanceCandidates.delete(empId)'),
  'duplicate attendance rows claiming one Employee ID must be excluded instead of arbitrarily selecting a UID');

assert(attendanceProjectionCode.includes("emp.checkIn = '';") &&
  attendanceProjectionCode.includes("emp.attendanceStatus = 'off';"),
  'Admin attendance projection must clear stale cached attendance before applying today’s snapshot');
const employeeLoginStart = v13Html.indexOf('async function submitEmployeeId()');
const employeeLoginEnd = v13Html.indexOf('async function submitEmployeeSignup()', employeeLoginStart);
const employeeLoginCode = v13Html.slice(employeeLoginStart, employeeLoginEnd);
assert(employeeLoginCode.includes('employeeAuthUid = signedUser.uid') &&
  employeeLoginCode.includes('!employeeLoginComplete && employeeAuthUid') &&
  employeeLoginCode.includes('await withTimeout(firebaseAuth.signOut(), 10000)') &&
  employeeLoginCode.includes('selfEmpId = null;'),
  'any failure after employee Firebase Auth succeeds must close the partial session and clear self identity');
assert(employeeLoginCode.includes('isVerifiedTodayAttendance(attendanceRecord, id)'),
  'employee login must verify the full attendance record including date, status, employee ID and HH:mm');
assert(v13Html.includes('isVerifiedTodayAttendance(attendance,selfEmpId)'),
  'employee attendance projection must validate the record against the signed-in employee ID');
const directorySyncStart = v13Html.indexOf('function applyEmployeeDirectorySnapshot(');
const directorySyncEnd = v13Html.indexOf('function applyTodayAttendanceSnapshot(', directorySyncStart);
assert(directorySyncStart >= 0 && directorySyncEnd > directorySyncStart,
  'v13 must centralize authoritative employee directory synchronization');
const directorySyncCode = v13Html.slice(directorySyncStart, directorySyncEnd);
assert(directorySyncCode.includes('employees = cloudEmployees;') &&
  directorySyncCode.includes('persistEmployeeIds();'),
  'employee directory snapshots must replace local employee state and its ID index');
assert(v13Html.includes('applyEmployeeDirectorySnapshot(empSnap.exists() ? empSnap.val() : {})'),
  'manual Admin refresh must clear stale local employees when Firebase directory is empty');
assert(!v13Html.includes('syncEmp({ ...(employees[id] || {}), ...v[id], id })'),
  'manual Admin refresh must not merge stale local profile fields into Firebase records');

assert(directorySyncCode.includes('const previousIds = lsGet(LS_EMP_IDS, [])') &&
  directorySyncCode.includes('localStorage.removeItem(LS_EMP(id))') &&
  directorySyncCode.includes('!Object.prototype.hasOwnProperty.call(cloudEmployees,id)'),
  'authoritative directory snapshots must delete stale per-employee local cache entries');
const refreshStart = v13Html.indexOf('async function refreshData(');
const refreshEnd = v13Html.indexOf('/* ---------- master render ---------- */', refreshStart);
const refreshCode = v13Html.slice(refreshStart, refreshEnd);
assert(refreshCode.includes('firebaseDb.ref(P_ATTENDANCE).get()') &&
  refreshCode.includes('applyTodayAttendanceSnapshot(attendanceSnap.exists() ? attendanceSnap.val() : {})'),
  'manual Admin refresh must reload the full authoritative attendance snapshot, including an empty result');

assert(v13Html.includes("revokeEmployeeMembershipSession('Profil karyawan tidak ditemukan di database."),
  'employee sessions must fail closed when their Firebase profile disappears');
const revokeStart = v13Html.indexOf('async function revokeEmployeeMembershipSession(');
const revokeEnd = v13Html.indexOf('function attachSelfMembershipListener(', revokeStart);
const revokeCode = v13Html.slice(revokeStart, revokeEnd);
assert(revokeCode.includes('delete employees[revokedEmpId]') &&
  revokeCode.includes('delete todayAttendanceByEmp[revokedEmpId]') &&
  revokeCode.includes('localStorage.removeItem(LS_EMP(revokedEmpId))'),
  'revoked employee sessions must clear stale in-memory and local profile/attendance cache');
assert(v13Rules.soppulse_employee_requests_v11['$uid']['$rid']['.write'].includes("newData.child('status').val() === 'pending'"),
  'v13 employee-created requests must enter as pending and cannot self-approve');
assert.equal(v13Rules.soppulse_admins['$uid']['.write'], false,
  'v13 clients must not be able to grant themselves admin status');
const notificationWriteRule=v13Rules.soppulse_notifications_v1['$uid']['$nid']['.write'];
assert(notificationWriteRule.includes("newData.child('source').val() === 'announcement'") &&
  notificationWriteRule.includes("newData.child('uid').val() === auth.uid") &&
  notificationWriteRule.includes("!data.exists()"),
  'users may create only their own announcement notifications');
assert(notificationWriteRule.includes("newData.child('sourceId').val() === data.child('sourceId').val()") &&
  notificationWriteRule.includes("newData.child('read').val() === true"),
  'users may not alter notification content and may only mark their own existing notification as read');
const notificationValidateRule=v13Rules.soppulse_notifications_v1['$uid']['$nid']['.validate'];
assert(notificationValidateRule.includes("newData.child('id').val() === $nid") &&
  notificationValidateRule.includes("newData.child('uid').val() === $uid"),
  'notification IDs and owners must match their Firebase path');
assert(notificationWriteRule.includes("newData.child('id').val() === data.child('id').val()") &&
  notificationWriteRule.includes("newData.child('uid').val() === data.child('uid').val()"),
  'notification updates must preserve the original ID and owner');
assert(notificationValidateRule.includes("newData.child('ts').isNumber()") &&
  notificationValidateRule.includes("newData.child('read').isBoolean()") &&
  notificationValidateRule.includes("announcement|system|operations"),
  'notifications must use typed timestamps, read flags, and approved source values');
assert(v13Rules.soppulse_announcements_v1['$id']['.validate'].includes("newData.child('id').val() === $id") &&
  v13Rules.soppulse_announcements_v1['$id']['.validate'].includes("newData.child('ts').isNumber()") &&
  v13Rules.soppulse_announcements_v1['$id']['.validate'].includes("newData.child('by').isString()"),
  'announcements must match their path and contain typed author/timestamp fields');

for (const path of ['soppulse_members_v11', 'soppulse_attendance_v11', 'soppulse_employee_requests_v11', 'soppulse_notifications_v1']) {
  assert(rules[path], path + ' rules must exist');
}
assert(rules.soppulse_attendance_v11['$uid']['$day']['.write'].includes('auth.uid === $uid'),
  'employees may create attendance only under their own UID');
assert(rules.soppulse_attendance_v11['$uid']['$day']['.write'].includes("status').val() === 'approved'"),
  'only approved members may create QR attendance');


const scoreFnMatch = html.match(/function scoreBreakdown\(emp\) \{[\s\S]*?const base = 0;[\s\S]*?const delta=ledgerScoreDate===effectiveDate\?safeNumber\(emp\.ledgerDailyScore,0\):0;[\s\S]*?return \{base,delta,raw,score:raw,checks:c/);
assert(scoreFnMatch, 'daily score display must use only the server Ledger daily balance with a zero legacy base');
assert(scoreResetProjector.includes('function zeroScoreProjectionEmployee(raw,id)') &&
  scoreResetProjector.includes('ledgerBalance:0,ledgerDailyScore:0,ledgerScoreDate:\'\',ledgerVersion:0'),
  'trusted projector must reset every legacy score and Ledger balance to zero');
assert(scoreResetProjector.includes('individualAuditHistory:[],quizDraftPassCount:0,quizDraftFailCount:0,quizLocked:false,quizSessions:[]') &&
  scoreResetProjector.includes('areaFindings:[],areaImprovements:[],dirtyCount:0,remedialFixed:false'),
  'server migration must clear old assessment state and scoring-only Audit Area data');
assert(scoreResetProjector.includes('netScore:0') && scoreResetProjector.includes('soppulse_v11/months/') &&
  scoreResetProjector.includes('ZERO_SCORE_LOG_ACTIONS'),
  'server migration must zero historical score snapshots and remove old monthly archives and scoring logs');
assert(scoreResetProjector.includes('completeScoreResetProjection') &&
  scoreResetProjector.includes("soppulse_v11/meta/scoreReset"),
  'server projector must own the reset completion marker');
const browserResetStart=html.indexOf('async function runZeroScoreResetMigration(){');
const browserResetEnd=html.indexOf('function applyZeroScoreResetAccess(){',browserResetStart);
assert(browserResetStart>=0&&browserResetEnd>browserResetStart);
const browserResetCode=html.slice(browserResetStart,browserResetEnd);
assert(browserResetCode.includes('/api/spv/ledger/reset')&&browserResetCode.includes('/api/spv/ledger/reset/complete') &&
  !browserResetCode.includes('.set(')&&!browserResetCode.includes('.update(')&&!browserResetCode.includes('.transaction('),
  'browser must request reset and finalization from the trusted server without direct Firebase writes');
assert(!html.includes('function zeroScoreEmployeeRecord(raw,id)') &&
  !html.includes("updates[P_MONTHS+'/'+month]=null;"),
  'client must not own the destructive score migration transform or Firebase archive deletion');
assert(!html.includes('function logPoint(') && !html.includes('logPoint('),
  'legacy pointlog writer must be removed; new scoring is server Ledger-only');
assert(html.includes("/api/spv/ledger/reset/complete"),
  'migration must finalize the server reset before enabling new Ledger transactions');
assert(html.includes("window.prompt('Ketik RESET SKOR 0 untuk melanjutkan:')"),
  'destructive reset must require explicit typed confirmation');
assert(html.includes("meta.scoreReset?.status==='completed'"),
  'migration must be guarded against repeat execution');
assert(!html.includes('function saveEmp(') && !html.includes('saveEmp('),
  'generic browser employee profile writes must be retired; typed server mutations own privileged changes');
assert(html.includes('ledgerStatus:\'pending\''),
  'pending new Ledger transactions must remain retryable');
const employeePatchStart=v13Html.indexOf('function employeeOperationalPatch');
const employeePatchEnd=v13Html.indexOf('async function commitEmployeeAuditState',employeePatchStart);
const employeePatchCode=v13Html.slice(employeePatchStart,employeePatchEnd);
assert(employeePatchCode.includes("'ledgerEpochStartedAt'") && employeePatchCode.includes("'ledgerEpochStartDate'"),
  'generic employee profile writes must not overwrite server-owned Ledger epoch metadata');
assert(!html.includes('function upsertDailySnapshot'), 'browser-side daily snapshot writer must remain retired; snapshots are server-owned');
const snapshotAggregateStart = v13Html.indexOf('function monthAggregate');
const snapshotAggregateEnd = v13Html.indexOf('function renderMonthly', snapshotAggregateStart);
const snapshotAggregateCode = v13Html.slice(snapshotAggregateStart, snapshotAggregateEnd);
assert(snapshotAggregateStart >= 0 && snapshotAggregateEnd > snapshotAggregateStart, 'monthly reporting must read server-provided daily snapshots');
assert(snapshotAggregateCode.includes("s.source === 'qr_attendance_v2'") && snapshotAggregateCode.includes('emp.dailySnapshots'), 'monthly reporting must consume verified QR-attendance snapshots from employee projections');
const monthlyStart = v13Html.indexOf('function monthAggregate');
const monthlyEnd = v13Html.indexOf('function renderMonthly', monthlyStart);
const monthlyCode = v13Html.slice(monthlyStart, monthlyEnd);
assert(monthlyStart >= 0 && monthlyEnd > monthlyStart, 'monthly aggregate must exist');
assert(monthlyCode.includes('sum + Number(s.netScore)'), 'monthly total must sum daily net snapshots');
assert(monthlyCode.includes('ledgerEpochStartedAt') &&
  monthlyCode.includes('Number.isFinite(scoreEpochStartedAt)') &&
  monthlyCode.includes('Number(archivedMonth.closedAt)>scoreEpochStartedAt'),
  'monthly archive must not revive totals from before an employee Ledger reset epoch and malformed epoch markers must fail closed');
assert(monthlyCode.includes('s.schemaVersion >= 2') && monthlyCode.includes("s.source === 'qr_attendance_v2'"), 'monthly leaderboard must exclude pre-QR legacy snapshots');
assert(monthlyCode.includes("userRole === 'guest' ? lsGet(LS_MONTH(mon), {}) : {}"), 'local demo monthly data must be isolated to guest mode');
assert(!monthlyCode.includes('legacy_average'), 'legacy average archives must never enter monthly net-score rankings');
assert(!monthlyCode.includes('avg -'), 'monthly rank must not use legacy averages');
const monthlyUiEnd = v13Html.indexOf('function onLbFilter', monthlyEnd);
const monthlyUiCode = v13Html.slice(monthlyEnd, monthlyUiEnd);
assert(monthlyUiCode.includes('if (aRankable !== bRankable)'), 'employees without snapshots must not outrank employees with negative net totals');
assert(monthlyUiCode.includes('a.days > 0') && monthlyUiCode.includes('r.days > 0'), 'employees with no verified check-in days must not receive monthly ranks');
assert(monthlyUiCode.includes("r.rank || '—'"), 'only employees with a monthly snapshot may receive a rank number');
assert(rolloverWorker.includes('export function buildRolloverEmployee(') && rolloverWorker.includes('snapshots[priorDate] ='), 'server rollover must build and persist the daily snapshot read model');
assert(rolloverWorker.includes('snapshots[priorDate] ='), 'scheduled rollover worker must persist the date being closed');
assert(rolloverWorker.includes('calculateNetScore(emp,hasAttendancePrior && emp.scoreDate === priorDate,priorDate)'), 'rollover snapshot must derive from the dated server Ledger balance');
assert(html.includes("const checkedInToday = !!todayAttendanceByEmp[emp.id]"), 'daily score must require a verified QR check-in');
assert(html.includes('emp.scoreDate === effectiveDate'), 'daily points must be tied to the same WIB score date as the check-in');
assert(html.includes('if (!b.checkedInToday) return 0;'), 'closed-day score must not leak into a new unverified day');
assert(html.includes("on(P_EMP + '/' + selfEmpId"), 'employee clients must subscribe only to their own profile');
const dailyEnsureStart = html.indexOf('function ensureDailyScoreDateForCheckedIn()');
const dailyEnsureEnd = html.indexOf('\n}', dailyEnsureStart);
assert(dailyEnsureStart >= 0 && dailyEnsureEnd > dailyEnsureStart &&
  !html.slice(dailyEnsureStart, dailyEnsureEnd).includes('saveEmp(') &&
  !html.slice(dailyEnsureStart, dailyEnsureEnd).includes('defaultChecks('),
  'browser attendance refresh must not reset daily scoring state; scheduled server rollover owns initialization');
assert(html.includes("meta.date !== todayKey()"), 'writes must remain locked until server WIB rollover completes');
assert(html.includes("attendancePayload = { empId:id, date:attendanceDate, checkIn:checkInAt, status:'present'"), 'employee login must write a daily attendance record');
assert(html.includes("source:'spv_qr_login'"), 'check-in must originate from the SPV QR login flow');
assert(html.includes('async function maybeRolloverDay()') && html.includes('firebaseDb.ref(P_META).get()'), 'browser must only observe the server-owned rollover date');
assert(!html.slice(html.indexOf('async function maybeRolloverDay()'),html.indexOf('/* ---------- monthly net snapshots ---------- */')).includes('rolloverLock'), 'browser must not own the rollover lock');
assert(rolloverWorker.includes('attendanceByEmployee[id][date] = record'), 'scheduled rollover must preserve attendance dates missed while SPV devices were offline');
assert(rolloverWorker.includes('date,netScore:0,attendanceStatus:\'present\',countedDay:true'), 'missed check-in dates without assessment must be recorded with zero net points');
assert(html.includes("timeZone:WIB_TZ") && html.includes("const WIB_TZ = 'Asia/Jakarta'"), 'operational date must use WIB');
assert(!html.includes('function selfCheckIn()') && !html.includes('function selfCheckOut()'), 'manual attendance functions must be removed');
assert(!html.includes('function resetAllDayData()'), 'manual day reset must be removed');
assert(!html.includes('DEFAULT_SHIFTS') && !html.includes('shift-management-p1.js'), 'shift management must be removed from the app');
assert(html.includes("['ID','Nama','Divisi','Hari Tercatat','Total Poin Bersih','Sumber']"), 'monthly export must report net totals and provenance');

assert(!rules.soppulse_shift_schedule_v1 && !rules.soppulse_shift_management_p1, 'shift database rules must be retired');
assert(html.includes("newData.hasChildren(['id','name','division'])"), 'employee profiles must not require a shift field');

const signupQueueStart = v13Html.indexOf('function applyPending(v)');
const signupQueueEnd = v13Html.indexOf('async function approveAllSignups()', signupQueueStart);
assert(signupQueueStart >= 0 && signupQueueEnd > signupQueueStart,
  'v13 must centralize signup decision queue and confirmation handling');
const signupQueueCode = v13Html.slice(signupQueueStart, signupQueueEnd);
assert(signupQueueCode.includes('signupDecisionQueued = new Set()') ||
  v13Html.includes('let signupDecisionQueued = new Set();'),
  'signup decisions must have an in-flight/awaiting-projection guard');
assert(signupQueueCode.includes('signupDecisionQueued.forEach') &&
  signupQueueCode.includes('if (!Object.prototype.hasOwnProperty.call(out,id)) signupDecisionQueued.delete(id)'),
  'queued signup decisions must unlock only after Firebase removes the pending record');
assert(signupQueueCode.includes('signupDecisionQueued.has(String(p.empId))') &&
  signupQueueCode.includes('disabled'),
  'Admin signup decision buttons must be disabled while the server projection is pending');
const approveSignupStart = signupQueueCode.indexOf('async function approveSignup(empId, ok)');
const approveSignupCode = signupQueueCode.slice(approveSignupStart);
assert(approveSignupStart >= 0 &&
  approveSignupCode.includes('await commitSpvOperationalMutation(event)') &&
  approveSignupCode.includes('authority and will update the directory/queue only after the trusted projector commits.'),
  'signup decisions must be committed through the trusted server mutation queue');
assert(!approveSignupCode.includes('employees[id]=') &&
  !approveSignupCode.includes('delete pendingSignups[id]') &&
  !approveSignupCode.includes('lsSet(LS_EMP(id)'),
  'client must not optimistically publish an approved employee or hide a pending signup before Firebase projection');
assert(approveSignupCode.includes('signupDecisionQueued.delete(id)') &&
  approveSignupCode.includes('renderSignupQueue()'),
  'failed signup decision enqueue must release its UI guard and restore retry controls');

const reopenProjectionStart = scoreResetProjector.indexOf("event.command==='reopen_rejected_signup'");
const restoreProjectionStart = scoreResetProjector.indexOf("event.command==='restore_employee'");
assert(reopenProjectionStart >= 0 && restoreProjectionStart > reopenProjectionStart,
  'rejected signup reopening and employee restoration projectors must exist');
const reopenProjection = scoreResetProjector.slice(reopenProjectionStart, restoreProjectionStart);
assert(reopenProjection.includes("String(row.empId||'').toUpperCase()===employeeId.toUpperCase()") &&
  reopenProjection.includes("if(duplicates.length)throw new Error") &&
  reopenProjection.includes("if(existingEmployee!==null&&existingEmployee!==undefined)throw new Error"),
  'reopening a rejected signup must reject duplicate UID ownership and any existing employee profile, including replay');
assert(reopenProjection.includes("claim.status==='pending'") &&
  reopenProjection.includes("claim.status!=='rejected'"),
  'rejected signup reopening must preserve the exact UID claim lifecycle');
const restoreProjection = scoreResetProjector.slice(restoreProjectionStart);
assert(restoreProjection.includes("String(archive.uid||'')!==uid") &&
  restoreProjection.includes("String(claim.uid||'')!==uid") &&
  restoreProjection.includes("duplicateMemberships.length"),
  'employee restoration must remain bound to its original UID and reject duplicate Employee ID memberships');
assert(restoreProjection.includes("zeroScoreProjectionEmployee(archive.employee,employeeId)"),
  'employee restoration must sanitize the recovery archive again so stale or legacy score/history fields cannot be revived');
assert(restoreProjection.includes("event.payload?.ledgerReset") &&
  restoreProjection.includes("String(ledgerReset.employeeId||'')!==employeeId") &&
  restoreProjection.includes("ledgerBalance:0,ledgerVersion:Number(ledgerReset.ledgerVersion)") &&
  restoreProjection.includes("ledgerScoreDate:String(ledgerReset.scoreDate),ledgerDailyScore:0,ledgerEpochStartedAt:Number(event.createdAt)||Date.now(),ledgerEpochStartDate:String(ledgerReset.scoreDate)"),
  'employee restoration must bind the zeroed Firebase projection to the Durable Object Ledger reset version');
assert(scoreResetProjector.includes("'employee_ledger_reset'"),
  'Ledger projector must accept the explicit employee reset boundary event');

console.log('Firebase Rules, QR attendance, net-score, point-ledger and daily rollover checks passed.');
