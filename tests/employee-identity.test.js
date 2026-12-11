'use strict';

const assert = require('node:assert/strict');
const { resolveEmployeeIdentity } = require('../functions/employee-identity');

const employees = {
  'EMP-001': { id: 'EMP-001', name: 'Karyawan Satu' },
  'EMP002': { id: 'EMP002', name: 'Karyawan Dua' }
};
const approved = { status: 'approved', empId: 'EMP-001' };

assert.deepEqual(
  resolveEmployeeIdentity({ email: 'emp001@karyawan.soppulse.app', employees, membership: approved }),
  { ok: true, employeeId: 'EMP-001' },
  'normalization must match the frontend emailFor() rule'
);
assert.equal(
  resolveEmployeeIdentity({ email: 'emp001@example.com', employees, membership: approved }).ok,
  false,
  'non-employee email domains must be rejected'
);
assert.equal(
  resolveEmployeeIdentity({ email: 'emp001@karyawan.soppulse.app', employees, membership: null }).reason,
  'membership',
  'missing membership must be rejected'
);
assert.equal(
  resolveEmployeeIdentity({ email: 'emp001@karyawan.soppulse.app', employees, membership: { status: 'pending', empId: 'EMP-001' } }).reason,
  'membership',
  'pending membership must be rejected'
);
assert.equal(
  resolveEmployeeIdentity({ email: 'emp001@karyawan.soppulse.app', employees, membership: { status: 'approved', empId: 'EMP002' } }).reason,
  'membership',
  'UID membership must match the resolved employee ID'
);
assert.equal(
  resolveEmployeeIdentity({ email: 'emp001@karyawan.soppulse.app', employees: { ...employees, EMP001: { id: 'EMP001' } }, membership: approved }).reason,
  'employee_not_unique',
  'normalized ID collisions must be rejected'
);
assert.equal(
  resolveEmployeeIdentity({ email: 'emp.001@karyawan.soppulse.app', employees, membership: approved }).reason,
  'email_local_part',
  'email local-part must follow the frontend alphanumeric normalization'
);

console.log('Employee identity tests: PASS (7 assertions)');
