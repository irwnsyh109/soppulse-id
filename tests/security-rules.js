const fs = require('node:fs');
const assert = require('node:assert/strict');

const html = fs.readFileSync('index.html', 'utf8');
const worker = fs.readFileSync('workers/spv-auth.mjs', 'utf8');
const rollover = fs.readFileSync('workers/daily-rollover.mjs', 'utf8');
const projector = fs.readFileSync('workers/ledger-projector.mjs', 'utf8');

const adminMatch = html.match(/const ADMIN_COND = ("(?:\\\\.|[^"])*");/);
assert(adminMatch, 'ADMIN_COND must exist');
const adminCondition = JSON.parse(adminMatch[1]);
const spvMatch = html.match(/const SPV_COND = ("(?:\\\\.|[^"])*");/);
assert(spvMatch, 'SPV_COND must exist');
const spvCondition = JSON.parse(spvMatch[1]);
const operatorCondition = '(' + adminCondition + ' || ' + spvCondition + ')';
const rulesMatch = html.match(/const FIREBASE_RULES = `([\\s\\S]*?)`;/);
assert(rulesMatch, 'FIREBASE_RULES template must exist');
const config = JSON.parse(rulesMatch[1].replaceAll('${ADMIN_COND}', adminCondition).replaceAll('${OPERATOR_COND}', operatorCondition));
const rules = config.rules;

assert(rules.soppulse_v11, 'soppulse_v11 rules must exist');
assert.equal(Object.hasOwn(rules.soppulse_v11,'.read'),false,'soppulse_v11 must not grant a broad parent-level read');
assert.equal(rules.soppulse_v11.ledgerProjection['.read'],operatorCondition,'Ledger reads must be restricted to verified operators');
assert.equal(rules.soppulse_v11.ledgerProjection['.write'],false,'Ledger projection must be server-owned');
assert.equal(rules.soppulse_v11.employees['.read'],operatorCondition,'employee directory reads must be restricted to verified operators');
assert(rules.soppulse_v11.employees['$id']['.read'].includes('soppulse_members_v11'),'approved employees may read only their own profile');
assert.equal(rules.soppulse_v11.employees['$id']['.write'],adminCondition,'employee profile mutations remain Admin-only');
for (const path of ['logs','requests','appeals','pointlog','audits']) {
  assert.equal(rules.soppulse_v11[path]['.read'],operatorCondition,path+' reads must be restricted to verified operators');
}
assert.equal(rules.soppulse_spv_uids['$uid']['.write'],false,'clients cannot grant themselves SPV status');
assert.equal(rules.soppulse_admins['$uid']['.write'],false,'clients cannot grant themselves Admin status');
assert.equal(rules.soppulse_v11.months['.read'],adminCondition,'monthly archives must be Admin-only');
assert.equal(rules.soppulse_pending_v11['.read'],adminCondition,'signup queue must be Admin-only');
assert.equal(rules.soppulse_members_v11['.read'],operatorCondition,'membership records must be operator-readable');
assert.equal(rules.soppulse_employee_requests_v11['$uid']['$rid']['.write'].startsWith(adminCondition),true,'employee request decisions must be server-projected');
assert.equal(rules.soppulse_notifications_v1['$uid']['$nid']['.write'].includes("newData.child('uid').val() === auth.uid"),true,'notifications must be bound to their owner');
assert.equal(rules.soppulse_announcements_v1['$id']['.write'],operatorCondition,'only verified operators may publish announcements');
assert.equal(Object.hasOwn(rules,'soppulse_attendance_v11'),false,'attendance database rules must be retired');
assert.equal(Object.hasOwn(rules,'soppulse_employee_qr'),false,'employee QR tokens must not exist; QR only shares the app link');
assert.equal(Object.hasOwn(rules,'soppulse_shift_schedule_v1'),false,'shift scheduling rules must remain retired');

const scoreStart=html.indexOf('function scoreBreakdown(emp) {');
const scoreEnd=html.indexOf('function syncEmp(emp)',scoreStart);
assert(scoreStart>=0&&scoreEnd>scoreStart,'score projection helper must exist');
const scoreCode=html.slice(scoreStart,scoreEnd);
assert(scoreCode.includes("ledgerScoreDate===effectiveDate?safeNumber(emp.ledgerDailyScore,0):0"),'daily score must use the server Ledger balance for the current WIB date');
assert(!/attendance|absen|check.?in|checkedInToday/i.test(scoreCode),'score calculation must not depend on attendance');

const activeStart=html.indexOf('function activeScore(emp) {');
const activeEnd=html.indexOf('function employeeOperationalPatch',activeStart);
const activeCode=html.slice(activeStart,activeEnd);
assert(activeStart>=0&&activeEnd>activeStart&&!/attendance|check.?in|checkedInToday/i.test(activeCode),'active scores must not be attendance-gated');

const employeeLoginStart=html.indexOf('async function submitEmployeeId()');
const employeeLoginEnd=html.indexOf('async function submitEmployeeSignup()',employeeLoginStart);
const employeeLogin=html.slice(employeeLoginStart,employeeLoginEnd);
assert(employeeLogin.includes('employeeAuthUid = signedUser.uid'),'employee sign-in must bind to the authenticated Firebase UID');
assert(employeeLogin.includes('employeeLoginComplete = true'),'employee sign-in must complete after membership/profile validation');
assert(!/qrToken|validateEmployeeQr|attendance|check.?in/i.test(employeeLogin),'employee sign-in must not call QR or attendance services');

const signupStart=employeeLoginEnd;
const signupEnd=html.indexOf('function ',signupStart+30);
const signupCode=html.slice(signupStart,signupEnd);
assert(!/qrToken|validateEmployeeQr|attendance|check.?in/i.test(signupCode),'employee signup must not require QR or attendance');

const shareStart=html.indexOf('function buildEmployeeShareUrl()');
const shareEnd=html.indexOf('/* QR cadangan (offline):',shareStart);
const shareCode=html.slice(shareStart,shareEnd);
assert(shareCode.includes("searchParams.set('role', 'employee')"),'employee QR must encode the employee app link');
assert(!/qrToken|employeeQrToken|soppulse_employee_qr|attendance/i.test(shareCode),'employee QR must contain no one-time token or attendance action');
assert(html.includes("drawQr('employee-qr-img'"),'SPV must be able to display the employee link as a QR');

assert(!/soppulse_attendance_v11|soppulse_employee_qr|qr_attendance_v2|todayAttendanceByEmp|P_ATTENDANCE|validateEmployeeQr|FIREBASE_ATTENDANCE_SERVICE_ACCOUNT_JSON|api\/employee\/attendance|api\/employee\/qr\/validate/i.test(html+worker+rollover+projector),
  'attendance and tokenized QR code paths must be absent from the app and Workers');
assert(rollover.includes("source:'ledger_daily_v3'") && rollover.includes('calculateNetScore(emp,priorDate)'),'daily rollover must snapshot only the committed Ledger balance');
assert(!/attendance|absen|check.?in|qr_attendance/i.test(rollover),'daily rollover must not read or write attendance');
assert(!/attendance|absen|check.?in|qr_attendance/i.test(projector),'Ledger projector must not maintain attendance state');

assert(projector.includes('function zeroScoreProjectionEmployee(raw,id)'),'trusted score reset projection must exist');
assert(projector.includes('ledgerBalance:0,ledgerDailyScore:0,ledgerScoreDate:\'\',ledgerVersion:0'),'trusted projector must reset Ledger balances');
assert(html.includes('/api/spv/ledger/reset/complete'),'browser must finalize score reset through the trusted server');
assert(!html.includes('function saveEmp(') && !html.includes('saveEmp('),'generic browser employee profile writes must remain retired');
assert(!html.includes('function logPoint(') && !html.includes('logPoint('),'legacy browser point writer must remain retired');
assert(html.includes("timeZone:WIB_TZ") && html.includes("const WIB_TZ = 'Asia/Jakarta'"),'operational date must use WIB');
assert(html.includes('async function maybeRolloverDay()'),'browser must observe the server-owned rollover date');
assert(!html.includes('function selfCheckIn()') && !html.includes('function selfCheckOut()'),'manual check-in/out functions must not exist');

console.log('Firebase security, employee link-only QR, no-attendance scoring, and Ledger rollover checks passed.');
