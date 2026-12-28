# RFC 0003: A GitHub Action for the report

- **Status:** Accepted
- **Issue:** [#421](https://github.com/matte97p/dadaguard/issues/421)
- **Decision sought:** Agree on what the action reads, where it writes and when it refuses.

## Summary

An action in this repository that runs `dadaguard report` on a saved scan, with a Terraform plan if there is one. It writes the result in the summary of the job and, on request, in one comment on the pull request that it keeps up to date. It never calls AWS, and it never writes on a public repository.

## Motivation

The moment to know that a plan takes down a service others depend on is the review of the pull request. The report exists since [RFC 0002](0002-command-line.md), but each user would have to write the same glue around it, and one mistake there publishes the names of an infrastructure.

## Goals

- One step in a workflow, with no AWS credentials.
- One comment for each plan, updated and not repeated.
- No way to publish the report by mistake.

## Non-goals

- Running the scan. It needs credentials, and it belongs to a separate job that the user controls.
- Running Terraform.
- A listing on the GitHub Marketplace. It can come later.
- Other platforms. Any of them can run `dadaguard report --format md`.

## Current behavior

`report` reads two files, writes text, Markdown or JSON, and exits with 0, 1 or 2. It loads no AWS SDK and no other dependency. In Markdown every name is in a code span, and the length fits in a comment.

## Proposed design

`action.yml` is in the root of the repository, so a workflow uses `matte97p/dadaguard@<tag or commit>`. It is a JavaScript action: the runner starts one file, with no install step and no shell.

| Input | Default | Meaning |
| --- | --- | --- |
| `scan` | needed | The file written by `dadaguard scan --out` |
| `plan` | none | The output of `terraform show -json` |
| `account` | none | As `--account` |
| `fail-on`, `fail-on-plan` | `none` | As in `report` |
| `comment` | `false` | Also write a comment on the pull request |
| `key` | `default` | Tells apart the comments of two plans on the same pull request |
| `token` | the token of the job | Reads the visibility, writes the comment |

Outputs: `crossed` and `comment-url`.

- **Public repository:** the action asks GitHub for the visibility at each run and writes only if it is private or internal. If GitHub does not answer, it does not write. There is no option to skip this.
- **Comment:** it looks for a comment that starts with its own marker and that the same identity wrote. Otherwise it adds one. The comment names the commit it is about.
- **Comment not written:** a warning, not a failure. The summary already has the report, and the threshold decides the result of the job.
- **Exit code:** the one of `report`. The report is written before the job fails.

## Compatibility and migration

- Existing consumers and integrations affected: none.
- Additive or breaking: additive.
- Versions: the tags of the releases. There is no moving tag such as `v1` for now.

## Security, privacy and operations

- **AWS permissions:** none.
- **Sensitive data:** a scan has real names and account ids, and a plan can hold secrets in clear. The action copies neither. The documentation says to run it in the job that made the plan, instead of passing the plan between jobs.
- **Log:** no name of a service, not even in an error.
- **Untrusted text:** names are in code spans, inputs never reach a shell, and an error message cannot start a command of the runner.
- **Network:** only the GraphQL API of GitHub, with the token of the job.

## Testing and validation

- A fake GitHub: private, internal, public, unknown and failing.
- The comment: new, updated, on the second page, and one with the same marker written by somebody else.
- The action started from a plain copy of the repository, with nothing installed.
- One run on GitHub.

## Alternatives considered

- **A Docker action.** It would pull the whole image, with the AWS SDK, to render two files.
- **A composite action with `npm ci`.** Slower, and it would run the install scripts of the dependencies next to the token.
- **An option to write on a public repository.** Someone with invented data could want it, but one wrong copy of a workflow would publish an infrastructure. The command line is there for that case.
- **Trusting the visibility in the event.** It is a copy: running an old job again, after the repository became public, would still say private.

## Open questions

- Should there be a moving tag for the major version, once the inputs are stable?
- Should the action refuse a scan older than a limit, together with the same question in RFC 0002?

## Decision

- **Outcome:** Accepted
- **Date:** 2026-12-28
- **Rationale:** it adds one thin layer on a contract that already exists, it needs no credentials, and the only dangerous case, a public repository, is refused.
- **Follow-up issues/PRs:** [#421](https://github.com/matte97p/dadaguard/issues/421)
