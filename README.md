# SOPPulse

SOPPulse is a retail operations prototype. The current v13 candidate is maintained on the `feature/session-lease-ledger-ui-v1` branch.

- **v13 app entrypoint:** `soppulse-v13.html`
- **Prototype handoff, local run instructions, environment gates, and acceptance checklist:** [docs/PROTOTYPE-V13-HANDOFF.md](docs/PROTOTYPE-V13-HANDOFF.md)
- **Worker architecture and setup notes:** [workers/README.md](workers/README.md)
- **SPV session deployment guide:** [docs/SPV-SESSION-DEPLOYMENT.md](docs/SPV-SESSION-DEPLOYMENT.md)
- **Ledger reconciliation (read-only):** [docs/LEDGER-RECONCILIATION.md](docs/LEDGER-RECONCILIATION.md)

## Safety status

The v13 candidate is not a production deployment. PR #6 remains draft. The legacy `index.html` production entrypoint is not replaced by this branch. Do not deploy Workers, publish Firebase Rules, run destructive migrations, or modify production data without a reviewed staging rehearsal and explicit owner approval.
