# Security

## Security posture

Dadaguard is designed to be safe to point at production infrastructure.

- **Read-only by design.** Dadaguard performs no write actions on AWS. It only
  reads state (`Describe*` / `Get*` / `List*`-style calls). It cannot create,
  modify, or destroy resources. Infra changes happen exclusively through
  Terraform, never through this tool.
- **Secrets are read by name only.** When checking that the secrets a service
  uses exist (SSM / Doppler), Dadaguard reads their **names**, never their
  values. The example read-only IAM role grants **no `kms:Decrypt`** — secret
  values stay inaccessible to Dadaguard. See
  [`deploy/dadaguard-readonly-role.example.tf`](deploy/dadaguard-readonly-role.example.tf).
  [`docs/permissions.md`](docs/permissions.md) lists every permission, why it is
  there, and which ones can show sensitive data.
- **No credentials in the repo.** AWS access comes from the instance role
  (EC2/ECS), local AWS profiles (`~/.aws`), or environment variables — never
  committed. Cross-account access uses `roleArn` (AssumeRole) with an optional
  `externalId`.
- **`services.yaml` is gitignored.** Your real configuration (accounts, ARNs,
  endpoints) never enters the repo or the Docker image; only
  `services.example.yaml` is tracked. The image is built without it; mount it at
  runtime.
- **No LLM, no telemetry, no persistence.** Deterministic checks, zero stored
  state, no data sent to third parties.

## Recommended deployment hardening

- Grant Dadaguard a dedicated, least-privilege read-only IAM role per account.
- Keep the dashboard behind authentication (e.g. Cloudflare Access / Zero Trust);
  it exposes no public endpoints of its own by design.

## Reporting a vulnerability

If you find a security issue, please report it privately rather than opening a
public issue or discussion.

1. If GitHub private vulnerability reporting is enabled for this repository,
   use **Security → Advisories → Report a vulnerability** on the repository page.
2. If that option is unavailable, contact the maintainer through the
   [maintainer's GitHub profile](https://github.com/matte97p) and ask for a
   private disclosure channel. Do not include exploit details, credentials, or
   sensitive infrastructure data in a public issue.

Please include the affected version/commit and a concise description once a
private channel has been established. We do not commit to a specific response
SLA; reports are handled on a best-effort basis.
