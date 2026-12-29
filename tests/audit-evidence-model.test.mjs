import assert from 'node:assert/strict';
import {AUDIT_EVIDENCE_MAX_FILE_BYTES,normalizeAuditEvidence} from '../workers/audit-evidence-model.mjs';

const employeeId='EMP001',eventId='AREA-finding-000001',sha256='a'.repeat(64);
const before={objectPath:'audit-evidence/EMP001/AREA-finding-000001/before.jpg',contentType:'image/jpeg',sizeBytes:184320,sha256};
const after={objectPath:'audit-evidence/EMP001/AREA-finding-000001/after.webp',contentType:'image/webp',sizeBytes:245760,sha256:'b'.repeat(64)};

assert.equal(normalizeAuditEvidence(undefined,employeeId,eventId),undefined,'legacy audit rows without evidence remain valid');
assert.deepEqual(normalizeAuditEvidence({before,after},employeeId,eventId),{before,after});
assert.throws(()=>normalizeAuditEvidence({before:{...before,objectPath:'https://example.com/evidence.jpg'}},employeeId,eventId),/object path/,'external URLs must not be accepted as evidence storage references');
assert.throws(()=>normalizeAuditEvidence({before:{...before,objectPath:'audit-evidence/EMP002/AREA-finding-000001/before.jpg'}},employeeId,eventId),/object path/,'evidence cannot be attached across employee identities');
assert.throws(()=>normalizeAuditEvidence({before:{...before,contentType:'image/svg+xml',objectPath:'audit-evidence/EMP001/AREA-finding-000001/before.svg'}},employeeId,eventId),/object path/,'active content formats must not be accepted');
assert.throws(()=>normalizeAuditEvidence({before:{...before,sizeBytes:AUDIT_EVIDENCE_MAX_FILE_BYTES+1}},employeeId,eventId),/5 MiB/,'oversized evidence must be rejected');
assert.throws(()=>normalizeAuditEvidence({before:{...before,sha256:'bad'}},employeeId,eventId),/checksum/,'invalid checksums must be rejected');
assert.throws(()=>normalizeAuditEvidence({before:{...before,unexpected:'value'}},employeeId,eventId),/unsupported field/,'unrecognized metadata fields must be rejected');
assert.throws(()=>normalizeAuditEvidence({thumbnail:before},employeeId,eventId),/stage/,'only before and after evidence stages are supported');
console.log('Digital Audit Evidence metadata model tests passed.');
