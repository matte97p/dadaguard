# Terraform plan JSON analysis

Dadaguard can summarize a Terraform plan JSON document locally, without running Terraform and without AWS credentials.

## Generate and inspect a plan

Create a plan with your normal Terraform workflow, then export its JSON representation:

```bash
terraform plan -out=tfplan
terraform show -json tfplan > plan.json
npm run plan:json -- plan.json
```

You can also stream the JSON directly:

```bash
terraform show -json tfplan | npm run plan:json -- -
```

The command prints a machine-readable JSON report with:
- resource address, type, provider and mode;
- action classification: create, update, delete, replace, read, forget, no-op or unknown;
- changed attribute paths, not attribute values;
- replace paths when Terraform provides them;
- per-action counts.

Nested object paths use dot notation. Arrays are reported at the containing attribute path to avoid unstable element-level diffs. Sensitive and unknown subtrees are collapsed to their attribute path. At most 100 changed paths are emitted per resource; the report marks truncated lists.

## Security

Terraform plan JSON is sensitive input. It can contain passwords, tokens, user data, policy documents and other values, including values that are not marked sensitive by Terraform.

Dadaguard's report intentionally excludes `before`, `after`, `planned_values` and raw attribute values. That does **not** make the input file safe to commit or share:
- keep `tfplan` and `plan.json` out of source control;
- store them only in a protected CI workspace;
- review resource addresses before sharing a report, because names can reveal internal architecture.

This command reads a local file or stdin. It does not make AWS calls, invoke Terraform/Terragrunt, write infrastructure, upload data, or persist a report.

## Current limitations

This is the parsing foundation for the planned Terraform impact analysis. It does not yet:
- map Terraform addresses to discovered Dadaguard services;
- calculate dependency blast radius;
- assign an operational risk score;
- predict runtime outcomes.

Do not interpret the action summary as a deployment safety verdict. Those capabilities require a separate, evidence-based mapping to Dadaguard's topology and must distinguish inferred edges from verified dependencies.
