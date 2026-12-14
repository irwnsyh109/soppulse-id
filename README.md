# SOPPulse v13 — Retail Operations

SOPPulse is a mobile-first retail operations prototype.

- **Primary app entrypoint:** `index.html` (SOPPulse v13)
- **Public URL:** https://irwnsyh109.github.io/soppulse-id/
- **Previous v14.1 snapshot:** `legacy-v14.1.html`
- **v13 source snapshot:** `soppulse-v13.html`
- **Prototype handoff and release gates:** [docs/PROTOTYPE-V13-HANDOFF.md](docs/PROTOTYPE-V13-HANDOFF.md)
- **Worker architecture:** [workers/README.md](workers/README.md)
- **SPV session deployment guide:** [docs/SPV-SESSION-DEPLOYMENT.md](docs/SPV-SESSION-DEPLOYMENT.md)
- **Ledger reconciliation (read-only):** [docs/LEDGER-RECONCILIATION.md](docs/LEDGER-RECONCILIATION.md)

## Release and data safety

The v13 app entrypoint has been merged into `main`. A source merge does not by itself prove that GitHub Pages has published the latest commit or that production Firebase and Cloudflare services are compatible.

No production Firebase data reset or migration is part of this merge. Preserve existing users, attendance, scores, audit history, requests, and reports. Do not run the zero-score reset, publish Firebase Rules, deploy Workers, or alter production data without a reviewed staging rehearsal, backup, and explicit owner approval.

The browser smoke test must run against the checked-out app entrypoint locally; it must not wait for a deployment marker from an unrelated historical build.
