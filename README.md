# SOPPulse v13 — Retail Operations

SOPPulse is a mobile-first retail operations prototype.

- **Primary app entrypoint:** `index.html` (SOPPulse v13)
- **Public URL:** https://irwnsyh109.github.io/soppulse-id/
- **Prototype handoff and release gates:** [docs/PROTOTYPE-V13-HANDOFF.md](docs/PROTOTYPE-V13-HANDOFF.md)
- **Worker architecture:** [workers/README.md](workers/README.md)
- **Production Worker deployment:** [docs/PRODUCTION-WORKERS-SETUP.md](docs/PRODUCTION-WORKERS-SETUP.md)
- **Ledger reconciliation (read-only):** [docs/LEDGER-RECONCILIATION.md](docs/LEDGER-RECONCILIATION.md)

## Release and data safety

The v13 app entrypoint has been merged into `main`. A source merge does not by itself prove that GitHub Pages has published the latest commit or that production Firebase and Cloudflare services are compatible.

No production Firebase data reset or migration is part of this cleanup. Preserve existing users, scores, audit history, requests, reports, and all historical records. The active app has no attendance workflow; legacy Firebase data remains untouched. Do not run the zero-score reset, publish Firebase Rules, deploy Workers, or alter production data without a production preflight, secure backup, and explicit owner approval.

The browser smoke test must run against the checked-out app entrypoint locally; it must not wait for a deployment marker from an unrelated historical build.
