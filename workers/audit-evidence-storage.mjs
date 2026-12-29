import {AUDIT_EVIDENCE_MAX_FILE_BYTES} from './audit-evidence-model.mjs';

const MIME_EXT = Object.freeze({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'});
const EMPLOYEE_ID_RE = /^[A-Za-z0-9_-]{3,20}$/;
const EVENT_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const STAGES = new Set(['before','after']);

function invalid(message,status=400){return Object.assign(new Error(message),{status});}
function bytesOf(value){
  if(value instanceof Uint8Array)return value;
  if(value instanceof ArrayBuffer)return new Uint8Array(value);
  if(ArrayBuffer.isView(value))return new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
  throw invalid('Evidence body must be binary data');
}
function sniffImageType(bytes){
  if(bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';
  if(bytes.length>=8&&bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47&&bytes[4]===0x0d&&bytes[5]===0x0a&&bytes[6]===0x1a&&bytes[7]===0x0a)return 'image/png';
  if(bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP')return 'image/webp';
  return null;
}
export function auditEvidenceObjectPath(employeeId,eventId,stage,contentType){
  const employee=String(employeeId||''),event=String(eventId||''),mime=String(contentType||'');
  if(!EMPLOYEE_ID_RE.test(employee)||!EVENT_ID_RE.test(event)||!STAGES.has(stage)||!MIME_EXT[mime])throw invalid('Evidence identity, stage, or MIME type is invalid');
  return 'audit-evidence/'+employee+'/'+event+'/'+stage+'.'+MIME_EXT[mime];
}
export async function storeAuditEvidenceObject(bucket,{employeeId,eventId,stage,contentType,body,reservationId}={}){
  if(!bucket||typeof bucket.put!=='function')throw invalid('Private audit evidence bucket is not configured',503);
  const bytes=bytesOf(body);
  if(bytes.byteLength<1||bytes.byteLength>AUDIT_EVIDENCE_MAX_FILE_BYTES)throw invalid('Evidence image must be between 1 byte and 5 MiB',413);
  const detected=sniffImageType(bytes);
  if(!detected||detected!==contentType)throw invalid('Evidence bytes do not match the declared JPEG, PNG, or WebP content type');
  if(!/^[A-Za-z0-9_-]{20,80}$/.test(String(reservationId||'')))throw invalid('Evidence reservation identity is required');
  const objectPath=auditEvidenceObjectPath(employeeId,eventId,stage,detected);
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const sha256=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  const stored=await bucket.put(objectPath,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:detected,cacheControl:'private, no-store, max-age=0'},customMetadata:{employeeId:String(employeeId),eventId:String(eventId),stage,sha256,reservationId:String(reservationId)}});
  if(stored===null)throw invalid('Evidence object already exists and cannot be overwritten',409);
  return {objectPath,contentType:detected,sizeBytes:bytes.byteLength,sha256};
}
export async function readAuditEvidenceObject(bucket,{employeeId,eventId,stage,metadata}={}){
  if(!bucket||typeof bucket.get!=='function')throw invalid('Private audit evidence bucket is not configured',503);
  if(!metadata||typeof metadata!=='object')throw invalid('Evidence metadata is required');
  const expectedPath=auditEvidenceObjectPath(employeeId,eventId,stage,metadata.contentType);
  if(metadata.objectPath!==expectedPath||!Number.isSafeInteger(metadata.sizeBytes)||metadata.sizeBytes<1||metadata.sizeBytes>AUDIT_EVIDENCE_MAX_FILE_BYTES||!/^[a-f0-9]{64}$/.test(String(metadata.sha256||'')))throw invalid('Stored evidence metadata does not match the requested audit record');
  const object=await bucket.get(expectedPath);
  if(!object)throw invalid('Evidence object not found',404);
  if(Number.isSafeInteger(object.size)&&(object.size!==metadata.sizeBytes||object.size>AUDIT_EVIDENCE_MAX_FILE_BYTES))throw invalid('Stored evidence object size does not match metadata',409);
  const bytes=new Uint8Array(await object.arrayBuffer());
  if(bytes.byteLength!==metadata.sizeBytes||bytes.byteLength>AUDIT_EVIDENCE_MAX_FILE_BYTES||sniffImageType(bytes)!==metadata.contentType)throw invalid('Stored evidence object failed integrity checks',409);
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const actual=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  if(actual!==metadata.sha256||object.customMetadata?.sha256!==metadata.sha256||object.customMetadata?.employeeId!==String(employeeId)||object.customMetadata?.eventId!==String(eventId)||object.customMetadata?.stage!==stage)throw invalid('Stored evidence object identity or checksum mismatch',409);
  return {body:bytes,contentType:metadata.contentType,sizeBytes:bytes.byteLength};
}

export async function deleteAuditEvidenceObjectIfOwned(bucket,{employeeId,eventId,stage,metadata,reservationId}={}){
  if(!bucket||typeof bucket.get!=='function'||typeof bucket.delete!=='function'||!metadata)return false;
  const expectedPath=auditEvidenceObjectPath(employeeId,eventId,stage,metadata.contentType);
  if(metadata.objectPath!==expectedPath)return false;
  const object=await bucket.get(expectedPath);
  if(!object||object.customMetadata?.reservationId!==String(reservationId||''))return false;
  await bucket.delete(expectedPath);
  return true;
}
