# SOPPulse SPV Operational Write API Security

Status: current architecture reference for the v13 application. This document supersedes the earlier PIN-based and QR-attendance-gated design.

## Authentication and authorization

- SPV and Admin authenticate with Firebase email/password.
- Every privileged Worker request requires a verified Firebase ID token.
- The Worker validates token signature, issuer, audience, subject, expiry, account status, revocation state, and the relevant UID allowlist.
- SPV access requires the registered SPV UID and a valid server Session Lease. The display name is a label, not an authorization credential.
- Employee signup and login work directly. QR is only a shareable application URL; it is not an authentication, attendance, or scoring gate.

## Operational write boundaries

- Protected operational mutations are validated and committed by the server.
- Ledger event IDs are idempotent; balances and point deltas are server-derived.
- Pop Quiz correct answer: +5 points. Incorrect answer: 0 points.
- Audit Individu uses validated per-session aspect deltas and requires a reason for every changed aspect.
- Audit Area remains team-scoped. Do not award team points until team identity and membership are verified.
- SPV appreciation requires reason and evidence metadata.
- Manual point correction and account lifecycle operations are Admin-only.
- Daily and monthly rankings use net points without per-session averaging or normalization.

## Data and deployment safety

- No attendance, check-in, check-out, shift, lateness, or attendance-point workflow is part of the active application or Worker API.
- Existing historical Firebase records are not deleted by source cleanup. Any data migration or deletion is a separate reviewed operation requiring backup and explicit owner approval.
- Automated CI does not prove live Firebase/Cloudflare integration. Verify deployed Worker versions and bindings separately.
- Do not publish Firebase Rules, deploy production Workers, or run destructive data operations without explicit owner approval and the required deployment checks.

## Canonical implementation references

- `docs/SPV-SESSION-AND-WRITE-API.md`
- `docs/PRODUCTION-WORKERS-SETUP.md`
- `workers/spv-auth.mjs`
- `workers/operational-store.mjs`
- `workers/ledger-projector.mjs`
