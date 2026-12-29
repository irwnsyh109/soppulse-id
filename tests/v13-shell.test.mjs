import assert from 'node:assert/strict';
import fs from 'node:fs';

const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const projector=fs.readFileSync(new URL('../workers/ledger-projector.mjs',import.meta.url),'utf8');
assert.match(html,/<title>SOPPulse v0\.9 — Retail Performance<\/title>/,'v0.9 entrypoint title must identify the beta build');
assert.match(html,/2026-12-24-v0\.9\.1-legacy-cleanup/,'v0.9.1 cleanup build marker must be explicit');
assert.doesNotMatch(html,/v14\.1/,'v13 prototype must not retain v14.1 branding');
assert.match(html,/live-indicator"><\/span> LIVE/,'header live indicator label must remain LIVE');
assert.match(html,/Masuk ke SOPPulse untuk melihat skor, riwayat penilaian, dan pengajuan/,'employee banner must describe the employee workspace without attendance');
assert.doesNotMatch(html,/function validateEmployeeQr\s*\(/,'employee login must not contain a QR attendance validation gate');
assert.doesNotMatch(html,/Absensi otomatis diproses setelah karyawan masuk melalui QR SPV/,'employee workspace must not promise QR attendance');
assert.doesNotMatch(html,/soppulse_attendance_v11|todayAttendanceByEmp|refreshTodayAttendance|applyTodayAttendanceSnapshot|validateEmployeeQr|ensureEmployeeQrToken/,'employee access and scoring must not depend on QR attendance');
assert.doesNotMatch(html,/\babsensi\b|\battendance\b|checkOut|lateWaivedOn|todayAttendanceByEmp|soppulse_attendance_v11/i,'active application shell must not contain attendance features or legacy attendance field mutations');
assert.doesNotMatch(html,/openGuestShareModal|guestCheckIn|guestLogKey/,'QR sharing must be limited to the employee application link, with no visitor check-in flow');
assert.match(html,/QR Link SOPPulse/,'QR must be labeled as an application link');
assert.match(html,/quizFail:0/,'wrong Pop Quiz answers must never deduct points');
assert.doesNotMatch(html,/Skor dasar = 100|−5 poin/,'legacy base score and wrong-answer penalty labels must be removed');

assert.match(html,/<meta name="viewport"[^>]*width=device-width/,'mobile viewport must be configured');
assert.equal((html.match(/<style>/g)||[]).length,1,'v13 must use one consolidated stylesheet');
assert.match(html,/#soppulse-role-nav\s*\{/,'role navigation styles must exist');
assert.match(html,/bottom:\s*calc\(8px \+ env\(safe-area-inset-bottom\)\)/,'mobile navigation must respect device safe area');
assert.match(html,/#report-team-ledger > div:first-child > div:last-child \{[^}]*flex-wrap:wrap/,'Brand/Team report actions must wrap on narrow mobile screens');
assert.match(html,/#report-team-ledger-list table \{ min-width:480px; \}/,'Brand/Team balance table must remain readable inside a touch-scroll container on mobile');
assert.match(html,/#audit-area-inputs input,#audit-area-inputs select,[\s\S]*?#area-improvement-inputs input,#area-improvement-inputs select \{\s*width:100%; min-width:0; min-height:44px; font-size:16px !important;/,'SPV area audit controls must be touch-friendly and fit mobile width');
assert.match(html,/#audit-area-inputs > div button \{ width:100%; min-height:44px; grid-column:1 \/ -1; \}/,'Audit Area submit action must be full-width on mobile');
assert.match(html,/#individual-audit-bars > \* \{ min-width:0; \}/,'individual audit cards must shrink without horizontal overflow on mobile');
assert.match(html,/#panel-spv #pop-quiz-question \{ min-height:88px; line-height:1\.45; \}/,'Pop-Quiz question field must remain comfortable to edit on mobile');
assert.match(html,/#panel-spv \[data-quiz-control\] \{ min-width:48px; min-height:48px;/,'Pop-Quiz counter controls must meet mobile touch target sizing');
assert.match(html,/#panel-spv #pop-quiz-history > div > div:first-child > b \{ flex:1 1 100%; min-width:0; \}/,'long Pop-Quiz history questions must wrap above their timestamps');
assert.match(html,/#panel-spv #pop-quiz-history > div > div:last-child \{ flex-wrap:wrap; \}/,'Pop-Quiz history status and retry action must wrap on narrow screens');
assert.match(html,/\['pending','committed'\]\.includes\(row\?\.ledgerStatus\)/,'committed Individual Audit and Pop-Quiz history must survive employee normalization');
assert.match(html,/function renderIndividualAuditHistory\(emp,canRetry\)/,'Individual Audit must render a committed and pending history timeline');
assert.match(html,/renderIndividualAuditHistory\(emp,false\)/,'read-only employee audit view must retain history visibility');
assert.match(html,/renderIndividualAuditHistory\(emp,true\)/,'SPV audit view must show history and pending retry action');
assert.match(html,/width:\s*176px/,'desktop navigation must use a fixed side rail');
assert.match(html,/function buildRoleNav\s*\(/,'existing role navigation behavior must remain wired');
const domIds=[...html.matchAll(/\bid=["']([^"']+)["']/g)].map(match=>match[1]);
assert.equal(new Set(domIds).size,domIds.length,'v13 DOM must not contain duplicate IDs');
const inlineHandlers=[...html.matchAll(/onclick=["']\s*([A-Za-z_$][\w$]*)\s*\(/g)].map(match=>match[1]);
const declaredHandlers=new Set([...html.matchAll(/(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map(match=>match[1]));
for(const handler of new Set(inlineHandlers)){
  const assigned=new RegExp('(?:const|let|var)\s+'+handler+'\s*=').test(html);
  assert.ok(declaredHandlers.has(handler)||assigned,'inline action must resolve to a declared handler: '+handler);
}
assert.match(html,/title:'Employee Workspace'/,'employee navigation must identify the Employee Workspace');
assert.match(html,/title:'Supervisor Workspace'/,'SPV navigation must identify the Supervisor Workspace');
assert.match(html,/title:'Management Workspace'/,'Admin navigation must identify the Management Workspace');
for(const label of ['Performa Saya','Riwayat Audit','Pengumuman','Audit Individu','Audit Area','Perbaikan Area','Pop-Quiz SOP','Manajemen Tim','Approval & Inbox','Laporan Performa','Executive Dashboard','Manajemen Pengguna','Manajemen Akses','Konfigurasi Penilaian','Analytics & Reports','Audit Log','Pengaturan Sistem']){
  assert.ok(html.includes(label),'role workspace navigation must include '+label);
}
assert.match(html,/function getRoleNavConfig\s*\(/,'role navigation must resolve a role-specific workspace');
assert.match(html,/function getActiveWorkspaceKey\s*\(/,'workspace identity must be resolved from the authenticated role and session');
assert.match(html,/function getActiveNavId\s*\(/,'the current workspace destination must resolve to one active navigation item');
assert.match(html,/if\(!config \|\| !getActiveWorkspaceKey\(\)\)return null/,'navigation item lookup must fail closed without an active workspace');
assert.match(html,/const workspace=getActiveWorkspaceKey\(\);[\s\S]*?if\(!item\)\{/,'navigation actions must validate the active workspace before routing');
assert.match(html,/setAttribute\('aria-expanded','true'\)/,'opening the mobile menu must update its expanded state');
assert.match(html,/setAttribute\('aria-expanded','false'\)/,'closing the mobile menu must reset its expanded state');
assert.match(html,/function openMoreMenu\s*\(/,'mobile navigation must expose the complete menu in a grouped sheet');
assert.match(html,/sp-nav-primary/,'mobile navigation must retain a compact primary destination bar');
assert.doesNotMatch(html,/is-coming-soon|sp-nav-soon|Modul belum tersedia|Learning Center|Corrective Action|Manajemen Divisi|SOP Management/,'navigation must not expose inactive placeholder modules or duplicate non-functional actions');
assert.match(html,/\['admin-audit-log','≡','Audit Log','history'\]/,'Admin Audit Log must route to the operational history view');
assert.match(html,/if\(id==='admin-scoring'\)\{[\s\S]*?openRulesEditor\(\);/,'Admin scoring navigation must open the actual scoring rules editor');
assert.doesNotMatch(html,/\['employee-appreciation'/,'employee navigation must not show an appreciation shortcut without a working destination');
assert.match(html,/\['admin-analytics','▥','Analytics & Reports','monthly'\]/,'Admin Analytics & Reports must route to the monthly reporting view, not duplicate the executive dashboard');
assert.match(html,/\['spv-announcements','▤','Pengumuman','leaderboard'\]/,'SPV announcements must open the announcement board instead of returning to the audit panel');
assert.match(html,/'employee-announcements':'announcement-board'/,'Employee announcements must open the announcement board, not duplicate the home shortcut');
for(const id of ['spv-audit-individual','spv-audit-area','spv-area-improvement','spv-pop-quiz']) assert.ok(html.includes('id="'+id+'"'),'SPV workspace section must have a navigation anchor: '+id);
assert.match(html,/const scrollTargets=\{[\s\S]*?'spv-individual-audit':'spv-audit-individual'[\s\S]*?'spv-area-audit':'spv-audit-area'[\s\S]*?'spv-area-improvement':'spv-area-improvement'[\s\S]*?'spv-quiz':'spv-pop-quiz'[\s\S]*?'spv-announcements':'announcement-board'/,'SPV navigation shortcuts must land on the matching workspace section');

const authStart=html.indexOf('async function handleAuthState(u, epoch) {');
const authEnd=html.indexOf('function reverifyAuth()',authStart);
const authHandler=authStart>=0&&authEnd>authStart?html.slice(authStart,authEnd):'';
assert.ok(authHandler.includes("res.status === 'admin' || res.status === 'spv'") && authHandler.includes('await acquireSpvLease(u)'), 'Admin and SPV login must both acquire a server Session Lease before operational writes');
assert.match(html,/else if \(!spvLease\) why = 'Sesi operasional SPV belum aktif/,'operational mutations must remain blocked without a server Session Lease');
assert.match(html,/function applyLayoutMode\s*\(/,'existing panel routing must remain wired');
assert.match(html,/const guestModes = \['leaderboard'\]/,'guest mode must be restricted to the read-only demo leaderboard');
assert.match(html,/const mode = userRole === 'guest' \? 'leaderboard'/,'guest panel rendering must clamp every requested route back to the leaderboard');
assert.match(html,/function runZeroScoreResetMigration\s*\(/,'admin reset workflow must remain present');
assert.doesNotMatch(html,/function (?:nowHHMM|isSelectedEmployeeCheckedIn|recallAdminUid|openPointHistory)\s*\(|const (?:toMin|mergeById|hashPw|LS_ARCHIVES|LS_EMP_TOKEN|LS_EMP_HASH|LS_GUEST_LOG|soppulseNavReady|primaryItems|oldFinal)\s*=/,'retired or unreferenced helpers must not return to the active entrypoint');
assert.doesNotMatch(html,/function sha256\s*\(/,'obsolete client-side password hashing must not be reintroduced');
assert.doesNotMatch(html,/onclick="openPointHistory\(\)"/,'placeholder point-history button must not be shown without a working destination');
assert.doesNotMatch(html,/emp-reset-id|resetEmpDevice|resetEmployeePassword|applyResetPw|Reset password login karyawan belum dapat dilakukan/,'unavailable password/device reset controls must not remain in the interface');
assert.doesNotMatch(html,/function closeMonth\s*\(/,'manual month close workflow must be removed for real-time reporting');
const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).filter(s=>s.trim());
assert.ok(scripts.length>=2,'v13 must retain its inline application scripts');
for(const src of [...html.matchAll(/<script[^>]+src="([^"]+)"/gi)].map(m=>m[1])){
  if(src.startsWith('./'))assert.ok(fs.existsSync(new URL('../'+src.slice(2),import.meta.url)),'local script must resolve: '+src);
}
assert.match(html,/on\(P_MONTHS,/,'monthly UI must subscribe to server-projected archives');
assert.match(html,/const P_ANNOUNCEMENTS = 'soppulse_announcements_v1'/,'announcement board must use its dedicated Firebase path');
assert.match(html,/const P_NOTIFICATIONS = 'soppulse_notifications_v1'/,'personal notifications must use the dedicated Firebase path');
assert.match(html,/function setupNotificationCenter\s*\(/,'signed-in roles must receive a notification center');
assert.match(html,/function renderNotificationCenter\s*\(/,'notification center must render unread state');
assert.match(html,/on\(P_NOTIFICATIONS \+ '\/' \+ currentUser\.uid/,'every authenticated role must subscribe only to its own notifications');
assert.match(html,/function markNotificationRead\s*\(/,'users must be able to mark their own notifications as read');
assert.match(html,/function openNotification\s*\(/,'notification cards must open the relevant operational destination');
assert.match(html,/data-notification-open=/,'notification center must provide a safe delegated open action');
assert.match(html,/data-notification-read=/,'notification read actions must use delegated event handling');
assert.match(html,/function writeNotificationOnce\s*\(/,'notification creation must be idempotent');
assert.match(html,/function notifyApprovedEmployees\s*\(/,'employee announcements and quizzes must target approved accounts');
assert.match(html,/writeNotificationOnce\(uid,eventKey,title,body,'system','leaderboard'\)/,'new Pop Quiz notifications must open the employee leaderboard where the quiz is displayed');
assert.match(html,/const canManage = userRole === 'spv' && isSpvUnlocked && isAdminSession && !!spvLease/,'verified SPV operators must see the announcement editor');
assert.match(html,/async function saveAnnouncement\(\)\s*\{\s*if \(!\(userRole === 'spv' && isSpvUnlocked && canPush\(\)\)\) return;/,'SPV announcement publishing must require a verified operational session');
assert.match(html,/async function publishOnlineQuiz\(\)\s*\{\s*if\s*\(!\(userRole\s*===\s*'spv'\s*&&\s*isSpvUnlocked\s*&&\s*!!spvLease\s*&&\s*!!currentUser\s*&&\s*!currentUser\.isAnonymous\)\)\s*return;/,'SPV must be able to publish online quizzes with an active Session Lease');
assert.match(html,/onlineQuizApiRequest\('\/api\/spv\/online-quiz',\{action:'publish'/,'online quiz publishing must use the authenticated SPV Worker endpoint');
assert.match(html,/\/api\/employee\/online-quiz',\{action:'submit'/,'employees must submit quiz answers through the employee Worker endpoint');
assert.match(html,/\/api\/employee\/online-quiz',\{action:'submit',selectedOptionIndex:onlineQuizSelected/,'quiz submission must preserve selected option index for server-side scoring');
assert.match(html,/if \(hasAccess\) ensureOnlineQuizLoaded\(\);\s*renderOnlineQuiz\(\);/,'quiz loading and rendering must run independently after the announcement list branch');
assert.match(html,/async function notifyOwnAnnouncementOnce\s*\(/,'each signed-in role must be able to create a self-scoped announcement notification');
assert.match(html,/notifyVisibleAnnouncements\(announcements\)/,'announcement snapshots must fan out eligible announcements to the current account inbox');
assert.match(html,/\['all',isEmpUser\(user\)\?'employee':'spv_admin'\]\.includes\(String\(announcement\.audience\|\|'all'\)\)/,'self-notifications must respect the selected announcement audience');
assert.match(html,/7\*24\*60\*60\*1000/,'announcement notification catch-up must be bounded to recent announcements');
assert.match(html,/notifyCurrentAdminOnce\('REQUEST_'/,'Admin must be notified when an employee request arrives');
assert.match(html,/async function notifyCurrentAdminOnce\(eventKey,title,body,target='inbox'\)\s*\{\s*const user=firebaseAuth\?\.currentUser;\s*if\(!user\|\|user\.isAnonymous\|\|!isAdminSession\|\|!spvLease\)return false;\s*return writeNotificationOnce\(user\.uid,eventKey,title,body,'operations',target\);/,'each active verified SPV must create request alerts only in its own inbox');
assert.match(html,/rows\.filter\(row=>row\.status==='pending'\)\.forEach\(row=>notifyCurrentAdminOnce\('REQUEST_'/,'SPV request snapshot must catch up pending request notifications after login');
assert.match(html,/notifyCurrentAdminOnce\('SIGNUP_'/,'Admin must be notified when a new employee registers');
assert.match(html,/notifyCurrentAdminOnce\('SIGNUP_'\+row\.empId,[\s\S]*?'admin-users'/,'new employee signup notifications must open the Admin employee-management queue');
assert.match(html,/notifyCurrentAdminOnce\('REQUEST_'\+row\.id,[\s\S]*?'inbox'/,'new employee request notifications must open the SPV Inbox');
assert.match(html,/const destinations=new Set\(\['inbox','admin-users','admin-access','admin-security','spv','leaderboard'\]\)/,'notification deep links must be restricted to known role destinations');
assert.match(html,/destinations\.has\(String\(row\.target\|\|''\)\)/,'notification routing must validate persisted target values before navigation');
assert.match(html,/notifyApprovedEmployees\('QUIZ_'/,'employees must be notified when a new online quiz is published');
assert.match(html,/P_NOTIFICATIONS\+'\/'\+memberUid/,'announcement notifications must be written to each approved employee inbox');
assert.match(html,/const notificationId='REQDEC_'\+safeRequestId\+'_'\+nextStatus\.toUpperCase\(\)/,'request decision notification IDs must be stable across retries');
assert.match(html,/const notificationId = 'ANN_' \+ String\(id\)\.replace\(\/\[\^A-Za-z0-9_-\]\/g,'_'\)/,'announcement notification IDs must be stable across retries');
assert.match(html,/newData\.child\('read'\)\.val\(\) === true/,'notification owners may only mark their own existing notifications as read');
assert.match(html,/const pendingIds=notificationRows\(\)\.filter\(row=>row\.read!==true&&\/\^\[A-Za-z0-9_-\]\{1,64\}\$\/\.test\(row\.id\)\)\.map\(row=>row\.id\)/,'mark-all must snapshot only valid unread notification IDs');
assert.match(html,/pendingIds\.forEach\(id=>\{if\(next\[id\]\)next\[id\]=\{\.\.\.next\[id\],read:true\};\}\)/,'mark-all must preserve notifications arriving while its write is in flight');
assert.match(html,/id="announcement-audience"/,'announcements must support audience targeting');
assert.match(html,/id="announcement-priority"/,'announcements must support priority selection');
assert.match(html,/row\.audience === audienceRole/,'announcement visibility must respect selected audience');
assert.match(html,/function setupAnnouncementBoardUI\s*\(/,'announcement board UI must be created once');
assert.match(html,/function renderAnnouncementBoard\s*\(/,'announcement board must render live shared notices');
assert.match(html,/function renderOnlineQuiz\s*\(/,'announcement board must render the daily online quiz');
assert.match(html,/function publishOnlineQuiz\s*\(/,'SPV must be able to publish or edit the daily quiz');
assert.match(html,/function submitOnlineQuizAnswer\s*\(/,'employee must be able to submit an online quiz answer');
assert.match(html,/api\/spv\/online-quiz/,'SPV quiz management must use the authenticated Worker endpoint');
assert.match(html,/api\/employee\/online-quiz/,'employee quiz submission must use the authenticated Worker endpoint');
assert.match(html,/Jawaban benar \+5 poin • Salah 0 poin/,'online quiz must award five points for correct answers and never deduct for wrong answers');

assert.match(html,/function saveAnnouncement\s*\(/,'verified SPV must be able to publish and update announcements');
assert.match(html,/on\(P_ANNOUNCEMENTS,[\s\S]*?renderAnnouncementBoard\(\)/,'authenticated SPV and employee sessions must subscribe to live announcements');
assert.match(html,/soppulse_announcements_v1[\s\S]*?"\.write": "\$\{ADMIN_COND\}"/,'announcement writes must remain restricted to verified Firebase admin SPV accounts');

assert.doesNotMatch(html,/closeMonth|monthly-spv-actions|generateDemoMonthly|clearDemoMonthly/,'obsolete month-close and demo controls must be absent');
assert.doesNotMatch(html,/function saveEmp\s*\(/,'generic employee writer must remain retired');
const signupFlow=html.match(/async function submitEmployeeSignup\s*\([\s\S]*?(?=async function submitSelfRequest)/)?.[0]||'';
assert.match(signupFlow,/const signupUpdates = \{/,'employee signup must build one atomic multi-location update');
assert.match(signupFlow,/\[P_PENDING \+ '\/' \+ id\]/,'atomic signup update must include the pending registration node');
assert.match(signupFlow,/\[P_MEMBERS \+ '\/' \+ u\.uid\]/,'atomic signup update must include the Firebase membership node');
assert.match(signupFlow,/firebaseDb\.ref\(\)\.update\(signupUpdates\)/,'employee signup must commit pending and membership state atomically');
assert.match(signupFlow,/catch \(writeErr\)[\s\S]*?firebaseDb\.ref\(\)\.update\(signupUpdates\)/,'employee signup must retry the exact atomic payload after an ambiguous write failure');
assert.match(signupFlow,/P_PENDING \+ '\/' \+ id[\s\S]*?P_MEMBERS \+ '\/' \+ u\.uid[\s\S]*?pendingMatches && memberMatches/,'employee signup must verify both server nodes before treating an ambiguous write as successful');
assert.match(signupFlow,/Akun Auth dipertahankan agar tidak menghapus identitas saat hasil write masih ambigu/,'employee signup must not delete a Firebase Auth account when RTDB write outcome is uncertain');
const employeeLoginFlow=html.match(/async function submitEmployeeId\s*\([\s\S]*?(?=async function submitEmployeeSignup)/)?.[0]||'';
assert.match(employeeLoginFlow,/catch \(readErr\)[\s\S]*?firebaseAuth\.signOut\(\)[\s\S]*?Sesi login ditutup/,'employee login must close Firebase Auth if the official profile cannot be loaded');
assert.match(employeeLoginFlow,/member\?\.status === 'rejected'[\s\S]*?Pendaftaran ditolak[\s\S]*?Hubungi Admin/,'rejected employee membership must receive an explicit recovery message');
assert.match(employeeLoginFlow,/!member[\s\S]*?Data keanggotaan akun belum ditemukan/,'missing employee membership must be distinguished from an ID mismatch');
assert.match(employeeLoginFlow,/member\?\.status === 'disabled'[\s\S]*?Akses akun dinonaktifkan/,'disabled employee membership must receive an explicit access message');
assert.match(employeeLoginFlow,/member(?:\?\.|\.)status === 'pending'[\s\S]*?menunggu persetujuan Admin/,'pending employee membership must retain a clear waiting message');
assert.match(html,/if \(userRole !== 'spv' \|\| !isAdminRole\(\) \|\| !isSpvUnlocked \|\| !canPush\(\)\)/,'employee profile deletion UI must require an Admin role');
assert.doesNotMatch(signupFlow,/ref\(P_PENDING[\s\S]*?\.set\([\s\S]*?ref\(P_MEMBERS/,'employee signup must not write registration nodes in separate requests');
assert.match(html,/const ADMIN_NAV_TARGETS = \{'admin-dashboard':'analytics','admin-users':'admin-users','admin-access':'admin-access','admin-settings':'admin-settings','admin-security':'admin-security'\}/,'Admin navigation must route to dedicated Admin panels');
assert.match(html,/function setupAdminAccessPanel\s*\(/,'Admin access center must be created');
assert.match(html,/function renderAdminAccessPanel\s*\(/,'Admin access center must show the current verified identity');
assert.match(html,/function refreshAdminProjectionStatus\s*\(/,'Admin must be able to inspect server-side signup projection status');
assert.ok(html.includes('/api/admin/operations/status'),'projection status must come from the Admin-authenticated Worker endpoint');
assert.match(html,/Menunggu proyeksi server/,'pending approval projection must be clearly distinguished from completed Firebase sync');
assert.match(html,/failedApprovalCount/,'Admin status must expose failed signup projection count');
assert.match(html,/Alasan terakhir:/,'Admin must see the last safe projection failure reason');
assert.match(html,/Percobaan gagal terakhir:/,'Admin must see when the last projection attempt failed');
assert.match(html,/item\.requestedStatus==='approved'[\s\S]*?Keputusan: setujui[\s\S]*?Keputusan: tolak/,'Admin must distinguish approved and rejected decisions still awaiting projection');
assert.match(html,/Terakhir diperiksa/,'Admin must show when the server projection status was checked');
assert.match(html,/Antrean #/,'Admin must show the queue sequence for pending approvals');
assert.match(html,/Coba ulang paling cepat/,'Admin approval queue should show the next automatic retry time');
assert.match(html,/Siap dicoba ulang pada jadwal Worker berikutnya/,'Admin approval queue should distinguish due retries');
assert.ok(html.includes('item.failureCount'),'Admin must distinguish failed retries from a new pending projection');
assert.match(html,/refreshAdminProjectionStatus\(\);/,'signup decisions must refresh the server projection status');
assert.match(html,/if \(!isAdminRole\(\) \|\| userRole !== 'spv' \|\| !isSpvUnlocked\)/,'signup queue must fail closed outside a verified Admin session');
assert.match(html,/ADMIN_UID_ALLOWLIST[\s\S]*SPV_UID_ALLOWLIST/,'Admin UI must disclose that privileged roles are governed by server environment allowlists');
assert.match(html,/admin-access-signup-host[\s\S]*appendChild\(legacy\)/,'existing employee signup approval queue must be moved into Admin access center, not duplicated');
assert.match(html,/onclick="openEmployeeModal\('/,'employee directory rows must open the existing employee detail view');
assert.equal((html.match(/id="signup-list"/g)||[]).length,1,'employee signup list must not be duplicated in DOM source');
assert.match(html,/userRole === 'spv' && isSpvUnlocked && isAdminRole\(\)/,'Admin menu must require the explicit verified Admin role');
assert.ok(html.includes("['admin-executive','⌂','Executive Dashboard','admin-dashboard']") && html.includes("['admin-security','🔒','Keamanan','admin-security']"),'Admin navigation must expose Executive Dashboard and Keamanan');
assert.match(html,/function setupAdminSecurityPanel\s*\(/,'Admin security status panel must be created');
assert.ok(html.includes("['admin-users','♙','Manajemen Pengguna','admin-users']"),'Admin navigation must expose a dedicated employee directory');
assert.match(html,/function setupAdminUsersPanel\s*\(/,'Admin employee directory panel must be created');
assert.match(html,/function renderAdminUsersPanel\s*\(/,'Admin employee directory must render current employee data');
assert.match(html,/admin-users-search[\s\S]*renderAdminUsersPanel/,'Admin employee directory must support live search');
assert.match(html,/admin-users-division[\s\S]*renderAdminUsersPanel/,'Admin employee directory must support division filtering');
assert.match(html,/data-open-employee/,'Admin employee directory rows must open the existing employee detail view');
assert.match(html,/userRole==='spv'&&isSpvUnlocked&&isAdminRole\(\)/,'Admin employee directory must require the explicit Admin role');
assert.match(html,/const ADMIN_NAV_TARGETS = \{'admin-dashboard':'analytics','admin-users':'admin-users'/,'Pengguna navigation must route to its dedicated Admin panel');
assert.match(html,/function renderAdminSecurityPanel\s*\(/,'Admin security status panel must render live auth and lease state');
assert.match(html,/\['Session Lease',spvLease\?/,'security panel must display Session Lease state');
assert.doesNotMatch(html,/\['history','🗂','Riwayat'\],\['admin-settings'/,'ordinary SPV extra menu must not expose Admin settings');

assert.match(html,/const pendingAudit=\(e\.checks\?\.individualAuditHistory\|\|\[\]\)\.some\(row=>row\?\.ledgerStatus==='pending'[\s\S]*?if\(pendingAudit\)\{showToast\('Masih ada Audit Individu yang belum masuk Ledger/,'a new Individual Audit must be blocked until any prior Ledger event is reconciled');
assert.match(html,/function refreshAdminLedgerQueue\s*\(/,'Admin must be able to inspect pending Ledger projections');
assert.ok(html.includes('/api/admin/ledger/status'),'Ledger queue status must use an Admin-authenticated Worker endpoint');
assert.match(html,/admin-ledger-pending/,'Admin access panel must render pending Ledger events');
assert.match(html,/Worker akan mencoba ulang pada jadwal berikutnya/,'Ledger queue monitor must explain scheduled idempotent retries');
assert.match(html,/Riwayat dan nilai poin tidak dapat diubah dari panel ini/,'Admin Ledger monitor must remain read-only');

assert.match(html,/sp-login-scene/,'login must use the retail photo backdrop and layered glass scene');
assert.match(html,/sp-login-glass/,'login must use a frosted glass authentication card');
assert.match(html,/data-role-action="spv"[\s\S]*?data-role-action="admin"[\s\S]*?data-role-action="employee"/,'glass login must preserve functional role entry actions');
assert.match(html,/body\.sp-has-nav #soppulse-role-nav[\s\S]*?width:218px/,'desktop workspace must use a fixed command-center side rail');
assert.match(html,/body\.sp-has-nav #workspace-grid>section[\s\S]*?backdrop-filter:blur\(22px\)/,'workspace panels must use translucent glass surfaces');
assert.match(html,/@media\(max-width:767px\)[\s\S]*?body\.sp-has-nav #soppulse-role-nav[\s\S]*?flex-direction:row/,'mobile navigation must switch to a bottom navigation rail');
const historyExportStart=html.indexOf('function exportCsv(){');
const historyExportEnd=html.indexOf('\nfunction init()',historyExportStart);
const historyExport=historyExportStart>=0&&historyExportEnd>historyExportStart?html.slice(historyExportStart,historyExportEnd):'';
assert.ok(historyExport.includes("if(/^[\\x00-\\x20]*[=+\\-@]/.test(x))x=\"'\"+x"),
  'history CSV export must neutralize spreadsheet formula prefixes in untrusted text');
assert.ok(historyExport.includes("join(';')") && historyExport.includes("const csv="),
  'history CSV export must preserve quoted semicolon-delimited rows and CRLF line endings');
assert.ok(historyExport.includes("setTimeout(()=>URL.revokeObjectURL(url),1000)"),
  'history CSV export must revoke its object URL after the browser has started the download');

console.log('SOPPulse v13 shell tests passed: build marker, consolidated responsive navigation, and core workflow wiring.');

assert.match(html,/membership Firebase dinonaktifkan/,'Admin must be told employee membership is disabled during profile removal');

assert.match(html,/if \(spvLease && \(!u \|\| u\.uid !== spvLease\.uid\)\)[\s\S]*?stopSpvLeaseHeartbeat\(\)[\s\S]*?spvLease = null/,'Firebase identity changes must stop the previous SPV heartbeat and clear its local lease');
assert.match(html,/function attachSelfMembershipListener\s*\(/,'Employee session must watch live membership state');
assert.match(html,/function spvLeaseRequest\([\s\S]*?withTimeout\(fetch\(base \+ '\/api\/spv\/session\/' \+ operation[\s\S]*?\), 15000\)/,'SPV lease heartbeat and validation requests must have a network timeout');
assert.match(html,/function acquireSpvLease\([\s\S]*?withTimeout\(fetch\(spvLeaseApiUrl\(\) \+ '\/api\/spv\/session\/claim'[\s\S]*?\), 15000\)/,'SPV lease claim must not hang login indefinitely');
assert.match(html,/if \(spvLease\) \{[\s\S]*?withTimeout\(releaseSpvLease\(\), 5000\)[\s\S]*?server lease will expire automatically/,'logout must continue if lease release is unreachable');

assert.match(html,/member\.status !== 'approved'/,'Employee session must be revoked when membership is no longer approved');
assert.match(html,/memberSnap\.val\(\)[\s\S]{0,180}member\.status !== 'approved'/,'employee login must verify approved membership before activating a session');
assert.match(html,/member\?\.status === 'rejected'[\s\S]{0,220}member\?\.status === 'disabled'/,'rejected and disabled memberships must receive distinct access-denied guidance');

assert.match(html,/attachSelfMembershipListener\(firebaseAuth\.currentUser\.uid\)/,'Membership listener must attach after successful employee login');
assert.match(html,/function refreshDisabledEmployeeArchives\s*\(/,'Admin must be able to load disabled employee recovery archives');
assert.match(html,/function restoreArchivedEmployeeFromPanel\s*\(/,'Admin recovery panel must submit a typed restore command');
assert.match(html,/command:'restore_employee'/,'profile recovery must use the server-projected Admin command');
assert.match(html,/soppulse_disabled_employees_v1[\s\S]*?\.read[\s\S]*?ADMIN_COND/,'recovery archives must be readable only by Admin in the published rules template');
assert.match(html,/Pulihkan profil/,'Admin recovery panel must provide an explicit profile restoration action');
assert.match(html,/function refreshAdminMembershipAudit\s*\(/,'Admin must have a read-only membership integrity audit');
assert.ok(html.includes('/api/admin/membership/audit'),'membership audit must use an Admin-authenticated Worker endpoint');
assert.match(html,/Tidak ada data yang diubah oleh audit/,'membership audit UI must disclose that it is read-only');
assert.match(html,/function membershipAuditGuidance\s*\(/,'membership audit findings must include safe review guidance');
assert.match(html,/Prioritas tinggi/,'high-risk membership conflicts must be visually identified');
assert.match(html,/Tidak ada perbaikan otomatis/,'membership audit guidance must not imply automatic repair');
assert.match(html,/malformed_employee_profile/,'malformed employee profiles must have safe review guidance');
assert.match(html,/profileRecoveryHints/,'Admin audit must render guarded profile recovery hints from the read-only report');
assert.match(html,/Tidak ada profil yang dibuat atau ditimpa otomatis/,'Admin recovery guidance must explicitly confirm no automatic profile writes');
assert.match(html,/function reopenRejectedSignupFromPanel\s*\(/,'Admin must have a controlled workflow to reopen a rejected signup');
assert.match(html,/command:'reopen_rejected_signup'/,'rejected signup reopening must use the typed server command');
assert.match(projector,/projectSignupDecisionNotification\(base,token,event,uid,status\)/,'trusted signup decision projector must notify the exact approved or rejected employee');
assert.match(projector,/source:'operations',sourceId:String\(event\.eventId\),target:'inbox'/,'signup decision notices must be deterministic, role-safe, and routed to the employee inbox');
assert.match(projector,/projectEmployeeAccountNotification\(base,token,event,employeeAccountNotification\.uid,employeeAccountNotification\.title,employeeAccountNotification\.body\)/,'employee lifecycle notices must be persisted by the trusted operational projector');
assert.match(projector,/title:'Profil diperbarui'/,'profile changes must notify the affected employee');
assert.match(projector,/title:'Akun dinonaktifkan'/,'account deactivation must notify the affected employee inbox');
assert.match(projector,/title:'Akun dipulihkan'/,'account restoration must notify the affected employee inbox');
assert.match(html,/admin-reopen-uid/,'reopening must require the original Firebase UID');
assert.match(html,/reopen_rejected_signup/,'Admin panel must wire rejected signup reopening');




assert.ok(html.includes('admin-access-signup-host') && html.includes('appendChild(legacy)'), 'signup approval queue must remain hosted in Admin access center');
const unifiedStart=html.indexOf('function setupUnifiedPanels()');
const unifiedEnd=html.indexOf('function renderReportLog()',unifiedStart);
const unifiedPanels=unifiedStart>=0&&unifiedEnd>unifiedStart?html.slice(unifiedStart,unifiedEnd):'';
assert.ok(unifiedPanels.includes("['spv-approval-queue']"), 'operational request approvals must be placed in the SPV Inbox');
assert.ok(!unifiedPanels.includes('spv-signup-queue'), 'employee signup approvals must not be moved out of Admin access center into the SPV Inbox');
assert.ok(unifiedPanels.includes('report-team-ledger'), 'Reports must include a separate Brand/Team Ledger panel');
assert.ok(unifiedPanels.includes('exportTeamLedgerCsv'), 'Brand/Team Ledger report must provide a dedicated CSV export');
assert.ok(html.includes("firebaseDb.ref('soppulse_v11/teamLedgerProjection').get()"), 'Brand/Team report must read the server-projected Firebase team balances');
assert.ok(html.includes('function renderTeamLedgerReport()'), 'Brand/Team Ledger report must render its own balance table');
assert.ok(html.includes('Saldo gabungan'), 'Brand/Team report must show an aggregate balance summary');
assert.ok(html.includes('report-team-ledger-history'), 'Brand/Team report must show recent transactions');
assert.ok(html.includes('function exportTeamLedgerHistoryCsv()'), 'Brand/Team transaction history must be exportable');
assert.ok(html.includes('recentEvents'), 'Brand/Team report must render server-projected transaction history');

assert.ok(html.includes("if (rawMode === 'inbox' && inbox) inbox.classList.remove('hidden')"), 'SPV Inbox must be independently routed');
assert.ok(html.includes("if (rawMode === 'admin-access' && access && userRole === 'spv'"), 'Admin access center must be independently routed');

assert.match(html,/monthlyBalances/,'team Ledger projection must expose server-owned monthly totals');
assert.match(html,/report-team-leaderboard/,'team report must render a Brand/Team leaderboard');
assert.doesNotMatch(html,/onclick="removeAreaFinding\('/,'committed Audit Area history must not expose a destructive delete action');
assert.doesNotMatch(html,/onclick="removeAreaImprovement\('/,'committed Area Improvement history must not expose a destructive delete action');
assert.doesNotMatch(html,/function removeAreaFinding\s*\(|function removeAreaImprovement\s*\(/,'immutable Ledger rows must not keep dead toast-only delete handlers');
assert.match(html,/exportTeamMonthlyCsv/,'team report must export monthly Brand/Team totals');

const improvementRetryStart=html.indexOf('async function retryAreaLedger(kind,id)');
const improvementRetryEnd=html.indexOf('\nfunction openClaimsList',improvementRetryStart);
assert.ok(improvementRetryStart>=0&&improvementRetryEnd>improvementRetryStart,'Area Ledger retry handler must exist');
const areaRetryCode=html.slice(improvementRetryStart,improvementRetryEnd);
assert.ok(areaRetryCode.indexOf('const pendingState=JSON.parse(JSON.stringify(e.checks))')<areaRetryCode.indexOf("row.ledgerStatus='committed'"),'retry must snapshot pending state before marking a row committed');
assert.ok(areaRetryCode.includes('eventId:row.id'),'retry must reuse the original stable Ledger event ID to prevent duplicate rewards');
assert.ok(areaRetryCode.includes('e.checks=pendingState'),'failed operational projection must restore the local pending state');
assert.ok(areaRetryCode.includes('lsSet(LS_EMP(e.id),e)'),'restored pending state must survive a page reload');
const addImprovementStart=html.indexOf('async function addAreaImprovement()');
const addImprovementEnd=html.indexOf('\nasync function retryAreaLedger',addImprovementStart);
assert.ok(addImprovementStart>=0&&addImprovementEnd>addImprovementStart,'Area Improvement creation handler must exist');
const addImprovementCode=html.slice(addImprovementStart,addImprovementEnd);
assert.ok(addImprovementCode.indexOf('const pendingState=JSON.parse(JSON.stringify(e.checks))')<addImprovementCode.indexOf("row.ledgerStatus='committed'"),'new improvement must preserve its pending snapshot until operational projection confirms');

assert.match(html, /restoreEmployeeAuditStates/);
assert.match(html,/assessments\.individual_audit\.history/,'SPV refresh must hydrate Individual Audit history from server-owned assessment snapshots');
assert.match(html,/assessments\.pop_quiz\.history/,'SPV refresh must hydrate Pop Quiz history from server-owned assessment snapshots');
assert.match(html,/api\/employee\/assessment-history/,'employee login must hydrate its own read-only assessment history from the scoped server endpoint');
assert.match(html,/restoreOwnAssessmentHistory\(emp\)/,'employee login must restore the employee-scoped assessment snapshot before rendering');


assert.match(html, /api\/spv\/operations\/employee-audit-state/);
assert.match(html, /operationalAuditRevision=revision/);
assert.match(html, /if \(spvLease\) \{ await restoreEmployeeAuditStates\(\); const assessmentRecovery=await recoverPendingAssessmentLedger\(\); areaRecovery=await recoverPendingAreaLedger\(\);/);
const assessmentRecoveryStart=html.indexOf('async function recoverPendingAssessmentLedger()');
const assessmentRecoveryEnd=html.indexOf('async function recoverPendingAreaLedger()',assessmentRecoveryStart);
assert.ok(assessmentRecoveryStart>=0&&assessmentRecoveryEnd>assessmentRecoveryStart,'pending Individual Audit and Pop Quiz Ledger recovery must exist');
const assessmentRecoveryCode=html.slice(assessmentRecoveryStart,assessmentRecoveryEnd);
assert.ok(assessmentRecoveryCode.includes("ledgerStatus==='pending'"),'assessment recovery must only retry pending rows');
assert.ok(assessmentRecoveryCode.includes("type:'individual_audit_session'"),'assessment recovery must reconcile Individual Audit through the server-owned Ledger');
assert.ok(assessmentRecoveryCode.includes("type:'pop_quiz_session'"),'assessment recovery must reconcile Pop Quiz through the server-owned Ledger');
assert.ok(assessmentRecoveryCode.includes('eventId:String(row.id)'), 'assessment recovery must reuse stable event IDs for idempotent retries');
assert.ok(assessmentRecoveryCode.includes('await queueAssessmentHistory(emp,item.kind)'), 'recovered assessment state must be persisted to the server snapshot');
assert.ok(assessmentRecoveryCode.includes('emp.checks=pendingState'), 'failed assessment recovery must retain pending history');
assert.match(html,/assessmentRecovery=await recoverPendingAssessmentLedger\(\)/,'SPV refresh must automatically recover pending assessment Ledger events');
const areaRecoveryStart=html.indexOf('async function recoverPendingAreaLedger()');
const areaRecoveryEnd=html.indexOf('/* ---------- refresh ---------- */',areaRecoveryStart);
assert.ok(areaRecoveryStart>=0&&areaRecoveryEnd>areaRecoveryStart,'cross-session Area Ledger recovery must run after authoritative state hydration');
const areaRecoveryCode=html.slice(areaRecoveryStart,areaRecoveryEnd);
assert.ok(areaRecoveryCode.includes("ledgerStatus!=='committed'"),'recovery must only retry pending audit rows');
assert.ok(areaRecoveryCode.includes('eventId:String(row.id)'), 'recovery must reuse stable event IDs for idempotent Ledger commits');
assert.ok(areaRecoveryCode.includes('await commitEmployeeAuditState(emp,pendingState)'), 'recovery must reconcile server-owned operational state after Ledger commit');
assert.ok(areaRecoveryCode.includes('emp.checks=pendingState'), 'failed recovery must retain pending state for a later retry');


// Guard against visual CSS being appended after the HTML document, which browsers render as text.
assert.ok(/<\/body>\s*<\/html>\s*$/i.test(html), 'HTML document must end cleanly after the body; no trailing CSS or markup');
assert.equal(html.slice(html.toLowerCase().lastIndexOf('</html>') + 7).trim(), '', 'no content may exist after the closing HTML element');
assert.ok(html.includes('body.sp-has-nav #soppulse-role-nav'), 'responsive workspace navigation must target the real dynamically generated role nav');
assert.match(html,/let authBootstrapped = false/,'auth observer must distinguish initial Firebase state from a new login');
assert.match(html,/if \(u && !u\.isAnonymous && !isEmpUser\(u\)\)/,'Admin and SPV sessions must be signed out on a fresh page load without expiring employee sessions');
assert.match(html,/await firebaseAuth\.signOut\(\)/,'restored privileged Firebase sessions must be actively terminated at startup');
assert.match(html,/role === 'spv' \|\| role === 'admin'/,'privileged role query strings must never bypass the landing screen');
assert.match(html,/sessionStorage\.removeItem\(LS_SPV_AUTH\); sessionStorage\.removeItem\(LS_ADMIN_AUTH\)/,'privileged client-side session flags must be cleared at startup');
assert.match(html,/button\[class\*="bg-slate-50"\][\s\S]*?color:#eaf1ff!important/,'light utility buttons on the dark workspace must receive a matching dark surface and readable text');
assert.doesNotMatch(html,/button\[class\*="bg-slate-"\],\s*body\.sp-has-nav #workspace-grid button\[class\*="bg-gray--"\]/,'workspace must not apply one text color indiscriminately to all slate button backgrounds');


// SPV login is Firebase email/password + registered UID + Session Lease; no PIN fallback exists.
assert.doesNotMatch(html,/spv-pin|SPV_MASTER_PIN|SPV_PIN_MAX_ATTEMPTS|verifySpvPin|checkSpvPin/,'SPV PIN UI, embedded master secret, and PIN verifier must be removed');
assert.match(html,/id="login-name-wrap"[\s\S]*?id="login-name"[\s\S]*?id="login-email"[\s\S]*?id="login-password"/,'SPV login must collect name, email, and password in the shared login dialog');
assert.match(html,/function requestSpvLogin\(mode = 'spv'\)[\s\S]*?openLoginModal\('spv'\)/,'SPV entry must use the shared Firebase login modal');
assert.match(html,/async function doLogin\(\)[\s\S]*?authRole === 'spv' && spvLease/,'SPV login must require a verified SPV UID and active Session Lease');
assert.match(html,/Every failed privileged login must close its Firebase Auth session[\s\S]*?withTimeout\(firebaseAuth\.signOut\(\), 10000\)[\s\S]*?settleAuthFor\(null\)/,'failed SPV/Admin authentication, including Worker/network failures, must clean up the Firebase session so retries are not stuck');
assert.match(html,/function openLoginModal\(mode = 'admin'\)[\s\S]*?nameWrap\.classList\.toggle\('hidden', !isSpvLogin\)/,'SPV name field must appear only for SPV login while Admin login remains unchanged');
