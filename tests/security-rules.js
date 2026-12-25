const fs = require('node:fs');
const assert = require('node:assert/strict');

const html = fs.readFileSync('index.html', 'utf8');
const workerAuth = fs.readFileSync('workers/spv-auth.mjs', 'utf8');
const rolloverWorker = fs.readFileSync('workers/daily-rollover.mjs', 'utf8');
const scoreResetProjector = fs.readFileSync('workers/ledger-projector.mjs', 'utf8');

const adminMatch = html.match(/const ADMIN_COND = ("(?:\\.|[^"])*");/);
const spvMatch = html.match(/const SPV_COND = ("(?:\\.|[^"])*");/);
assert(adminMatch && spvMatch, 'Firebase privileged role conditions must exist');
const adminCondition = JSON.parse(adminMatch[1]);
const spvCondition = JSON.parse(spvMatch[1]);
const operatorCondition = '(' + adminCondition + ' || ' + spvCondition + ')';
const rulesMatch = html.match(/const FIREBASE_RULES = \`([\s\S]*?)\`;/);
assert(rulesMatch, 'Firebase Rules template must exist');
const rules = JSON.parse(rulesMatch[1].replaceAll('${ADMIN_COND}', adminCondition).replaceAll('${SPV_COND}', spvCondition).replaceAll('${OPERATOR_COND}', operatorCondition)).rules;

assert(rules.soppulse_v11, 'operational Firebase rules must exist');
assert.equal(Object.hasOwn(rules.soppulse_v11, '.read'), false, 'operational root must not grant broad reads');
assert.equal(rules.soppulse_v11.employees['.read'], operatorCondition, 'employee directory reads must be restricted to verified operators');
assert.equal(rules.soppulse_v11.employees['$id']['.write'], adminCondition, 'employee profile writes must remain Admin/server controlled');
assert.equal(rules.soppulse_v11.ledgerProjection['.read'], operatorCondition, 'Ledger projection reads must be restricted to verified operators');
assert.equal(rules.soppulse_v11.ledgerProjection['.write'], false, 'Ledger projection must be server-owned');
assert.equal(rules.soppulse_v11.teamLedgerProjection['.read'], operatorCondition, 'Brand/Team Ledger reads must be restricted to verified operators');
assert.equal(rules.soppulse_v11.teamLedgerProjection['.write'], false, 'Brand/Team Ledger projection must be server-owned');

for (const path of ['logs','requests','appeals','pointlog','audits']) {
  assert.equal(rules.soppulse_v11[path]['.read'], operatorCondition, path + ' reads must be restricted to verified operators');
}
assert.equal(rules.soppulse_spv_uids['$uid']['.write'], false, 'clients cannot grant themselves SPV status');
assert.equal(rules.soppulse_admins['$uid']['.write'], false, 'clients cannot grant themselves Admin status');
assert.equal(rules.soppulse_members_v11['.read'], operatorCondition, 'membership reads must be restricted to verified operators');
assert.equal(rules.soppulse_pending_v11['.read'], adminCondition, 'employee signup queue must remain Admin-only');
const pendingSignupRules=rules.soppulse_pending_v11['$emp'];
assert(pendingSignupRules['.write'].includes("!data.exists()") && pendingSignupRules['.write'].includes("newData.child('uid').val() === auth.uid"),'employee signup must be create-only and bound to the authenticated UID');
assert(pendingSignupRules['.validate'].includes('newData.numChildren() === 5') && pendingSignupRules['.validate'].includes("newData.child('division').isString()") && pendingSignupRules['.validate'].includes("newData.child('ts').isNumber()"),'pending signup must reject extra fields and validate all required field types');
const memberRules=rules.soppulse_members_v11['$uid'];
assert(memberRules['.write'].includes("newData.child('status').val() === 'pending'") && memberRules['.write'].includes('!data.exists()'),'employees may only create their own initial pending membership');
assert(memberRules['.validate'].includes('newData.numChildren() === 3') && memberRules['.validate'].includes("newData.child('status').val() === 'pending'") && memberRules['.validate'].includes("newData.child('empId').isString()"),'self-created membership must contain only the pending status, employee ID, and timestamp');

assert.equal(rules.soppulse_disabled_employees_v1['.read'], adminCondition, 'disabled employee archive must remain Admin-only');
assert.equal(rules.soppulse_announcements_v1['.read'], 'auth != null && ' + operatorCondition, 'the full announcement feed must be restricted to authenticated verified operators');
assert.equal(rules.soppulse_announcements_v1['$id']['.write'], operatorCondition, 'verified operators may publish announcements');
assert.equal(rules.soppulse_employee_announcements_v1['.read'], "auth != null && (" + operatorCondition + " || root.child('soppulse_members_v11').child(auth.uid).child('status').val() === 'approved')", 'approved employees may read only the employee-safe announcement mirror');
assert.equal(rules.soppulse_employee_announcements_v1['$id']['.write'], operatorCondition, 'only verified operators may publish employee-safe announcements');
assert(rules.soppulse_employee_announcements_v1['$id']['.validate'].includes("matches(/^(all|employee)$/)"), 'employee-safe mirror must reject SPV/Admin-only audience values');
assert(html.includes("const P_EMP_ANNOUNCEMENTS = 'soppulse_employee_announcements_v1'"), 'employee announcement mirror path must be defined');
assert(html.includes("updates[P_EMP_ANNOUNCEMENTS+'/'+id] = audience === 'spv_admin' ? null : record"), 'SPV/Admin-only announcements must never be written to the employee mirror');
assert(html.includes('on(P_EMP_ANNOUNCEMENTS, v =>'), 'employees must subscribe only to the employee-safe announcement mirror');
assert(html.includes('on(P_ANNOUNCEMENTS, v =>') && html.includes('isAdminSession'), 'verified operators must retain access to the full announcement feed');
const employeeRequestRules=rules.soppulse_employee_requests_v11['$uid']['$rid'];
assert(employeeRequestRules['.write'].includes("newData.child('status').val() === 'pending'") && employeeRequestRules['.write'].includes('!data.exists()'), 'employees may only create their own pending requests');
assert(employeeRequestRules['.validate'].includes('newData.numChildren() === 7') && employeeRequestRules['.validate'].includes("newData.child('id').val() === $rid") && employeeRequestRules['.validate'].includes("newData.child('uid').val() === $uid") && employeeRequestRules['.validate'].includes("newData.child('note').val().length <= 500") && employeeRequestRules['.validate'].includes("newData.child('ts').isNumber()"), 'employee requests must use the exact seven-field schema with bounded note and validated identity/timestamp');
assert(html.includes("const verifiedOperator = userRole === 'spv' && isSpvUnlocked && isAdminSession") && html.includes("!!spvLease") && html.includes("authUser.uid === currentUser.uid"), 'operational exports must require a verified Firebase operator and active session lease');
assert.equal(Object.hasOwn(rules, 'soppulse_attendance_v11'), false, 'attendance Firebase rules must be removed');
assert.equal(Object.hasOwn(rules, 'soppulse_employee_qr'), false, 'employee QR token database rules must be removed');

assert.equal(rules.soppulse_notifications_v1['$uid']['.read'], 'auth != null && auth.uid === $uid', 'private notifications must be readable only by their owner');
const notificationWrite = rules.soppulse_notifications_v1['$uid']['$nid']['.write'];
assert(notificationWrite.includes(adminCondition), 'Admin must retain notification management access');
assert(notificationWrite.includes(spvCondition) && notificationWrite.includes('!data.exists()'), 'SPV notification access must be create-only, never update or delete existing notifications');
assert(notificationWrite.includes("root.child('soppulse_members_v11').child($uid).child('status').val() === 'approved'") && notificationWrite.includes("auth.uid === $uid"), 'SPV may create notifications only for approved employees or its own inbox');
assert(notificationWrite.includes("matches(/^(announcement|system|operations)$/)") && notificationWrite.includes("matches(/^(announcement|system)$/)"), 'SPV may send announcement/system notices to approved employees but operations notices only to its own inbox');
assert(notificationWrite.includes("newData.child('source').val() === 'announcement'") && notificationWrite.includes("newData.child('uid').val() === auth.uid"), 'employees may create only their own announcement notifications');
assert(notificationWrite.includes("newData.child('read').val() === true"), 'employees may only mark their own existing notifications as read');
const requestNotifyStart=html.indexOf('async function notifyCurrentAdminOnce(');
const requestNotifyEnd=html.indexOf('async function notifyOwnAnnouncementOnce(',requestNotifyStart);
const requestNotify=html.slice(requestNotifyStart,requestNotifyEnd);
assert(requestNotifyStart>=0&&requestNotifyEnd>requestNotifyStart&&requestNotify.includes('writeNotificationOnce(user.uid,eventKey,title,body,\'operations\',target)'), 'SPV request notifications must be self-scoped rather than cross-writing another operator inbox');
assert(requestNotify.includes('!spvLease')&&requestNotify.includes('!isAdminSession'), 'SPV request notifications must require a verified active operator session');
assert(html.includes("rows.filter(row=>row.status==='pending').forEach(row=>notifyCurrentAdminOnce('REQUEST_'+row.id"), 'each SPV request snapshot must create a deterministic notification for pending requests');
const notificationWriterStart=html.indexOf('async function writeNotificationOnce(');
const notificationWriterEnd=html.indexOf('async function notifyCurrentAdminOnce(',notificationWriterStart);
const notificationWriter=html.slice(notificationWriterStart,notificationWriterEnd);
assert(notificationWriterStart>=0&&notificationWriterEnd>notificationWriterStart&&notificationWriter.includes('.set(row)')&&!notificationWriter.includes('.transaction('), 'SPV notification dispatch must not require reading or mutating another user notification');

assert(html.includes('async function checkWorkerRole(u)') && html.includes('/api/spv/auth-check'), 'SPV and Admin roles must be verified by the trusted Worker');
assert(html.includes('async function checkSpvUidRecord(u)') && html.includes('soppulse_spv_uids'), 'SPV UID must exist in the read-only Firebase registry');

const loginStart = html.indexOf('async function submitEmployeeId()');
const loginEnd = html.indexOf('async function submitEmployeeSignup()', loginStart);
assert(loginStart >= 0 && loginEnd > loginStart, 'employee login flow must exist');
const loginCode = html.slice(loginStart, loginEnd);
assert(loginCode.includes('signInWithEmailAndPassword(emailFor(id), pw)'), 'employee login must use Firebase email/password');
assert(loginCode.includes('P_MEMBERS') && loginCode.includes("member.status !== 'approved'"), 'employee login must verify approved membership');
assert(!/qrToken|qrCheck|attendance|check-in|checkIn/i.test(loginCode), 'employee login must not scan or validate a QR attendance token');
assert(!/qrToken|qrCheck|attendance|check-in|checkIn/i.test(workerAuth), 'SPV Worker must not expose QR validation or attendance endpoints');

const signupStart = html.indexOf('async function submitEmployeeSignup()');
const signupEnd = html.indexOf('async function submitSelfRequest', signupStart);
const signupCode = html.slice(signupStart, signupEnd);
assert(signupCode.includes('createUserWithEmailAndPassword(emailFor(id), pw)'), 'employee signup must use Firebase Auth');
assert(signupCode.includes('firebaseDb.ref().update(signupUpdates)'), 'employee signup must atomically create pending membership');
assert(!/qrToken|qrCheck|attendance|check-in|checkIn/i.test(signupCode), 'employee signup must not require a QR scan');

assert(!/soppulse_attendance_v11|todayAttendanceByEmp|refreshTodayAttendance|applyTodayAttendanceSnapshot|isVerifiedTodayAttendance|P_ATTENDANCE/.test(html), 'employee application must not read or depend on attendance state');
assert(!html.includes('soppulse_employee_qr') && !html.includes('employeeQrToken') && !html.includes('ensureEmployeeQrToken') && !html.includes('validateEmployeeQr') && !html.includes('/api/employee/qr/validate'), 'employee link QR must not use token validation');
assert(!workerAuth.includes('/api/employee/attendance/check-in') && !workerAuth.includes('FIREBASE_ATTENDANCE_SERVICE_ACCOUNT_JSON') && !workerAuth.includes('attendanceServiceToken'), 'Worker must not contain attendance endpoints or service-account secrets');

const scoreStart = html.indexOf('function scoreBreakdown(emp) {');
const scoreEnd = html.indexOf('function syncEmp(emp)', scoreStart);
const scoreCode = html.slice(scoreStart, scoreEnd);
assert(scoreStart >= 0 && scoreEnd > scoreStart, 'daily score projection must exist');
assert(scoreCode.includes('ledgerScoreDate===effectiveDate') && scoreCode.includes('safeNumber(emp.ledgerDailyScore,0)'), 'daily score must come only from the dated server Ledger value');
assert(!/checkedInToday|attendance|check-in/i.test(scoreCode), 'daily score must not be gated by attendance');

const monthlyStart = html.indexOf('function monthAggregate(');
const monthlyEnd = html.indexOf('function renderMonthly', monthlyStart);
const monthlyCode = html.slice(monthlyStart, monthlyEnd);
assert(monthlyStart >= 0 && monthlyEnd > monthlyStart, 'monthly aggregate must exist');
assert(monthlyCode.includes('emp.dailySnapshots') && monthlyCode.includes('sum + Number(s.netScore)'), 'monthly reporting must sum server Ledger snapshots');
assert(!monthlyCode.includes('qr_attendance_v2') && !monthlyCode.includes('todayAttendanceByEmp'), 'monthly reporting must not depend on QR attendance');

assert(rolloverWorker.includes('export function buildRolloverEmployee('), 'server rollover must build daily snapshots');
assert(rolloverWorker.includes("source:'daily_ledger_v3'"), 'server rollover must use the daily Ledger snapshot source');
assert(rolloverWorker.includes('calculateNetScore(emp,priorDate)'), 'rollover must snapshot the Ledger balance for the exact WIB date');
assert(!/soppulse_attendance_v11|attendanceRead|validAttendance|attendanceDays|checkIn|attendanceStatus/.test(rolloverWorker), 'daily rollover must not read or store attendance data');
assert(rolloverWorker.includes("const WIB_TZ = 'Asia/Jakarta'"), 'operational date must use WIB');
assert(rolloverWorker.includes("getJson(base,EMP_PATH,token,true)"), 'employee collection rollover must read with an ETag');
assert(rolloverWorker.includes("putJson(base,EMP_PATH,token,batch.employees,employeesRead.etag"), 'employee collection rollover must use conditional ETag compare-and-set');
assert(/for\s*\(let attempt=0;attempt<5;attempt\+\+\)/.test(rolloverWorker), 'collection ETag conflicts must trigger bounded rebuild retries');
assert(rolloverWorker.includes('buildRolloverEmployees(employeesRead.value || {},priorDate,today,now)'), 'roster must be rebuilt from the latest collection snapshot');
assert(!rolloverWorker.includes("getJson(base,EMP_PATH+'/'+id,token,true)"), 'rollover must avoid one external read per employee');
assert(!html.includes('function selfCheckIn()') && !html.includes('function selfCheckOut()'), 'manual attendance functions must be absent');
assert(!html.includes('DEFAULT_SHIFTS') && !html.includes('shift-management-p1.js'), 'shift management must remain retired');

assert(!scoreResetProjector.includes('qr_attendance_v2'), 'Ledger projector must not read the retired QR attendance snapshot');
assert(scoreResetProjector.includes("'attendancePoints','latePoints','attendanceHistory','checkOut','shift','lateWaivedOn'"), 'recovery archive must strip retired attendance and shift artifacts from legacy profiles');
assert(scoreResetProjector.includes('function zeroScoreProjectionEmployee(raw,id)'), 'trusted score reset projection must exist');
assert(scoreResetProjector.includes('completeScoreResetProjection'), 'server projector must own the reset completion marker');
assert(html.includes('function runZeroScoreResetMigration()'), 'Admin score reset workflow must remain present');
assert(!html.includes('function saveEmp('), 'generic browser employee profile writer must remain retired');

console.log('Firebase Rules, QR-free employee access, Ledger scoring, and attendance-free daily rollover checks passed.');
