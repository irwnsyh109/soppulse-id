# SOPPulse — SPV Ledger Writer Access Runbook

## Purpose

Grant an authenticated SPV permission to submit only operational Point Ledger transactions without granting admin privileges.

## Before granting access

- Confirm the SPV is an approved, active staff member.
- Confirm the Firebase Authentication UID from the intended Firebase project.
- Confirm the account belongs to the correct SOPPulse environment.
- Record the approval and the UID in the organization's access register.

## Grant access

Using a trusted Firebase Admin SDK process or an authorized administrator-only database console session, set:

```json
{
  "soppulse_ledger_spv_writers": {
    "FIREBASE_AUTH_UID": true
  }
}
```

Do not add an SPV to `soppulse_admins` unless that person is genuinely an application administrator. The SPV writer allowlist is a separate, narrower permission.

**Current integration limitation:** this allowlist authorizes the callable ledger endpoint only. The existing SOPPulse browser app still gates operational editing on a verified Firebase admin session, and the current employee-record RTDB rule grants writes only to application admins. Therefore, an allowlisted non-admin SPV cannot yet complete the full browser workflow end-to-end. Do not solve this by granting SPV UIDs broad write access to `soppulse_v11/employees`; a separate narrowly scoped operational-write API and UI authorization flow must be designed and tested first.

## Permissions

An allowlisted SPV may submit:
- Individual Audit sessions (zero or negative employee points only; maximum -60 per session).
- Audit Area findings (-5, -10, or -15 team points).
- Area Improvements (+5 team points).
- Pop Quiz sessions (employee transactions with bounded values and valid answer-count metadata).
- SPV Appreciation (approved reward values, reason, evidence URL syntax, and matching event ID required).

An SPV may not submit:
- Manual corrections.
- Reversal transactions.
- Any direct Realtime Database write to the ledger.

Admins retain the broader server-side write permission.

## Revoke access

Set the UID entry to `null` or remove it through the same trusted administrative channel. Do not expose this operation through client-side application code.

## Security requirements

- Never grant client write access to `soppulse_ledger_spv_writers`.
- Never rely on a local SPV PIN, display name, or browser role flag as server authorization.
- Do not use emulator credentials or test UIDs in production.
- URL validation checks syntax only; it does not confirm that an evidence file exists or is accessible.
- After provisioning, test one permitted operational transaction and verify that manual correction and reversal attempts are denied.
- Keep ledger activation and production deployment separate from SPV access provisioning.
