# SOPPulse Realtime Database write-path inventory

Status: source inspection of `index.html` on branch `security-hardening-v0.9`. This is an inventory, not an authorization change. No Firebase Rules, production data, PIN, or deployment settings are modified.

## Why this inventory exists

The SPV session lease currently lives in a Cloudflare Durable Object. Firebase Realtime Database writes are separate operations. A lease check followed by a direct client SDK write is not atomic with a later session claim, so it cannot provide commit-time fencing. The current Worker therefore must not be described as protecting these writes.

## Direct client write sites

| Source location / function | RTDB path or operation | Purpose | Security / migration notes |
|---|---|---|---|
| `saveMeta()` | `soppulse_v11/meta` set | Store store state, date, point rules and metadata | Used by ordinary UI changes and rollover; must preserve date and rule schema. |
| `saveEmp()` | `soppulse_v11/employees/{empId}` set | Persist employee profile, score, audit/check data | Central write path for many score mutations. Strips `pwHash` and `firebaseEmail`. |
| `saveLogs()` | `soppulse_v11/logs/{WIB-date}` set | Persist operational event log | Replaces the date array as a whole; concurrent writes could overwrite each other. |
| `saveAppeals()` | `soppulse_v11/appeals/{WIB-date}` set | Persist legacy appeals | Replaces the date array as a whole. |
| `submitPopQuiz()` | `soppulse_v11/employees/{empId}` set | Save quiz session and derived score | Client currently computes pass/fail totals and points; server must own authoritative scoring before migration. |
| `decideAppeal()` | multi-location `update()` | Update employee request / legacy appeal and create notification | Needs atomic approval status + notification behavior; role and request ownership must be checked server-side. |
| `approveSignup()` | employee set, member set, pending remove | Approve/reject employee registration | Multi-step workflow today, not one atomic transaction. Preserve recoverability and UID-to-employee mapping. |
| `maybeRolloverDay()` | employee + meta multi-location `update()`; meta lock `transaction()` | WIB day rollover and daily snapshots | Requires server-authoritative WIB date and safe concurrent rollover; existing lock is a separate RTDB transaction. |
| `saveIndividualAuditDraft()` | `soppulse_v11/employees/{empId}` set | Save individual audit history and score | Per-session reward semantics and reason requirements must remain intact. |
| `addAreaImprovement()`, `removeAreaImprovement()`, `removeAreaFinding()` | via `saveEmp()` | Team-area finding/improvement changes | Preserve team attribution and current point rules. |
| `deleteEmployee()` | `soppulse_v11/employees/{empId}` remove | Remove roster record | Destructive Admin/SPV operation; must have explicit role authorization and audit event. |
| `ensureEmployeeQrToken()` | `soppulse_employee_qr/current` set | Rotate employee QR token | Admin-only control-plane action; separate from employee score ledger. |
| `submitEmployeeSignup()` | `soppulse_pending_v11/{empId}` and `soppulse_members_v11/{uid}` set | Employee self-registration | Employee-owned registration flow; do not route through SPV lease. |
| `submitSelfRequest()` | `soppulse_employee_requests_v11/{uid}/{requestId}` set | Employee submits request | Employee-owned path; retain UID and approved member mapping validation. |

## Existing Firebase Rules observations

The embedded `FIREBASE_RULES` in `index.html` grants core operational writes under `soppulse_v11` to the Admin UID condition. Employee self-registration and employee request paths have separate rules. These rules do not consult the Durable Object lease or a session generation. The Worker lease does not change that fact.

## Safe implementation boundary

1. Do not add a client-side `session/check` immediately before any of the writes above and call it fenced; it is still a time-of-check/time-of-use race.
2. Do not switch these paths to a Worker endpoint until the authoritative data commit and lease fencing share an atomic boundary, or a documented recoverable protocol with equivalent guarantees is implemented and tested.
3. Keep employee sign-up and employee-owned requests separate from SPV session authorization.
4. Treat QR rotation, employee deletion, signup approval, rollover, audit, quiz, point corrections and notifications as distinct operation types with explicit role and payload validation.
5. Preserve existing RTDB paths and historic data during any migration. No automatic rewrite or deletion is part of this inventory.

## Next engineering gate

Build a test-project-only transactional design for the operational ledger and the employee projection. It must prove duplicate-event idempotency, concurrent positive/negative net-point updates, session-generation fencing at commit, and safe recovery after partial failure before any HTML write path is redirected.
