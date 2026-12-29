# SOPPulse — Workspace Architecture v1

Status: architecture baseline for Stage 1. This document does not change production data, Firebase Rules, authentication, or Worker deployments.

## Goals

- Keep one application entrypoint: `index.html`.
- Separate Employee, Supervisor, and Management navigation and capabilities.
- Keep role resolution tied to the existing authenticated identity and verified role registry.
- Preserve the read-only Visitor/demo experience.
- Do not expose navigation entries that lead to unimplemented or inert screens.
- Prepare a consistent route registry so later modules can be added without duplicating navigation logic.

## Workspace ownership

### Employee Workspace

| Requested destination | Stage 1 status | Route / implementation note |
|---|---|---|
| Beranda | Active | Existing employee landing / leaderboard view |
| Performa Saya | Active | Existing employee performance view |
| Riwayat Audit | Active | Existing read-only employee audit history |
| Learning Center | Planned | Activate only after learning content, progress, and quiz workflows exist |
| Pengajuan | Active | Existing employee request workflow |
| Apresiasi | Planned / verify source | Do not expose as a standalone destination until an employee recognition view exists |
| Pengumuman | Active | Existing announcement board, audience-filtered |
| Profil | Active | Existing employee profile view |

### Supervisor Workspace

| Requested destination | Stage 1 status | Route / implementation note |
|---|---|---|
| Dashboard | Active | Existing operational dashboard |
| Audit Individu | Active | Existing individual audit workflow |
| Audit Area | Active | Existing team/area audit workflow |
| Perbaikan Area | Active | Existing area improvement workflow |
| Corrective Action | Planned | Activate after owner, due date, status, evidence, and SPV verification lifecycle is implemented |
| Pop-Quiz SOP | Active | Existing quiz workflow; correct answer +5, incorrect answer 0 |
| Manajemen Tim | Active | Existing roster/team view |
| Approval & Inbox | Active | Existing inbox and approval workflows |
| Laporan Performa | Active | Existing analytics/report view |
| Pengumuman | Active | Existing SPV announcement authoring and audience targeting |

### Management Workspace

| Requested destination | Stage 1 status | Route / implementation note |
|---|---|---|
| Executive Dashboard | Existing destination; scope refinement required | Management KPI and cross-period analysis |
| Manajemen Pengguna | Active | Existing user management |
| Manajemen Divisi | Planned | Requires canonical department registry and membership mapping |
| Manajemen Akses | Active | Existing access administration |
| Konfigurasi Penilaian | Active | Existing scoring/rules editor |
| SOP Management | Planned | Requires SOP versioning, ownership, publication, and acknowledgement model |
| Analytics & Reports | Active | Existing analytics and exports |
| Audit Log | Active | Existing history/audit view |
| Keamanan | Active | Existing security settings/view |
| Pengaturan Sistem | Active | Existing admin settings |

## Access and navigation invariants

1. Employee navigation is available only after the employee identity/profile has been resolved.
2. Supervisor navigation is available only after the supervisor session is unlocked.
3. Management navigation is selected only when the authenticated supervisor session is verified as an Admin by the existing role mechanism.
4. Hiding a menu item is not an authorization control. Every privileged data read/write remains protected by existing Firebase/Worker authorization.
5. A route must resolve to a real view or action before it is added to the visible navigation.
6. Unknown route IDs must fail closed: no mode switch and no implicit privilege escalation.
7. The Visitor experience remains read-only and separate from employee/supervisor/admin workspaces.
8. QR remains a shareable application URL only. It does not gate signup/login or create attendance.
9. Attendance, check-in/out, shifts, lateness, and attendance scoring remain retired.
10. Do not delete user profiles, memberships, requests, scores, audit history, or historical records as part of workspace work.

## Route registry contract

The existing `SOP_NAV_WORKSPACES` configuration remains the single source for visible role navigation. Each visible item must have:

- a stable unique route ID;
- a human-readable label and icon;
- an existing destination/mode or a deliberate action handler;
- a role scope derived from the authenticated session;
- an active-state representation shared by desktop sidebar, mobile navigation, and the “Semua Menu” sheet.

Do not add a visible placeholder route merely to reserve a future menu position. Planned destinations in this document become visible only in the stage that implements their complete workflow.

## Stage 1 acceptance criteria

- Three workspaces remain distinct and role-gated.
- Employee, SPV, Admin, and Visitor retain their existing login/access behavior.
- Existing active menu destinations continue to work.
- No duplicate route IDs or DOM IDs are introduced.
- Mobile bottom navigation and desktop sidebar remain responsive.
- Unknown/inactive routes do not silently switch to another workspace.
- No changes are made to production Firebase data, Firebase Rules, Worker secrets, or production deployments.

## Follow-on stages

- Stage 2: Digital Audit Evidence.
- Stage 3: Corrective Action lifecycle.
- Stage 4: SOP Learning Center and SOP Management foundation.
- Stage 5: Performance Intelligence and Executive Dashboard analytics.
- Stage 6: Department Performance and Employee Recognition.
- Stage 7: Smart Announcement Center enhancements.
