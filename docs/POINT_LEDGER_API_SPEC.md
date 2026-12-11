# SOPPulse v0.9 — Server-Authoritative Point Ledger API

Status: implementation contract / pre-code gate. This document does not deploy an API, change Firebase Rules, migrate data, or activate production writes.

Target branch: `feature/spv-write-api-phase1`
Baseline UI: `index.html` (Firebase RTDB, employee projection under the existing employee root).

## 1. Security boundary

The browser is an untrusted caller. The SPV PIN remains exactly as-is for the existing entry experience, but PIN success, `sessionStorage`, localStorage, a UI role flag, and caller-supplied SPV names are never authorization.

Every operational write must:
1. Require a valid Firebase ID token.
2. Verify the token server-side and resolve its UID.
3. Require that UID to be enabled in a server-managed SPV UID allowlist.
4. Reject anonymous, employee, guest, unlisted, disabled, and revoked identities.
5. Derive actor identity, employee approval state, WIB date, attendance state, point values, and before/after totals on the server.
6. Ignore/reject client fields for actor, role, points, totals, attendance, approval state, and operational date.

The allowlist is provisioned out-of-band by an authorized administrator. No browser endpoint may add, remove, or promote an SPV identity.

## 2. API envelope

Proposed endpoint: `POST /v1/operations/points`

Headers:
- `Authorization: Bearer <Firebase ID token>`
- `Content-Type: application/json`

Common request fields:
- `actionId`: client-generated idempotency key (opaque string, max 80 chars).
- `action`: one of the allowlisted action names below.
- `employeeId`: target employee ID, except team audit may contain a bounded list of targets.
- `evidence`: optional evidence reference/metadata only; never trust a client-supplied storage URL as proof of upload ownership.

The server creates the immutable event ID from the authenticated UID + actionId (or stores a server-generated stable key after validating uniqueness). Replays return the original event result and must not apply a second score effect.

Forbidden request fields include `actor`, `role`, `points`, `delta`, `before`, `after`, `total`, `scoreDate`, `attendanceStatus`, `approved`, and `ts`. Reject them rather than silently trusting them.

## 3. Allowed actions and scoring ownership

| Action | Accepted client input | Server-owned behavior |
|---|---|---|
| `POP_QUIZ` | quiz/session reference and answer result or validated answer payload | Validate quiz/session; correct answer earns the configured pass value; wrong answer is negative. |
| `AUDIT_INDIVIDU` | employee ID, changed aspect values, mandatory reason per changed aspect | Validate aspect keys and allowed values against the existing rubric; compute delta from canonical stored values; record one per-session event and reasons. |
| `AUDIT_AREA` | bounded findings with division, brand, severity, note | Validate severity; calculate the team deduction using the existing rubric; persist team event and affected employee projection consistently. |
| `AREA_PLUS` | bounded improvement record, reason/evidence | Validate eligibility and evidence; calculate reward from server rules. |
| `APRESIASI_SPV` | employee ID, reason, evidence reference | Validate required reason/evidence and configured reward; SPV cannot choose points. |
| `ADMIN_CORRECTION` | employee ID, reason, correction reference | Separate Admin-only authorization; record correction/reversal as a new event, never edit/delete old events. |

The current UI defaults visible in the audited source are: Audit Area ringan -5, sedang -10, berat -15; Area Plus +5; Pop Quiz benar +5 and salah -5. These are baseline defaults, not permission to hardcode values in the client. The server must load the authoritative configured rubric and enforce its bounds.

Individual audit currently has four aspects (grooming, uniform, hygiene, posture), values 0/-5/-10/-15, and requires a reason for every changed aspect. The event records the full set of changed aspects and reasons as one audit session; do not turn each slider into a separate reward session.

## 4. Transaction and ledger invariants

- Preserve historical `pointlog` and audit history; no destructive migration.
- New events are append-only. Corrections/reversals create compensating events.
- Each event stores stable ID, server timestamp, WIB business date, authenticated actor UID, actor display snapshot, target employee ID, action/category, reason/evidence metadata, delta, before, after, and schema version.
- A deterministic idempotency key prevents double-apply after retries, reconnects, and duplicate taps.
- Score projection and event append must share one atomic concurrency boundary. Use a server-side transaction/compare-and-swap on the smallest common employee aggregate that contains both projection and ledger event; do not issue unrelated writes and assume they are atomic.
- Concurrent SPV submissions must retry on conflict and recalculate from the latest canonical score.
- Client caches and leaderboard views are projections only. Daily/monthly leaderboards continue to rank net points (positive minus negative); no average-per-session or unique-session normalization.
- Do not introduce a lower bound on employee net points.
- Audit Area is a team event: one finding must not be accidentally multiplied into multiple deductions by client-side loops. The server resolves the affected team from canonical roster/area membership and stores the exact per-employee effects in the event.
- Per-session Audit Individu reward/penalty semantics are preserved; do not change the leaderboard calculation policy.

## 5. Attendance and WIB gate

Before accepting a normal operational point event, the server must verify the employee is approved and has a verified QR check-in for the current Asia/Jakarta business date. The server computes the date itself; it never accepts a date from the browser.

At midnight WIB, SPV access lock and the business date must roll over according to Asia/Jakarta even if a device remains open. Do not infer authorization from a stale browser session. The precise attendance node/path and its write authority must be mapped from the current database schema before implementing this check.

## 6. Firebase Rules requirements

- Do not loosen existing employee/root write rules to permit SPV browser writes.
- Deny direct client writes to server-owned score projections, new ledger events, SPV allowlist, and operational audit events.
- Keep signup, employee-owned self-service requests, Admin roster/approval, and automated rollover as separate trust boundaries.
- A server credential is held only in the endpoint's secret store; never place service credentials in HTML, Git, localStorage, or a public config.
- Rules changes are a separate reviewed step and require explicit owner approval before production activation.

## 7. Required tests before any production use

1. PIN-only browser session is denied.
2. Valid allowlisted SPV Firebase UID succeeds.
3. Employee, guest, anonymous, unlisted, disabled, and revoked UIDs are denied.
4. Forged actor, role, points, delta, totals, attendance, approval, and date are rejected.
5. Unapproved employee and employee without verified QR attendance are denied.
6. Correct and wrong Pop Quiz outcomes produce the configured positive/negative effects.
7. Individual Audit validates four aspect keys, value steps, mandatory reasons, and one session event.
8. Audit Area applies the team rule once per resolved member and records the mapping.
9. Area Plus and SPV appreciation require their defined reason/evidence.
10. Admin correction is denied to SPV and produces a compensating event for Admin.
11. Duplicate actionId replay returns the original result without a second ledger entry or score change.
12. Two simultaneous SPV writes to one employee do not lose updates or double-apply.
13. Retry after timeout is idempotent.
14. WIB midnight boundary and stale-session behavior are correct.
15. Historical pointlog and existing leaderboard totals remain unchanged before new events.

## 8. Blocking schema map before endpoint code

The audited HTML confirms the current employee path is `P_EMP/{employeeId}`, and `saveEmp()` currently writes a whole employee object with `.set()`. It also confirms point history is currently embedded as `emp.pointlog`.

Before implementing the endpoint, map and document the exact live RTDB paths and shapes for:
- canonical employee record and approval status;
- QR attendance record and proof/token validation;
- roster/team/area membership used by Audit Area;
- quiz question/session/answer validation;
- configured scoring rules and their Admin write path;
- current Firebase Rules and any existing server-side service.

Do not guess these paths from UI labels. Do not deploy a Worker/Function, change billing, change Rules, migrate data, merge to `main`, or write production data as part of this specification.

## 9. Acceptance gate

This contract is ready for code only after the schema map is verified against the actual Firebase data model and a hosting/runtime choice is confirmed. Until then, the app remains on its current behavior and this document is a design artifact, not a security fix.


## 10. Verified schema map from the current source (2026-12-12)

The current `index.html` confirms these exact paths:
- `soppulse_v11/employees/{employeeId}`: canonical employee projection. Current client writes the whole object with `.set()`; point history is embedded at `employee.pointlog`.
- `soppulse_v11/meta`: operational metadata including date/rules; current browser admin writes it.
- `soppulse_v11/logs/{day}`, `requests/{day}`, `appeals/{day}`, `months/{month}`: operational records/archives, currently admin-write protected.
- `soppulse_v11/pointlog/{employeeId}/{txId}` and `soppulse_v11/audits/{auditId}`: separate paths are declared in the shipped Rules template, but the audited score-writing functions do not use these paths. Do not assume they are populated or authoritative.
- `soppulse_attendance_v11/{firebaseUid}/{YYYY-MM-DD}`: attendance record. The Rules require `empId,date,checkIn,status,updatedAt`; current attendance reader accepts `status === 'present'`, matching date, and a valid employee ID.
- `soppulse_members_v11/{firebaseUid}`: employee membership and approval mapping; approved status and `empId` are checked in Rules.
- `soppulse_employee_qr/current`: current QR token record; readable publicly and writable only by Admin in the current Rules template.
- `soppulse_admins/{firebaseUid}`: Admin allowlist, exact boolean `true`; current Rules prevent client writes.
- `soppulse_pending_v11/{employeeId}`: pending signup records.
- `soppulse_employee_requests_v11/{firebaseUid}/{requestId}`: employee self-service requests.
- `soppulse_notifications_v1/{firebaseUid}/{notificationId}` and `soppulse_announcements_v1/{id}`: notification and announcement records.

### Important mismatches / implementation blockers

1. The current rules template grants `employees/{id}` writes only to `soppulse_admins/{uid} === true`. Current SPV UI audit functions are gated by `canPush()` and the audited source's operational writes run through the Firebase Admin session. A distinct SPV UID allowlist/identity flow does not yet exist in this source.
2. The source currently checks attendance by loading `soppulse_attendance_v11` and looking up the current WIB date under each Firebase UID. The endpoint must verify the attendance record UID maps to the same approved `empId` in `soppulse_members_v11`; never trust the employee ID alone.
3. The QR token is stored at `soppulse_employee_qr/current`, but the source slice reviewed here does not prove that possession of a QR URL alone is a verified check-in. Trace the full QR scan/login/check-in flow before implementing attendance proof validation.
4. Current Audit Area UI `addAreaFinding()` attaches a finding to the selected employee's `checks.areaFindings` and the score calculation applies the deduction to that employee projection. This does not yet implement the agreed team-level Audit Area rule. The canonical team/area membership source and exact team fan-out rule must be specified before coding; do not silently treat the selected employee as the team.
5. Current scoring rules are read from `soppulse_v11/meta.rules.pts`, with browser defaults and bounds. A server must validate and own these values; a client-controlled metadata write path cannot become the authority for scoring.
6. The current UI's `POP_QUIZ` request concept is not a validated answer key: it submits question text plus pass/fail counts. The server can validate count bounds and calculate the negative/positive values, but cannot prove answer correctness unless quiz question/session/answer-key storage is added or an existing canonical source is identified.

These are source-confirmed observations, not proof of the live Firebase database contents or currently published Rules. Verify the live RTDB schema and deployed Rules in a non-production test project before any Rules or endpoint rollout.
