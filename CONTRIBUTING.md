# Contributing to Dadaguard

Thanks for considering a contribution. Dadaguard is a small, deliberately scoped
project — please read the non-negotiable principles below before opening a PR.

## Local setup

```bash
cp services.example.yaml services.yaml   # what to monitor + your accounts
npm install
npm run dev                              # server + Vite, → http://localhost:5173
```

AWS auth in local dev: SSO/CLI profile (the `profile:` field per account in
`services.yaml`). Cross-account uses `roleArn` (AssumeRole). Everything is
read-only — see [SECURITY.md](SECURITY.md).

## Project layout

- `server/` — Express. When fleet status is recomputed, configuration is loaded
  and checks run in parallel. `GET /api/status` may serve the bounded in-memory
  status cache while a refresh runs in the background; see `server/statusCache.js`.
  - `server/checks/` — **one file per signal**. Each module exports
    `{ key, run(service, ctx) }`; `run()` returns a result
    (`{ key, status, ... }`) or `null` when it emits no row. The meaning of
    omission is check-specific: it can mean not applicable or a sparse signal
    has no current finding. An attempted check that cannot verify its signal
    must return `unknown`, not `null`. Signals are wired in `server/status.js`
    (the `CHECKS` array); see the [check-result RFC](docs/rfcs/0001-check-result-contract.md).
  - `server/i18n.js` — dynamic summary strings (interpolated), translated
    server-side and returned already localized via `/api/status?lang=`.
- `web/` — React + Ant Design. One card per service; the traffic light is the
  worst check. Static UI strings live in `web/i18n.jsx`.
- `test/` — `node --test` (built-in runner, no extra dependency).

## Non-negotiable principles

These define the product. A PR that breaks one of them won't be merged.

- **Read-only on the infra.** Dadaguard never creates, modifies, or destroys
  anything in AWS. Only `Describe*` / `Get*` / `List*`-style calls. Infra changes
  go through Terraform, not through this tool.
- **No LLM.** 100% deterministic and rule-based. The topology engine does infer
  relationships from environment variables, IAM policies, event mappings, load
  balancers and security groups: those edges are inferred evidence, not proof of
  runtime traffic, and must never be described as verified dependencies. There are
  no LLM calls and there is no external AI model, so there is no model
  dependency. Keeps it free, fast, and predictable.
- **No persistent Dadaguard result store.** No database or durable result history is
  required. The server does use bounded, process-local in-memory caches (including
  stale-while-revalidate for fleet status, discovery and Terraform state) to avoid
  repeating expensive AWS reads and hitting API quotas. These caches are ephemeral
  and disappear on restart; they are not a durable source of truth.
- **Configuration freshness.** `services.yaml` (or the cloud-provided config) is
  re-read when fleet status is recomputed. An HTTP response may be served from the
  status cache; see `server/statusCache.js` and the generated timestamp in the
  status payload for the actual observation age.

## Adding a check

[Writing a check](docs/writing-a-check.md) goes through it with a complete example.
`npm test` names each place that is still missing.

The rules that matter most:

- `unknown` when the check could not establish the result. Never `up`, and never a
  missing row.
- Only reads from AWS, and it never throws.
- Each text in Italian and English.

## Adding a new connector / account type

Account-level auth (profile, `roleArn`, `externalId`, `region`) is resolved in
`server/status.js` and passed to each check via `ctx`. New connectors should
follow the same read-only credential flow and never require `kms:Decrypt` —
secrets are read **by name only**.

## Tests & PRs

- Run the tests with `npm test` (`node --test`). Add tests for any pure,
  AWS-independent logic you touch — don't write tests that call AWS.
- PRs must pass **build** (`npm run build`) and **tests** (`npm test`).
- **The repository is public: no real names.** Accounts, services, hosts, tickets and
  numbers in code, tests, commits and screenshots must be made up. Use `acme` and
  `example.com`.
- `docs/check-contract.md`, `docs/permissions.md` and `deploy/policies/` are generated:
  run `npm run docs:checks` and `npm run docs:permissions` instead of editing them.
- Keep the tone of docs and code dry and factual. Match the existing style.
- For changes to shared contracts, architecture, security/privacy or compatibility, follow the [public RFC process](docs/rfcs/README.md) and use its template. Routine fixes do not need an RFC.
