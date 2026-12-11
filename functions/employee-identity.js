'use strict';

const EMPLOYEE_EMAIL_DOMAIN = '@karyawan.soppulse.app';

function resolveEmployeeIdentity({ email, employees, membership }) {
  const normalizedEmail = String(email || '').toLowerCase();
  if (!normalizedEmail.endsWith(EMPLOYEE_EMAIL_DOMAIN)) {
    return { ok: false, reason: 'email_domain' };
  }

  const local = normalizedEmail.slice(0, -EMPLOYEE_EMAIL_DOMAIN.length);
  if (!/^[a-z0-9]+$/.test(local)) {
    return { ok: false, reason: 'email_local_part' };
  }

  const rows = employees && typeof employees === 'object' ? employees : {};
  const matches = Object.entries(rows).filter(([id, employee]) => {
    const normalizedId = String(id).toLowerCase().replace(/[^a-z0-9]/g, '');
    return normalizedId === local && employee && employee.id === id;
  });
  if (matches.length !== 1) return { ok: false, reason: 'employee_not_unique' };

  const employeeId = matches[0][0];
  if (!membership || membership.status !== 'approved'
      || String(membership.empId || '') !== employeeId) {
    return { ok: false, reason: 'membership' };
  }

  return { ok: true, employeeId };
}

module.exports = { resolveEmployeeIdentity };
