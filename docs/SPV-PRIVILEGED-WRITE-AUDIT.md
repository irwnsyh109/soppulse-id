# SPV privileged Firebase write-path audit

> **HISTORICAL AUDIT — NOT CURRENT IMPLEMENTATION STATUS.** This snapshot describes `feature/session-lease-ledger-ui-v1` at the time of its original audit. Do not use its write-path inventory, attendance references, or completion statements as a description of current `main`. Employee attendance/check-in has been retired; QR is only a shareable application URL. The listed direct-write paths and migration status must be re-verified against current source before implementation or deployment. Historical records may be retained for audit/data preservation without keeping the attendance feature active.

Audit target: `index.html` on `feature/session-lease-ledger-ui-v1` at the time of this commit.

## Why this audit exists

The Durable Object lease currently fences session lifecycle and Ledger commits. It does **not** atomically fence direct Realtime Database writes made by the browser. A client-side `validateSpvLease()` immediately before a Firebase write is insufficient: a replacement device can claim a newer lease between the check and the database commit (TOCTOU).

Do not claim strict one-session write exclusion until privileged mutations are moved behind a server-owned, lease-fenced mutation pipeline and Firebase rules prevent the browser from bypassing that pipeline.

## Write-path inventory

| Code area | RTDB path(s) | Current caller / purpose | Classification |
|---|---|---|---|
| `saveMeta()` | `P_META` | Shared operational metadata; includes SPV/Admin edits and date/rule state | Privileged; split into narrowly-scoped server mutations |
| `saveEmp()` | `P_EMP/{empId}` | Generic employee operational patch; used by SPV tools and potentially shared employee flows | Mixed; caller-specific authorization required, do not blanket-block |
| `saveLogs()` | `P_LOGS/{WIB-day}` | Operational/audit log persistence; some events originate from employee login | Mixed; separate employee-self events from SPV/Admin audit events |
| `saveAppeals()` | `P_APPEALS/{WIB-day}` | Legacy/non-UID appeal persistence | SPV/Admin decision or legacy path; migrate and retire only after compatibility check |
| Zero-score reset | `P_EMP/*`, `P_MONTHS/*`, `P_LOGS/*`, `P_META/scoreReset`, RTDB root multi-path update | Admin-only destructive reset | Critical Admin mutation; must be server-owned, idempotent and backup-gated |
| Pop Quiz | `P_EMP/{id}`, `P_EMP/{id}/checks/quizSessions` | SPV submits quiz metadata and retry status; points already go through Ledger endpoint | Privileged; metadata write must be lease-fenced with Ledger event workflow |
| Appeal decision | `P_EMP_REQUESTS/{uid}/{id}`, `P_APPEALS/{day}`, `soppulse_notifications_v1/{uid}/{id}` | SPV approves/rejects employee requests | Privileged; one atomic server mutation |
| Signup approval | `P_EMP/{empId}`, `P_MEMBERS/{uid}`, `P_PENDING/{empId}` | Admin approves/rejects pending employee registration | Privileged Admin mutation; preserve employee-created pending registration |
| Daily rollover | `P_META/rolloverLock`, `P_EMP/*`, `P_META` | Admin-only client transaction and multi-path update | Critical scheduled/server mutation; migrate to a server-owned rollover job |
| Individual Audit | `P_EMP/{id}`, `P_EMP/{id}/checks/individualAuditHistory` | SPV records audit metadata and retry status; points already go through Ledger endpoint | Privileged; metadata write must be lease-fenced with Ledger event workflow |
| Area improvement / finding | `P_EMP/{id}` via `saveEmp()` | SPV records/removes area findings and improvements | Privileged; server mutation required |
| Employee removal | `P_EMP/{id}` | SPV deletes roster record | Privileged Admin/SPV mutation; define membership cleanup policy separately |
| Rule settings | `P_META` via `saveMeta()` | SPV/Admin changes point rules | Privileged; server-side validation and authorization required |
| Employee signup | `P_PENDING/{empId}`, `P_MEMBERS/{uid}` | Newly authenticated employee creates pending registration | Employee self-service; retain with strict UID/path/data validation |
| Automatic QR attendance | `P_ATTENDANCE/{uid}/{WIB-day}` transaction | Authenticated employee creates own daily check-in | Employee self-service; retain UID ownership and immutable/idempotent date semantics |
| Employee request | `P_EMP_REQUESTS/{uid}/{id}` | Employee submits own request after membership verification | Employee self-service; retain UID ownership and pending-only creation |

## Confirmed client-side write locations

The source inspection found these write families (read-only `.get()` calls are excluded):
- Generic persistence: `saveMeta`, `saveEmp`, `saveLogs`, `saveAppeals`.
- Reset: root multi-path update and reset marker writes.
- SPV scoring metadata: Pop Quiz session rows and Individual Audit history rows (Ledger deltas are already server-derived).
- SPV/Admin operations: appeal decisions, signup approval/rejection, daily rollover, employee deletion, rule changes.
- Employee self-service: pending signup, membership pending marker, QR attendance transaction, employee request creation.

The source also contains read-only Firebase operations and listener subscriptions. They are not mutations and must not be indiscriminately moved or disabled.

## Required migration order

1. Keep employee self-service writes working, but verify Firebase Rules enforce authenticated UID ownership, approved membership where applicable, strict allowed fields, and create-only/idempotent semantics.
2. Add typed server mutation commands for privileged actions. Every command must authenticate Firebase ID token, verify role, and validate the active lease **inside the same Durable Object transaction that accepts/queues the mutation**.
3. Persist accepted commands in a durable DO outbox with an idempotency key and lease generation. A projector applies them to RTDB using a narrowly scoped service identity; retries must be idempotent and ordered where records depend on prior state.
4. Change each browser action to call its typed Worker command; remove its direct Firebase mutation only after the server path and tests are complete.
5. Tighten Firebase Rules to deny browser writes to privileged paths after all legitimate flows have migrated. Do not deploy deny rules before employee signup, attendance, requests and every required operational mutation have a tested replacement.
6. Add integration tests for: old device write after new claim, lease replacement during queued mutation, duplicate retry, projector outage/recovery, employee self-service ownership, and Admin-only destructive operations.

## Explicit non-goals / safety gates

- A preflight lease check in the browser is not a substitute for server-side fencing.
- Do not deny all authenticated client writes as a shortcut; it would break employee signup, automatic QR attendance and requests.
- Do not deploy the Worker or change production Firebase Rules from this audit alone.
- Do not execute the zero-point reset until a fresh complete RTDB export is backed up and reviewed.
- Preserve non-scoring operational records during the score reset.

## Completion criterion

Single-session exclusion is complete only when every privileged mutation is accepted through a server-side lease-fenced command and Firebase Rules prevent bypass writes. The current branch does not yet meet that criterion.


## First server-mutation vertical slice implemented

The `update_point_rules`, `delete_employee`, `decide_employee_request`, `approve_signup`, `save_assessment_history`, `append_operational_log`, `update_store_meta`, and `decide_legacy_appeal` commands are now wired end-to-end:
- Browser `saveRules()` sends a typed command to `/api/spv/operations/commit`; it no longer calls the generic `saveMeta()` Firebase write path.
- The SPV Auth Worker verifies the Firebase identity/role and forwards the session tuple to the OperationalStore.
- The Durable Object validates the active lease and allowlisted point-rule payload in the same transaction that records an idempotent operational event and durable outbox row.
- Projector-only read/ack routes use the existing `LEDGER_PROJECTOR_TOKEN` and Durable Object storage.
- The scheduled projector writes the mutation audit record and applies only fixed, allowlisted RTDB targets: `soppulse_v11/meta/rules/pts` for rules updates, `soppulse_v11/employees/{employeeId}` for roster deletion, and the fixed request/notification paths for UID-bound employee request decisions. It acknowledges only after the Firebase operation succeeds. Replays are idempotent.
- Regression tests cover active lease acceptance, stale-session rejection, invalid rule/employee/request identity rejection, event replay/collision, durable outbox acknowledgement, all eight projector command types, and browser bypass prevention.

This is deliberately one command, not a blanket migration. All other privileged write families listed above remain in their current state until their own typed command, tests, and client migration are complete. Firebase Rules have not been tightened and no Worker has been deployed.
