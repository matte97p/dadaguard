# Command line

One command, `dadaguard`, on top of the engine of the dashboard. It reads AWS with the same read-only permissions, and it never writes. The design is in [RFC 0002](rfcs/0002-command-line.md).

```bash
npm run -s dadaguard -- scan                    # from a clone (-s: no npm header on stdout)
docker compose exec -T dadaguard node server/cli/index.js scan   # from the image
```

| Code | Meaning |
| --- | --- |
| 0 | done, no threshold crossed |
| 1 | done, a threshold was crossed |
| 2 | could not run: wrong option, unreadable file, no credentials, no service found |

stdout has only the result. Logs and progress go to stderr.

## `scan`

Runs every check on the fleet, like the dashboard.

```bash
npm run -s dadaguard -- scan --fail-on degraded
npm run -s dadaguard -- scan --out scan.json
```

| Option | What it does |
| --- | --- |
| `--service <text>` | Only the services whose name contains the text. Not with `--out` |
| `--fail-on <level>` | `none`, `down` (default), `degraded` or `unknown`. Each level also fails on everything worse |
| `--lang <code>` | Language of the texts of the checks: `en` (default) or `it` |
| `--json` | The result as JSON |
| `--out <file>` | Also reads the dependencies, and saves everything to a file |

After the table it says what could not be listed or read, and why. That is not the same as healthy: with `--fail-on unknown` it crosses the threshold.

## `inspect`

Shows one service: every check with its reason, what it depends on, who depends on it, and what could not be read.

```bash
npm run -s dadaguard -- inspect api --account production
npm run -s dadaguard -- inspect api --from scan.json      # no AWS call, no credentials
```

| Option | What it does |
| --- | --- |
| `<service>` | The exact name, or the identifier of the resource. With more than one match it exits with 2 and lists them |
| `--account <key>` | The account, when a name repeats |
| `--from <file>` | Reads a scan file and does not call AWS |
| `--lang <code>` | Language of the texts of the checks. Not with `--from`: a scan keeps its own |
| `--json` | The result as JSON |

Each dependency says how it is known:

| Word | Meaning |
| --- | --- |
| `configured` | AWS says it: a target group, an event source, a state machine, the listener of an address the service names |
| `declared` | Someone wrote it in `dependsOn` |
| `inferred` | A name in an environment variable, or a security group that lets the other in: possible, not proven |

A chain is as good as its weakest step. `no known dependents` alone means that everything was read. Otherwise the line says that something is missing. In the JSON, `dependents` is `null` when the dependencies could not be read at all.

## `report`

Writes a saved scan for people, with the impact of a Terraform plan if there is one. It never calls AWS, so the job that comments on a pull request needs no credentials.

```bash
npm run -s dadaguard -- report --from scan.json
npm run -s dadaguard -- report --from scan.json --plan plan.json --format md --fail-on-plan destroy
```

| Option | What it does |
| --- | --- |
| `--from <file>` | The scan file. Needed |
| `--plan <file>` | The output of `terraform show -json`, or `-` for stdin. The impact is the one of [`plan:impact`](terraform-plan-impact.md) |
| `--account <key>` | The account of the plan, when names repeat |
| `--fail-on <level>` | As in `scan`, but the default is `none`: a service that was already down does not block a plan |
| `--fail-on-plan <level>` | `none` (default) or `destroy`: exits with 1 if the plan destroys a monitored service, or acts on it in a way the parser does not know. A replaced service does not count |
| `--format <format>` | `text` (default), `md` or `json` |

- It always says when the scan was taken.
- It lists the services that are down, degraded or unknown, and those with a check that could not be verified. Those the plan touches come first.
- In Markdown every name is in a code span, so it cannot add a link or a mention. Long lists are cut to fit in a comment, and say so: `text` and `json` have everything.
- **Do not post a report on a public repository**: it has the real names of your infrastructure.
- The [GitHub Action](github-action.md) runs this command on a pull request, and refuses to do it on a public repository.

A destroyed resource can look like nobody monitors it when a part of the fleet was not listed. The report says so, and `--fail-on unknown` turns it into a failure.

## The scan file

`--out` saves the results of the checks and the inventory of the fleet, so that another job can write the report without credentials.

It has real names, resource identifiers and account ids. It has no secret, and of the environment variables only what [the inventory](terraform-plan-impact.md) keeps. Only its owner can read it (`0600`). **Do not publish it**, not even as an artifact of a public repository.

A scan is as old as its `generatedAt`. Nothing keeps a history: whoever wants one keeps the files.

## The other commands

`npm run check`, `discover`, `plan:json` and `plan:impact` do not change.
