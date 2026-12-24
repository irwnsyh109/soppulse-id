# SOPPulse v13 — Prototype handoff

Status: **v13 source merged into `main`; production service integration still requires staging validation**  
Primary entrypoint: `index.html`  
PR: #6 (merged)

## 1. What this package contains

- `index.html`: sole mobile-first v13 application entrypoint.
- `workers/`: SPV authentication/session coordinator, operational store, Ledger projector, and daily rollover Workers.
- `tests/`: unit, route, security-structure, Ledger reconciliation, shell, and responsive browser smoke tests.
- `wrangler*.toml`: Worker configuration templates. The `*.staging.toml` files use distinct staging Worker names and Durable Object namespace; placeholders must be replaced only with dedicated test-environment values.
- `docs/`: architecture, deployment gates, Ledger model, reconciliation, and security notes.

The primary `index.html` entrypoint on `main` is v13. The GitHub Pages build and deployment workflow succeeded for commit `3e2cfc045b05` on 2026-12-16. This confirms the Pages deployment job, not live Firebase or Cloudflare Worker integration.

## 2. Run the v13 UI locally

Requires Node.js 22 for the repository CI checks. A local static server is sufficient for opening the UI:

```sh
python3 -m http.server 4173
```

Open:

```
http://127.0.0.1:4173/index.html
```

The page loads Firebase compat SDKs and other front-end libraries from their public CDN URLs, so an internet connection is needed for those dependencies. Use only a dedicated test Firebase project and test accounts when exercising authenticated features. Do not paste credentials into source files or commit local environment files.

## 3. Run automated checks

Requires Node.js 22. The validation workflow runs the full repository test set; the commands below mirror its automated Node checks and do not require production credentials:

```sh
node tests/ledger-reconciliation.test.mjs
node tests/ledger-projector.test.mjs
node tests/operational-store.test.mjs
node tests/spv-auth.test.mjs
node tests/spv-auth-routes.test.mjs
node tests/quiz-scoring.test.mjs
node tests/spv-client-session.test.mjs
node tests/spv-client-ledger.test.mjs
node tests/spv-session-lease.test.mjs
node tests/ledger-transaction-model.test.mjs
node tests/operational-store-model.test.mjs
node tests/v13-shell.test.mjs
node tests/security-rules.js
node tests/daily-rollover.test.mjs
node tests/staging-config.test.mjs
```

The workflow also performs JavaScript syntax checks for the app and Workers, validates expected feature wiring, and runs the responsive browser smoke test against the primary `index.html` entrypoint. For the browser test, install Playwright and Chromium:

```sh
npm install --no-save playwright
npx playwright install chromium
python3 -m http.server 4173
```

In a second terminal:

```sh
node tests/v13-browser-smoke.mjs
```

The browser smoke test checks landing, employee gate, the shared SPV email/password login modal (name, email, password; no PIN field), JavaScript page errors, and horizontal overflow at 360, 390, 768, and 1280 CSS pixels. It does not sign into Firebase or prove live Worker/RTDB integration.

## 4. Environment and service configuration

### Firebase

- Use a dedicated non-production Firebase project for staging.
- Configure Firebase Authentication providers and test users there.
- Provision separate test UIDs for SPV and Admin; authorization lists use Firebase Authentication UIDs, not email addresses.
- Review the embedded Firebase Rules in the v13 app before applying them. Never publish Rules from an unreviewed branch or as an automatic prototype step.
- Do not run the zero-score reset or any destructive migration against production.

### Cloudflare Workers

The repository has separate configurations:
- `wrangler.spv-auth.toml` — SPV identity/session and operational API.
- `wrangler.ledger-projector.toml` — durable Ledger outbox projection.
- `wrangler.toml` — daily rollover.

The TOML files contain placeholders and are not ready to deploy unchanged. Use only `wrangler.spv-auth.staging.toml` and `wrangler.ledger-projector.staging.toml` for staging; these have distinct Worker names and Durable Object namespace. Replace the Firebase project/database and staging app-origin placeholders, provision staging-only UIDs, and configure required Worker variables and encrypted secrets as documented in `docs/SPV-SESSION-DEPLOYMENT.md`. The staging templates are checked by `tests/staging-config.test.mjs` in CI. Do not use the existing default deployment workflow for staging.

Keep service-account JSON, API tokens, and private keys in encrypted Worker secrets or an approved secret manager. Never put them in Git, HTML, chat, or screenshots. Use dedicated least-privilege credentials per Worker; do not reuse the daily-rollover service account for the Ledger projector.

**Deployment is intentionally not part of this prototype handoff.** No Worker, Firebase Rules, Firebase data migration, or production service is deployed by the commits in this branch.

## 5. Known staging gates / limitations

These are material gates, not cosmetic TODOs:

1. Live Firebase + Cloudflare staging integration has not been established by repository CI. Automated mocks do not prove real credentials, Rules, network behavior, or Worker bindings.
2. The Ledger projector/outbox and SPV session Worker must be deployed and tested together in a disposable staging environment before treating the server Ledger as a live score source.
3. Audit Area / team attribution must remain disabled for point posting until a verified team membership source exists. Do not infer a team from an employee's division or award team findings to one employee.
4. The active Individual Audit baseline and all new point outcomes must follow the v13 server-owned Ledger contract. Do not reintroduce legacy client-side scoring.
5. The one-time zero-score reset is destructive. Require a full RTDB export, review, dedicated staging rehearsal, and explicit owner approval before any production use.
6. The public repository has one application entrypoint: `index.html` (v13). Confirm GitHub Pages publication separately; a merged source commit is not proof of a completed Pages deployment.
7. CSV/export, role-specific navigation, reports, and all device layouts have not been accepted with real test accounts and representative data. QR is only a shareable application URL; there is no QR attendance workflow.

## 6. Deferred manual acceptance checklist

Manual UAT is intentionally deferred in the current engineering sequence. This checklist is retained as a future pre-release reference only; it is not a task being run in this phase and its unchecked items must not be described as passed.

### Access and identity
- [ ] New employee can register using a test account.
- [ ] Admin can review and approve/reject registration.
- [ ] Approved employee can sign in; pending/rejected/disabled states show clear messages.
- [ ] SPV login works with a provisioned test UID and configured session API.
- [ ] A second SPV login for the same UID fences the previous session; stale device cannot commit privileged changes.
- [ ] Guest access remains read-only.

### Operational workflows
- [ ] Guest QR/link opens the public app URL and never creates attendance, check-in, or scoring records.
- [ ] Employee can sign up and sign in directly without scanning a QR; pending, rejected, disabled, and approved states are clear.
- [ ] Admin can review signup requests and approve/reject accounts; employee lifecycle actions remain Admin-only.
- [ ] SPV can open all divisions, run Individual Audit, provide a reason for each changed aspect, and see a saved history entry.
- [ ] Pop Quiz accepts one daily quiz workflow; correct answers award +5 and incorrect answers award 0, with no deduction.
- [ ] Area Audit and Area Improvement preserve their history; do not post team points until verified team attribution is configured.
- [ ] Employee can view their own score and assessment history; guest leaderboard remains read-only.
- [ ] SPV/Admin reports, monthly views, and CSV exports reconcile with the accepted test dataset.
- [ ] Inbox, employee requests, announcements, and approval decisions work and respect role access.

### Device and reliability
- [ ] Repeat critical flows at 360/390 px, tablet, and desktop widths.
- [ ] No horizontal page overflow or blocked touch targets.
- [ ] Refresh/reconnect restores committed history and retries pending events without duplicate points.
- [ ] Browser console has no uncaught page errors during the tested flows.
- [ ] No test action modifies production Firebase data.

## 7. Release gate

Manual acceptance remains a separate pre-release decision and is not being performed in the current engineering phase. Do not describe unchecked items as passed. Production readiness still requires live staging evidence, security review, backup/restore rehearsal, and explicit approval.

**Do not publish Firebase Rules, deploy Workers, run the score reset, or change production data merely because source CI is green.**
