# Corrective Action lifecycle foundation

Status: isolated transaction model and tests. Not yet wired to the deployed OperationalStore, authenticated Worker routes, Firebase membership lookup, or user interface. No production data is read or changed by this module.

## Record contract
- Every action links to an existing audit finding and the finding's team.
- An SPV creates an action, assigns one employee, sets priority and a due date.
- The assigned employee moves Open → In Progress → Submitted and must attach evidence metadata.
- An SPV in the same team moves Submitted → Verified or Rejected. Rejection is retained as a terminal event in this first slice; a later explicit reopen command will be designed rather than silently rewriting history.
- Every accepted change appends an immutable history row and uses an idempotent event ID.

## Evidence storage boundary
This first slice stores evidence metadata only (label, HTTPS locator, MIME type, byte size, uploader and timestamp). It does not upload file bytes or enable Firebase Storage. A production evidence-storage provider, access rules, retention, file limits, and cost must be selected and approved before upload is enabled.

## Production gates
Before UI activation, integrate the model into the shared OperationalStore transaction, add authenticated SPV and employee routes, verify employee/team membership from server-owned records, add bounded read APIs, and test authorization and concurrency. Do not trust client-supplied role, employee ID, team ID, source finding or storage locator. Do not publish Firebase Rules or deploy Workers as part of this foundation.
