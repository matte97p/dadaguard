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

## The scan file

`--out` saves the results of the checks and the inventory of the fleet, so that another job can write the report without credentials.

It has real names, resource identifiers and account ids. It has no secret, and of the environment variables only what [the inventory](terraform-plan-impact.md) keeps. Only its owner can read it (`0600`). **Do not publish it**, not even as an artifact of a public repository.

A scan is as old as its `generatedAt`. Nothing keeps a history: whoever wants one keeps the files.

## The other commands

`npm run check`, `discover`, `plan:json` and `plan:impact` do not change.
