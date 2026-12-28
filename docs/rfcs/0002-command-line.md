# RFC 0002: One command line for scan, inspect and report

- **Status:** Accepted
- **Issue:** [#409](https://github.com/matte97p/dadaguard/issues/409)
- **Decision sought:** Agree on the commands, the exit codes and the scan file before writing code.

## Summary

One command, `dadaguard`, with three verbs on top of the current engine. `scan` runs the checks on the fleet and can save the result to a file. `inspect` shows one service. `report` renders a saved scan, with the impact of a Terraform plan if there is one, and never calls AWS. The current commands do not change.

## Motivation

The command line grew one script at a time. Today:

- no command shows a single service with its checks, what it depends on and who depends on it;
- the health of the fleet and the impact of a plan are two outputs with nothing in common, so a pipeline cannot put them in one comment;
- a pipeline without AWS credentials can read an inventory, but not the result of the checks;
- the scripts are not in the Docker image, so whoever runs only the image has no command line.

A GitHub Action needs one stable output to read. Without this step it would depend on the text of two scripts.

## Goals

- One entry point, with the same options and the same exit codes for every verb.
- A file that separates who reads AWS from who writes the report.
- What could not be read is visible in every output.
- The command works from a clone and from the Docker image.

## Non-goals

- Replacing or deprecating `check`, `discover`, `plan:json` and `plan:impact`.
- New checks, or a different way to compute the status.
- Writing to AWS, running Terraform, calling an LLM.
- Publishing a package on npm.
- Keeping a history of scans. A scan is a file, and whoever wants a history keeps the files.

## Current behavior

| Command | Reads | Exit code |
| --- | --- | --- |
| `check` | AWS | 0, 1 over the `--fail-on` threshold, 2 could not run |
| `plan:impact` | a plan, and AWS or an inventory | 0 analyzed, 2 could not be analyzed |
| `plan:json` | a plan | 0 analyzed, 2 could not be analyzed |
| `discover` | AWS | 0 done, 1 no profile given; it prints the services it finds and is not a gate |

- `check` runs the same function as the dashboard, `getStatus()` in `server/status.js`. The thresholds are in `server/cliPolicy.js`.
- `check` does not say when a part of the fleet could not be listed, although `getStatus()` returns it (`discoveryProblems`).
- `plan:impact` exits with 0 even when the plan destroys a monitored service: the decision is left to the reader.
- `plan:impact --export-inventory` writes names, identifiers and dependencies, without the result of the checks.

## Proposed design

```
dadaguard scan    [--service <text>] [--fail-on <level>] [--lang <code>] [--json] [--out <file>]
dadaguard inspect <service> [--account <key>] [--from <file>] [--lang <code>] [--json]
dadaguard report  --from <file> [--plan <file | ->] [--account <key>]
                  [--fail-on <level>] [--fail-on-plan <level>] [--format text|md|json]
```

### `scan`

Runs every check on the fleet, as `check` does, and prints a table or JSON.

- `--out` also reads the dependencies and saves everything to a file. It takes longer, so it happens only on request.
- `--service` filters as `check` does. It cannot be used with `--out`: a file with a part of the fleet would look like the whole fleet to whoever reads it.
- What could not be listed or read is printed after the table, with the reason.

### `inspect`

Shows one service: every check with its reason, what it depends on, who depends on it, and what could not be read. Each dependency has its provenance (`configured`, `declared` or `inferred`), with the same words as `plan:impact`.

- The name must match exactly. If two accounts have a service with that name, it exits with 2 and lists the candidates: `--account` picks one.
- With `--from` it reads a saved scan and does not call AWS.
- "No known dependents" is printed only when everything was read. Otherwise it says that the list may be incomplete.

### `report`

Renders a saved scan as text, Markdown or JSON. It never calls AWS and needs no credentials.

- With `--plan` it adds the impact of a Terraform plan, computed by the same code as `plan:impact`. `--account` is the account of the plan, when names repeat.
- It always prints when the scan was taken.
- In Markdown, names that come from AWS or from the plan are escaped: a resource name must not be able to add a link or a mention to a comment.

### Exit codes and streams

| Code | Meaning |
| --- | --- |
| 0 | done, no threshold crossed |
| 1 | done, a threshold was crossed |
| 2 | could not run: wrong option, unreadable file, no credentials |

- stdout has only the result. Logs and progress go to stderr, with every format.
- An unknown option exits with 2, before any AWS call.
- The output is complete before the process ends, on a pipe too.

`--fail-on` has the levels of `check`: `none`, `down`, `degraded`, `unknown`. Each level also fails on everything worse.

- The default is `down` for `scan`, as for `check`, and `none` for `report`. A service that was already down must not block a plan that does not touch it, unless whoever writes the pipeline asks for it.
- With `unknown`, anything that could not be listed or read crosses the threshold too. "Not read" is not "healthy".

`--fail-on-plan` has two levels:

- `none`, the default: destroying a service can be the purpose of the plan;
- `destroy`: exits with 1 if the plan destroys a monitored service, or acts on it in a way the parser does not know.

A destroyed resource can look like it is not monitored when a part of the fleet was not listed. The report says so, and `--fail-on unknown` turns it into a failure.

### The scan file

Conceptual example, with made-up names:

```json
{
  "kind": "dadaguard-scan",
  "version": 1,
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "mode": "live",
  "lang": "en",
  "status": { "services": [{ "name": "api", "account": "staging", "overall": "up", "checks": {} }] },
  "inventory": { "version": 1, "services": [], "edges": [], "unread": [] }
}
```

- `status.services` has the same shape as in `check --json`, and the results follow [the check contract](../check-contract.md).
- `inventory` is the inventory that `plan:impact` already exports, with its own version.
- The texts of the checks are in the language of the scan. `report` does not translate them.
- A reader refuses a `kind` or a `version` it does not know, with exit code 2. New optional fields do not change the version.

### Where the code goes

In `server/cli/`, with a `bin` entry in `package.json`. The Docker image already copies `server`, so the same command works there with no change to the image:

```bash
node server/cli/index.js scan
```

The verbs call the functions behind the dashboard and the current scripts. No status and no dependency is computed a second time.

### Language

Messages, labels and errors are in English. `--lang` changes the texts of the checks, as in `check` today.

## Compatibility and migration

- **Existing consumers:** none affected. `check`, `discover`, `plan:json` and `plan:impact` keep options, output and exit codes. Dashboard, API and Prometheus metrics do not change.
- **Additive or breaking:** additive.
- **Migration:** none needed. Tests fix the output of the current commands before any code is shared with the new ones.

## Security, privacy and operations

- **AWS permissions:** the ones of the current read-only policy. `report`, and `inspect --from`, use none.
- **Sensitive data:** the scan file has real names, identifiers and account ids. It has no environment value and no secret, as the check contract and the inventory already require. It is internal data all the same: it is written with mode `0600`, and the guide says not to publish it.
- **Public repositories:** a report has the same names. It must not be posted as a comment on a public repository.
- **Plan values:** never printed, as in `plan:impact`. An error about a broken plan does not quote its content.
- **Persistence, telemetry, network:** nothing is saved without `--out`, nothing is sent anywhere, and only AWS and the health URLs already configured are called.
- **Failure modes:** a check that could not run is `unknown`. A dependency that could not be read is in `unread`. If the topology cannot be read at all, dependents are "unknown" and never zero.

## Testing and validation

- Options and exit codes of each verb, wrong options included.
- `--json` output that parses, with logs only on stderr, and longer than 64 KB through a pipe.
- A scan saved and read back gives the same `inspect` and the same `report`.
- `report` with no credentials and with AWS calls forbidden.
- Files with an unknown kind or version, or cut in half.
- `unread` not empty: visible in each format, and failing with `--fail-on unknown`.
- Markdown with names that contain links, mentions, pipes and backticks.
- The output of the current commands, before and after.
- On a real fleet: `scan` against `check`, and `report --plan` against `plan:impact`.

## Delivery

One pull request for each step, after this RFC: `scan` with the file, then `inspect`, then `report`. The GitHub Action is a separate proposal and reads only `report`.

## Alternatives considered

- **Add options to the current scripts.** Less code, but `check` would have to learn about dependencies and plans, and two commands would still write two reports.
- **Replace the current scripts.** Cleaner, but it breaks the pipelines that use them for no gain to their owners.
- **`report` that reads AWS by itself.** One step less, but the job that comments on a pull request would need credentials. With a file, only the scan needs them.
- **Exit with 1 by default when a plan destroys a service.** Safer at first sight, but removing a service on purpose would always need an extra option, and people would learn to ignore the failure.
- **A command-line library.** The options are few, and the current parsers are short. One dependency less to update.

## Open questions

- Should `--fail-on-plan` have a `replace` level, for services that go away before the new one exists?
- Should `report` refuse a scan older than a limit chosen by the caller?

## Decision

- **Outcome:** Accepted
- **Date:** 2026-12-28
- **Rationale:** the design is additive, it reuses the engine as it is, and it gives the GitHub Action one stable output to read. The two open questions do not block it: both would add an option, without changing the ones described here.
- **Follow-up issues/PRs:** [#409](https://github.com/matte97p/dadaguard/issues/409)
