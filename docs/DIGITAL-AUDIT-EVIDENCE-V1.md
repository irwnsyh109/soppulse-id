# SOPPulse — Digital Audit Evidence v1

Status: Stage 2 backend foundation. This change introduces a validated, immutable evidence-reference contract and lease-protected media endpoints for existing Audit Area and Area Improvement records. It does not expose photo controls in the UI.

## Evidence lifecycle

1. An SPV creates an Audit Area finding or an Area Improvement record.
2. The evidence workflow may attach a **before** image, an **after** image, or both.
3. Binary image objects live in private object storage, not inside Realtime Database.
4. The audit record stores only the object path, MIME type, byte size, and SHA-256 digest.
5. The server stamps the authenticated uploader UID and attachment time.
6. Once attached, evidence metadata is immutable. A correction must be a new auditable event, not an overwrite.

## Metadata contract

`evidence` is optional for legacy compatibility and may contain:
- `before`: optional image metadata.
- `after`: optional image metadata.

Each image metadata object contains exactly:
- `objectPath`: `audit-evidence/{employeeId}/{eventId}/{before|after}.{jpg|png|webp}`.
- `contentType`: `image/jpeg`, `image/png`, or `image/webp`.
- `sizeBytes`: integer from 1 byte through 5 MiB.
- `sha256`: 64-character lowercase SHA-256 digest.

External URLs, arbitrary paths, SVG, unknown metadata fields, and cross-employee/event paths are rejected.

## Audit identity and history

New area audit records receive server-owned `createdAt` and `createdByUid` fields. The first evidence attachment receives server-owned `evidenceUploadedAt` and `evidenceUploadedByUid` fields. Existing rows without these fields remain readable and are not rewritten retroactively.

Evidence may be attached once to an existing row. A later mutation cannot remove or replace previously attached evidence metadata. Existing finding/improvement immutability and Ledger retry behavior remain in force.

## Storage authorization gate

Binary upload/download is deliberately not enabled in this foundation slice. The current SPV authorization system verifies Firebase role membership and Session Lease in the SPV Worker, while Firebase Storage SDK initialization alone does not enforce those controls. A safe media endpoint must verify the Firebase ID token, verified SPV/Admin role, active Session Lease, exact employee/event ownership, MIME type, file size, and object path before issuing or proxying storage operations.

Do not add permissive Firebase Storage Rules or public download tokens as a shortcut. Do not place service-account credentials in the browser. The upload/download endpoint and its secret/bucket configuration must be implemented and tested before photo controls become visible in the app.

## Compatibility and non-goals

- Existing Audit Individu scoring, Audit Area attribution, and Area Improvement rewards are unchanged.
- Evidence metadata is not a score input and never changes points.
- Existing audit history without images remains valid.
- No Firebase RTDB production data, Firebase Rules, Firebase Storage Rules, Worker secrets, or production deployment is changed by this foundation.
