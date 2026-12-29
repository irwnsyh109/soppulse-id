# SOPPulse — Digital Audit Evidence v1

Status: Stage 2 backend foundation. This change introduces a validated, immutable evidence-reference contract and lease-protected private media endpoints for Audit Individu, Audit Area, and Area Improvement records. It does not expose photo controls in the UI.

## Evidence lifecycle

1. An SPV creates an Individual Audit history event, Audit Area finding, or Area Improvement record.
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

New area audit records receive server-owned `createdAt` and `createdByUid` fields. The first evidence attachment receives server-owned `evidenceUploadedAt` and `evidenceUploadedByUid` fields. Individual Audit history entries use the same evidence uploader fields. Existing rows without these fields remain readable and are not rewritten retroactively.

Evidence may be attached once to an existing row. A Durable Object transaction atomically reserves each employee/event/stage before object creation; competing uploads are rejected. R2 writes use conditional create and never overwrite an existing object. Failed attachment attempts release their reservation and attempt owner-checked cleanup. A later mutation cannot remove or replace previously attached evidence metadata. Individual Audit history saves preserve server-owned evidence fields and do not trust client-supplied metadata.

## Private media endpoints and activation gate

- `POST /api/spv/audit-evidence/upload` verifies Firebase ID token, SPV/Admin role, active Session Lease, employee/event ownership, and image bytes before writing to the private R2 binding.
- `POST /api/spv/audit-evidence/read` verifies the same role and active lease, reads metadata from the Durable Object, then proxies the private object with no-store and no-sniff headers.
- Only JPEG, PNG, and WebP are accepted, up to 5 MiB per image. No public URL or download token is returned.
- Upload stages are reserved atomically in the Durable Object. R2 object creation is conditional and cannot overwrite an existing key. Cleanup only deletes an object whose reservation identity matches the failed upload.
- The routes fail closed with HTTP 503 until `AUDIT_EVIDENCE_BUCKET` is bound to a private R2 bucket.
- No photo controls are exposed in the app until route-level integration tests and storage configuration review are complete.

Do not add permissive Firebase Storage Rules or public download tokens as a shortcut. Do not place service-account credentials in the browser.

## Compatibility and non-goals

- Existing Audit Individu scoring, Audit Area attribution, and Area Improvement rewards are unchanged.
- Evidence metadata is not a score input and never changes points.
- Existing audit history without images remains valid.
- No Firebase RTDB production data, Firebase Rules, Firebase Storage Rules, Worker secrets, or production deployment is changed by this foundation.
