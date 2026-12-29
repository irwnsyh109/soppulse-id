import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {auditEvidenceObjectPath,storeAuditEvidenceObject,readAuditEvidenceObject} from '../workers/audit-evidence-storage.mjs';
globalThis.crypto=webcrypto;
class Bucket{
  objects=new Map();
  async put(key,value,options){this.objects.set(key,{bytes:new Uint8Array(value),httpMetadata:options.httpMetadata,customMetadata:options.customMetadata});}
  async get(key){const item=this.objects.get(key);if(!item)return null;return {arrayBuffer:async()=>item.bytes.slice().buffer,customMetadata:item.customMetadata};}
}
const bucket=new Bucket(),employeeId='EMP001',eventId='AREA-finding-000001';
const jpeg=Uint8Array.from([0xff,0xd8,0xff,0xe0,0x00,0x10,0x4a,0x46,0x49,0x46,0x00]);
const meta=await storeAuditEvidenceObject(bucket,{employeeId,eventId,stage:'before',contentType:'image/jpeg',body:jpeg});
assert.equal(meta.objectPath,auditEvidenceObjectPath(employeeId,eventId,'before','image/jpeg'));
assert.equal(meta.sizeBytes,jpeg.byteLength);
assert.match(meta.sha256,/^[a-f0-9]{64}$/);
const loaded=await readAuditEvidenceObject(bucket,{employeeId,eventId,stage:'before',metadata:meta});
assert.deepEqual([...loaded.body],[...jpeg]);
await assert.rejects(()=>storeAuditEvidenceObject(bucket,{employeeId,eventId,stage:'after',contentType:'image/png',body:jpeg}),/do not match/);
await assert.rejects(()=>storeAuditEvidenceObject(bucket,{employeeId,eventId,stage:'before',contentType:'image/jpeg',body:new Uint8Array(5*1024*1024+1)}),/5 MiB/);
await assert.rejects(()=>readAuditEvidenceObject(bucket,{employeeId:'EMP002',eventId,stage:'before',metadata:meta}),/metadata/);
const tampered={...meta,sha256:'0'.repeat(64)};
await assert.rejects(()=>readAuditEvidenceObject(bucket,{employeeId,eventId,stage:'before',metadata:tampered}),/checksum/);
bucket.objects.get(meta.objectPath).bytes[0]=0;
await assert.rejects(()=>readAuditEvidenceObject(bucket,{employeeId,eventId,stage:'before',metadata:meta}),/integrity/);
assert.throws(()=>auditEvidenceObjectPath(employeeId,eventId,'thumbnail','image/jpeg'),/identity/);
console.log('Digital Audit Evidence private object storage tests passed.');
