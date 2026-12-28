# GitHub Action

Which services a Terraform plan touches, what it takes down and who depends on it, in the pull request where the plan is reviewed. The action runs [`dadaguard report`](cli.md#report) on two files. It never calls AWS, and it needs no credentials.

**It works only on private and internal repositories.** The report has the real names of your infrastructure, and on a public repository job summaries and comments are public. There the action stops before writing, and no option changes that. The design is in [RFC 0003](rfcs/0003-github-action.md).

## 1. Save a scan

A scan needs AWS credentials, with the [read-only permissions](permissions.md). Keep it in a workflow of its own, on a schedule:

```yaml
name: dadaguard-scan
on:
  schedule: [{ cron: '0 5 * * *' }]
  workflow_dispatch: {}
permissions:
  contents: read
  id-token: write
jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ vars.DADAGUARD_ROLE_ARN }}
          aws-region: ${{ vars.AWS_REGION }}
      - name: Scan
        run: |
          mkdir out
          docker run --rm --user "$(id -u):$(id -g)" \
            -v "$PWD/services.yaml:/app/services.yaml:ro" -v "$PWD/out:/out" \
            -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_SESSION_TOKEN -e AWS_REGION \
            ghcr.io/matte97p/dadaguard:latest \
            node server/cli/index.js scan --out /out/scan.json --fail-on none
      - uses: actions/upload-artifact@v4
        with:
          name: dadaguard-scan
          path: out/scan.json
          retention-days: 7
```

- `--fail-on none` matters: with the default, a service that is down fails the step, and the scan is not saved.
- `--user` matters too: only its owner can read the scan.
- `services.yaml` must not use `profile`, which exists only on your computer: use `roleArn`, or no credentials at all to use those of the job.
- Whoever can read the repository can read the artifact and the log.

## 2. Report on the plan

```yaml
name: terraform-plan
on: pull_request
permissions:
  contents: read
  actions: read          # to download the scan
  pull-requests: write   # only for `comment: true`
  id-token: write
jobs:
  plan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: hashicorp/setup-terraform@v3
        with:
          terraform_wrapper: false   # the wrapper adds lines to the output of `terraform show`
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ vars.PLAN_ROLE_ARN }}
          aws-region: ${{ vars.AWS_REGION }}
      - name: Plan
        run: |
          terraform init -input=false
          terraform plan -input=false -out=tfplan
          terraform show -json tfplan > plan.json
      - name: Last scan
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          id=$(gh run list --workflow dadaguard-scan --status success --limit 1 --json databaseId --jq '.[0].databaseId')
          gh run download "$id" --name dadaguard-scan
      - uses: matte97p/dadaguard@<tag or commit>
        with:
          scan: scan.json
          plan: plan.json
          account: production
          fail-on-plan: destroy
          comment: true
```

**`plan.json` can hold passwords in clear.** Run the action in the job that made it. Do not upload it as an artifact.

Use a commit, or a tag of [a release](https://github.com/matte97p/dadaguard/releases) that has `action.yml`.

## Inputs

| Input | Default | What it does |
| --- | --- | --- |
| `scan` | needed | The file written by `dadaguard scan --out` |
| `plan` | none | The output of `terraform show -json`. Without it the report has only the state of the fleet |
| `account` | none | The account of the plan, as in `services.yaml`, when names repeat |
| `fail-on` | `none` | Fails when a service is at least this bad: `down`, `degraded` or `unknown` |
| `fail-on-plan` | `none` | With `destroy`, fails when the plan destroys a monitored service |
| `comment` | `false` | With `true`, also writes a comment on the pull request |
| `key` | `default` | With more plans on one pull request, a different key for each: each one keeps its comment |
| `token` | the token of the job | Reads the visibility of the repository, and writes the comment |

| Output | What it is |
| --- | --- |
| `crossed` | `true` if a threshold was crossed |
| `comment-url` | The address of the comment, if there is one |

## What to know

- The report is always in the summary of the job, also when a threshold fails it.
- There is one comment for each `key`, and each run updates it. It names the commit it is about: if a later run stops before writing, the comment is still the old one.
- If the comment cannot be written, for example on a pull request from a fork, the job gets a warning and goes on.
- The report is as old as the scan, and says when that was. A service created after it looks like nobody monitors it.
- `no known dependents` is not a proof: [what the impact can and cannot say](terraform-plan-impact.md).
- It needs a runner with Node.js 24: those of GitHub have it, a self-hosted one must be recent.
- Without GitHub, `dadaguard report --format md` writes the same text.
