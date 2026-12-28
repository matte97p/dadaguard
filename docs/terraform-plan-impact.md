# Terraform plan impact

Answers one question before an apply: **which monitored services does this plan touch, and who depends on them?**

```bash
terraform plan -out=tfplan
terraform show -json tfplan > plan.json
npm run plan:impact -- plan.json
```

```text
✗ production::main-db (rds): REPLACED, removed before the new one exists
    replace module.data.aws_db_instance.main: storage_encrypted
    2 services may depend on it: 1 directly; 2 inferred:
      production::api  inferred (env+net)
      production::acme-public  inferred (env+net > lb), 2 steps through production::api
```

It does not run Terraform, does not write to AWS, and prints no value from the plan: only addresses, attribute paths and the names of your services.

## Options

| Option | Effect |
| --- | --- |
| `-` instead of a file | Reads the plan from stdin |
| `--json` | Full report, for programs. Use `npm run -s plan:impact`: without `-s`, npm prints its own header on stdout, before the JSON |
| `--all-dependents` | Lists who depends on every service touched. Without it, only for those destroyed or replaced |
| `--account <key>` | Matches only services of that account. Use it when the plan does not say which account it is for |
| `--inventory <file>` | Reads the fleet from a file: no AWS call, no credentials |
| `--export-inventory <file>` | Writes that file |

Exit code: `0` when the plan was analyzed, whatever it contains; `2` when it could not be.

## In a pipeline, without AWS credentials

Export the inventory where the credentials are, then use it where the plan is:

```bash
npm run plan:impact -- --export-inventory fleet.json     # with read-only AWS access
npm run plan:impact -- plan.json --inventory fleet.json  # anywhere
```

The inventory holds service names, resource identifiers, account ids and dependencies. It holds no credential or secret. Of the environment variables it keeps only the ARNs of IAM roles, queues, streams, tables and topics, and the AWS host names of databases, caches, search domains and load balancers, never another value. It still describes your infrastructure: treat it as internal. It is as old as its `generatedAt`.

Reading a large fleet takes minutes, almost all spent waiting for AWS. The command prints on stderr how long each step takes. Export the inventory on a schedule and reuse it, rather than reading the fleet for every plan.

## How a resource is linked to a service

By exact identity, never by similar names.

| Link | Meaning |
| --- | --- |
| `self` | The resource is the service |
| `part-of` | It configures the service: a bucket policy, a listener, a schedule |
| `used-by` | The service uses it: a role, a security group, a task definition. The report lists the resources in between. `used in AWS` means that the service is in another Terraform state, `has a network rule to it` that it only connects to that security group, `has its address in an environment variable` that nobody monitors the resource but the service names its endpoint, `is triggered by it, or names it in an environment variable` the same for a queue, a stream, a table or a topic |

When several accounts have the same name, the account id in the ARN decides. If nothing in the plan tells the account, the match is marked `account not verified`.

Everything else is listed, with the reason:

| Status | Meaning |
| --- | --- |
| `new` | Created by this plan |
| `ambiguous` | More than one service matches. It is not attached to any of them |
| `unmapped` | Type not supported, identity unknown or sensitive, or no monitored service has that identity |

## What happens to a service

| Effect | When |
| --- | --- |
| `destroyed` | The resource that is the service is deleted |
| `replaced` | It is deleted and created again. The report says in which order |
| `changed` | It is updated, or something it uses or that configures it changes |
| `created`, `unmanaged`, `none` | Created; no longer tracked by Terraform but still in AWS; only a leftover of an old replacement is removed |
| `unknown` | Terraform reported an action this version does not know |

Replacing a task definition is `changed`, not `replaced`: it is how an ECS service is deployed.

## How far to trust a dependency

Dependencies are those of the topology page. Each step keeps its provenance:

| Evidence | Where it comes from |
| --- | --- |
| `configured` | AWS configuration names both sides: `lb`, `route`, `event`, `flow` |
| `declared` | `dependsOn` in `services.yaml` |
| `inferred` | An environment variable that names the resource, by address or by identifier (`env`), or a security group that allows the connection (`net`) |

A chain is as good as its weakest step. When a service calls a load balancer and the port does not say who answers, the dependency on the load balancer is `configured`, and the one on the services behind it is `inferred`. An IAM permission alone does not count as a dependency. **None of these proves that traffic flows.**

## Limits

- A dependency means that the service suffers if the other one stops. A service that only watches another, or reads its logs, is not listed as a dependent.
- An update can cause downtime too, for example changing the class of a database. The report shows which attributes change, not how AWS applies them.
- Services of other Terraform states are linked through what AWS says they use: security groups, subnets, roles, cluster, task definition, target groups. Roles include those a service names by ARN in its environment, because it assumes them. This is read for ECS services and scheduled tasks, Lambda, load balancers, RDS, ElastiCache and EC2, where the topology already reads it: not every type has every link. RDS, ElastiCache and EC2 have only the security groups. An inventory exported by an older version does not have it, and the report says so.
- A scheduled ECS task counts among the dependents of what it uses, even while its schedule is disabled. Its environment and roles come from the task definition, its security groups and subnets from EventBridge Scheduler. Environment values that the schedule passes to the task are not read, and neither are tasks started by an EventBridge rule.
- A task that an orchestrator starts on demand with `RunTask` is not a service of the inventory. If a security group rule lets it in, the report does not name it.
- A database, cache, search domain or load balancer that is not monitored is linked to the services that have its AWS host name in a plain environment variable. A custom DNS name, or an address kept in a secret, is not recognised.
- A route reaches the services of its subnets, not what it leads to.
- A security group that no service uses, such as the one of VPC endpoints, is linked to the services with an outbound rule to it. Rules by address range or prefix list are not followed, so a service that reaches it that way is missing.
- A missing AWS permission can hide dependencies. If a part of the fleet could not be listed, the report says so.
- If the topology cannot be read, dependents are `unknown`, not zero.
- If a single read fails, for example because AWS limits the rate or the network drops, it is tried again. All these new attempts together take about a minute at most. If it still fails, the report names the service, what was not read and why, and `no known dependents` says that not everything could be read. In the JSON, `topology.complete` is `false` and `unread` has the details. The exit code does not change. An inventory keeps this information.
- It is not a safety verdict.
