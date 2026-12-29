// Validation contract for immutable Digital Audit Evidence metadata.
// Binary objects are stored outside Realtime Database; this module only validates references.
export const AUDIT_EVIDENCE_MAX_FILE_BYTES = 5 * 1024 * 1024;
const MIME_EXT = Object.freeze({
  'image/jpeg':'jpg',
  'image/png':'png',
  'image/webp':'webp'
});
const EMPLOYEE_ID_RE = /^[A-Za-z0-9_-]{3,20}$/;
const EVENT_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

function invalid(message) {
  return Object.assign(new Error(message), {status:400});
}

export function normalizeAuditEvidence(raw, employeeId, eventId) {
  if (raw == null) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('Evidence must be an object');
  const employee = String(employeeId || '');
  const event = String(eventId || '');
  if (!EMPLOYEE_ID_RE.test(employee) || !EVENT_ID_RE.test(event)) throw invalid('Evidence owner or event identity is invalid');
  const allowedStages = ['before','after'];
  if (Object.keys(raw).some(stage => !allowedStages.includes(stage))) throw invalid('Evidence stage is not supported');
  const normalized = {};
  for (const stage of allowedStages) {
    const item = raw[stage];
    if (item == null) continue;
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalid('Evidence '+stage+' metadata is invalid');
    if (Object.keys(item).some(key => !['objectPath','contentType','sizeBytes','sha256'].includes(key))) throw invalid('Evidence metadata contains an unsupported field');
    const contentType = String(item.contentType || '');
    const extension = MIME_EXT[contentType];
    const sizeBytes = Number(item.sizeBytes);
    const sha256 = String(item.sha256 || '').toLowerCase();
    const expectedPath = 'audit-evidence/'+employee+'/'+event+'/'+stage+'.'+extension;
    if (!extension || String(item.objectPath || '') !== expectedPath) throw invalid('Evidence object path or image type is invalid');
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > AUDIT_EVIDENCE_MAX_FILE_BYTES) throw invalid('Evidence image must be between 1 byte and 5 MiB');
    if (!SHA256_RE.test(sha256)) throw invalid('Evidence SHA-256 checksum is invalid');
    normalized[stage] = {objectPath:expectedPath,contentType,sizeBytes,sha256};
  }
  if (!Object.keys(normalized).length) throw invalid('Evidence must include a before or after image');
  return normalized;
}
