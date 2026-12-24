# SOPPulse v13 — Notification Event Matrix

Last reviewed: 2026-12-24  
Scope: in-app notifications. Push notifications are a separate phase.

## Progress summary

There are **12 agreed event groups**. Current source review finds **7 implemented in code**, **1 partially implemented**, and **4 not yet implemented end-to-end**. For planning, count **5 event groups remaining** because the partial group still needs completion.

| # | Event | Recipient | Current status | Notes / remaining work |
|---:|---|---|---|---|
| 1 | New announcement | Selected audience: Employee, SPV, Admin | Implemented in code; Firebase Rules publication pending | Stable per-announcement ID; audience filtering; self-scoped creation. Publish reviewed Rules before live use. |
| 2 | New employee request (leave/sick/permit/appeal) | Each authorized active SPV → own Inbox | Implemented in code; depends on published Firebase Rules | Every verified SPV session reads the authorized request feed and creates a deterministic, self-scoped notification for each pending request. Snapshot catch-up handles requests created while the SPV was offline. SPV can create only in its own inbox; no cross-user writes or broader read permissions are added. |
| 3 | Request approved/rejected | Relevant employee | Implemented | Stable request-decision ID; written through the operational outbox. |
| 4 | New employee registration | Admin → Pengguna | Implemented | Pending signup listener creates stable Admin notification. |
| 5 | Signup approved/rejected | Relevant employee | Implemented in projector code | The trusted operational projector creates a deterministic, create-only notification in the exact employee UID inbox after membership decision projection; replay verifies an existing notice without resetting its read state. Delivery depends on the operational Worker/projector being configured and running. |
| 6 | Individual audit completed | Employee + SPV | Partial | Employee Ledger notification exists; SPV notification still missing. |
| 7 | Area audit issue / improvement | SPV | Not implemented end-to-end | Needs role-targeted SPV notification from trusted audit event; brand-level attribution must not expose individual-only details. |
| 8 | Points added/corrected | Relevant employee | Implemented | Ledger projector covers supported point/audit/recognition event types with deterministic notification IDs. |
| 9 | New online Pop Quiz published | Approved employees | Implemented in code | Triggered after quiz publication; verify delivery when Worker integration is enabled. |
| 10 | Online Pop Quiz result / points posted | Relevant employee | Implemented in code | Ledger projector handles online quiz answer event; delivery depends on deployed Worker. |
| 11 | Security/access event | Admin | Not implemented end-to-end | Add events for unauthorized access, role/access changes, and relevant security incidents. Avoid notifying on routine successful navigation. |
| 12 | Sync failure requiring action | Responsible role | Not implemented end-to-end | Notify only actionable/repeated failures; include affected workflow and recovery destination, not raw tokens or secrets. |

## Remaining work — 5 event groups

1. Signup decision → relevant employee.
2. Individual audit → SPV side of the employee + SPV pair.
3. Area audit finding/improvement → SPV.
4. Security/access incident → Admin.
5. Actionable sync failure → responsible role.

## Implementation rules

- Use trusted Worker / operational outbox for privileged or cross-user notifications. For request alerts, each verified SPV writes only to its own inbox after reading the authorized request feed; do not add cross-user writes or widen Firebase client rules.
- Request alerts are eventual for active SPV sessions: the realtime listener catches up pending requests on login. They are not push notifications and cannot alert an offline SPV until the next session.
- Every event needs a deterministic ID so retries and realtime listener replays do not create duplicates.
- Notification payload must contain only the minimum necessary data; never include credentials, tokens, PINs, or sensitive request details.
- Users may read and mark only their own notifications.
- Every deep-link target must be validated against a small allowlist and the recipient's role.
- Keep notification delivery idempotent and safe when the projector retries.
- Push delivery is not included in this in-app event count; it follows after the in-app event matrix passes tests.

## Release gates

- Unit tests for event-to-recipient mapping and idempotency.
- Worker tests for authorization, retry behavior, and notification persistence.
- Firebase Rules review and publication only after tests pass.
- Production Worker deployment only after required Cloudflare Free configuration and secrets are set locally in the appropriate dashboard; never paste secrets into chat.
