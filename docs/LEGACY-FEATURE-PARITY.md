# Legacy Feature Parity Gate

This document records a verified regression risk between `main` and
`security-hardening-v0.9`. It is a release gate, not approval to re-enable
legacy direct Firebase writes.

## Verified comparison

- On `main`, `index.html` loads `./shift-management-p1.js`.
- The same file exists on `main` and contains the shift-management workflow:
  shift-rule loading/saving, CSV template/import and validation, draft creation,
  publish/lock, revision history, employee roster loading, and PIC assignment
  / revocation.
- On `security-hardening-v0.9`, the file was deleted and the script tag is
  absent from `index.html`.
- The security branch's `index.html` does not contain the removed module's
  missing workflow functions (including `loadRules`, `importFile`,
  `publish`, `loadRevisionHistory`, `assignPIC`, and `revokePIC`).
- `operational-history.js` was also removed, but its functions and UI module
  were found inlined in the security branch's `index.html`.
- `workforce-suite.js` was removed; it was not loaded by `main/index.html`
  in the inspected version, so its removal is not classified as a confirmed
  regression by this audit alone.

## Safety decision

Do **not** restore `shift-management-p1.js` unchanged. The legacy module writes
directly to Realtime Database, including:

- `soppulse_v11/rules/<ruleKey>` via `set()`;
- draft and revision data via multi-location `update()`;
- PIC assignment and reverse-index data via multi-location `update()`.

Reintroducing it without reviewing Firebase Rules and authenticated server-side
write ownership could bypass the new SPV/Admin write boundary.

## Required parity work before release

1. Restore the shift-management UI and workflows without restoring unrestricted
   direct client writes.
2. Route rule changes, draft save/publish, revision history, and PIC assignment
   through explicitly authorized server-side endpoints (or prove the exact
   Firebase Rules safely authorize the intended role and data paths).
3. Preserve CSV import validation, duplicate/date/employee/shift checks,
   publish lock, revision history, and PIC grant/revoke behavior.
4. Add regression tests for authorization, validation, draft/publish lifecycle,
   revision history, and PIC grant/revoke.
5. Verify the restored module in the app before removing any legacy fallback.

Until these checks pass, the PR must remain draft and must not be merged or
deployed as a feature-complete replacement of `main`.
