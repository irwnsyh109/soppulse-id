# SOPPulse SPV Session and Worker Deployment

The v13 browser client uses the SPV Auth Worker for verified role access and the server Session Lease. The Worker URL is configured in Admin Settings → Firebase → SPV Session API URL.

## Production deployment

Use the single production deployment guide: [Production Worker deployment preparation](PRODUCTION-WORKERS-SETUP.md).

The manual GitHub Actions workflow is **Deploy SOPPulse production Workers**. It requires the exact confirmation `DEPLOY SOPPULSE PRODUCTION` and deploys the SPV Auth, Ledger Projector, and daily rollover Workers from their production TOML configurations.

Do not deploy by editing a staging configuration; staging Worker templates and deployment workflows are not maintained in this repository.

## Required authorization state

- SPV UID must be in `SPV_UID_ALLOWLIST` and have `soppulse_spv_uids/{uid} = true` in Firebase RTDB.
- Admin UID must be in `ADMIN_UID_ALLOWLIST` and have `soppulse_admins/{uid} = true` in Firebase RTDB.
- The Firebase Auth UID must match in both the Worker allowlist and RTDB role registry.
- The browser must successfully claim a Session Lease before SPV operational writes are enabled.
- Never use an email address in place of a Firebase Auth UID.

## Session behavior

- `POST /api/spv/session/claim`, `heartbeat`, `check`, and `release` manage one active session per UID.
- Claims increment a fencing generation. A stale browser cannot heartbeat, release, or commit a Ledger event using an older session tuple.
- The lease TTL is five minutes; the client heartbeat interval is 60 seconds.
- A network failure means session ownership is unknown. Privileged writes must fail closed.

## Deployment boundaries

- Worker deployment does not publish Firebase Realtime Database Rules.
- Worker deployment does not run the one-time zero-score migration or alter employee data.
- Firebase Rules publication and destructive data migrations require separate review, backup, and explicit owner approval.
- Automated CI verifies source behavior, not the live Worker version, bindings, secrets, or production Firebase integration.
