# Writing a check

A check answers one question about one service: are its logs kept forever? Is its backup recent? This page adds one from start to end. The example is complete, and the tests run it.

Start with an issue if the question is new: it is quicker to discuss a question than a pull request. If it only needs a new resource type, see [the end of this page](#a-new-resource-type).

## Before the code

Write down four answers. They become the contract of the check:

1. **What does it ask?** One question, one sentence.
2. **Which services does it concern?** For the others it returns `null`.
3. **Which status for which fact?** `up`, `idle`, `disabled`, `degraded`, `down`: [what they mean](check-contract.md#statuses).
4. **What can go wrong while reading?** Permission denied, resource not found, empty answer. In all these cases the status is `unknown`.

The last one is the reason why Dadaguard exists. A check that says `up` when it could not read is worse than no check.

## 1. The check

One file in `server/checks/`, which exports `key` and `run`. The example asks whether the logs of a Lambda function ever expire:

```js
// server/checks/retention.js
// Do the logs of a function expire? Without a retention they stay forever, and so does their cost.
// Permission: logs:DescribeLogGroups.
import { CloudWatchLogsClient, DescribeLogGroupsCommand } from '@aws-sdk/client-cloudwatch-logs'
import { cleanAwsReason, clientOpts } from '../runtime/awsClient.js'

export const key = 'retention'

export async function run(service, ctx) {
  if (service.aws?.type !== 'lambda') return null
  const { t, profile, roleArn, externalId } = ctx
  const name = `/aws/lambda/${service.aws.function}`
  try {
    const logs = new CloudWatchLogsClient(clientOpts({ profile, roleArn, externalId, region: service.aws.region ?? ctx.region }))
    // A prefix also matches longer names. The exact one comes first, so one page is enough.
    const { logGroups = [] } = await logs.send(new DescribeLogGroupsCommand({ logGroupNamePrefix: name }))
    const group = logGroups.find((g) => g.logGroupName === name)
    if (!group) return { key, status: 'unknown', reason: t('retention.notfound') }
    if (!group.retentionInDays) return { key, status: 'degraded', summary: t('retention.never') }
    return { key, status: 'up', summary: t('retention.days', { days: group.retentionInDays }) }
  } catch (err) {
    return { key, status: 'unknown', reason: cleanAwsReason(err, t) }
  }
}
```

- `clientOpts` gives the credentials and the region of the account. Never read them in another way.
- `cleanAwsReason` turns an AWS error into a sentence. The original message can contain an ARN.
- `t` translates. No text written in the check.
- A field that is not `key`, `status`, `summary`, `reason` or `alert` must be added to [the schema](schema/check-result.v1.json).

## 2. The contract

In `server/checks/contract.js`, the four answers:

```js
// server/checks/contract.js
  retention: {
    purpose: 'Do the logs of the function expire?',
    appliesTo: 'Lambda functions',
    statuses: ['up', 'unknown', 'degraded'],
    omission: { 'not-applicable': 'not a Lambda function' },
    sources: ['CloudWatch Logs'],
    permissions: ['logs:DescribeLogGroups'],
    limits: ['Only the default log group of the function.'],
  },
```

## 3. The samples

In `test/campioniCheck.js`, one sample for each status and for each reason to return `null`. AWS is fake: a command without an answer is denied.

```js
// test/campioniCheck.js
  retention: [
    { nome: 'expires', service: { aws: { type: 'lambda', function: 'acme' } }, aws: { DescribeLogGroupsCommand: { logGroups: [{ logGroupName: '/aws/lambda/acme', retentionInDays: 30 }] } }, atteso: 'up' },
    { nome: 'never expires', service: { aws: { type: 'lambda', function: 'acme' } }, aws: { DescribeLogGroupsCommand: { logGroups: [{ logGroupName: '/aws/lambda/acme' }] } }, atteso: 'degraded' },
    { nome: 'only a longer name', service: { aws: { type: 'lambda', function: 'acme' } }, aws: { DescribeLogGroupsCommand: { logGroups: [{ logGroupName: '/aws/lambda/acme-two', retentionInDays: 30 }] } }, atteso: 'unknown' },
    { nome: 'permission denied', service: { aws: { type: 'lambda', function: 'acme' } }, atteso: 'unknown' },
    { nome: 'not a function', service: { aws: { type: 'sqs', queue: 'acme' } }, atteso: { omesso: 'not-applicable' } },
  ],
```

(`nome` is the name of the sample, `atteso` the expected status, `omesso` the reason for no row.)

From these the tests also try what you did not write: every permission denied, then one at a time. A check that stays healthy fails.

## 4. The lists and the texts

| Where | What |
| --- | --- |
| `server/status.js` | The import, `CHECKS`, and `CAUSE_PRIORITY`: which check to name first when two are equally bad |
| `server/meta/stato.js` | `OWNER_CHECK`: `dev` if a commit fixes it, `ops` if the infrastructure does |
| `web/servizi.js` | `CONTROLLI`: the order on the page |
| `server/i18n.js` | The texts of the check, and `notify.cause.<key>` |
| `web/i18n.jsx` | `cause.<key>`, `svc.causa.<key>`, `svc.ck.<key>`, `svc.ckSpiega.<key>` |

Each text in both languages. For the example, in `server/i18n.js`:

```js
// server/i18n.js
    'retention.notfound': 'log group not found',
    'retention.never': 'logs never expire',
    'retention.days': 'logs kept for {days} days',
```

## 5. The permissions

If the check calls an AWS action that nobody called before, add it to `server/permissions.js` with the reason and the profile. Only actions that read. In the example `logs:DescribeLogGroups` is already there, but the check needs it, so its first profile would become `core`.

## 6. Generate and test

```bash
npm run docs:checks
npm run docs:permissions
npm test
npm run build
```

Then try it on a real account, with `npm run -s dadaguard -- inspect <service>`. Do not copy its output in the pull request: the repository is public.

## A new resource type

The state of a resource is the `runtime` check, with one file for each type in `server/runtime/`. The rules are the same. Look at a short one, such as `server/runtime/sns.js`, then:

1. add it to the providers in `server/checks/runtime.js`;
2. add its permissions to `runtime` in `server/checks/contract.js`, and to `server/permissions.js`;
3. add its samples in `test/campioniCheck.js`, at least one healthy;
4. add it to the discovery, in `server/discover.js`, if AWS can list it;
5. add who depends on it, in `server/topology/`, only if the configuration proves it. An edge means "if that one stops, this one suffers". An invented edge is worse than a missing one.

## What we do not merge

- A check that writes to AWS, or needs `kms:Decrypt`.
- A check that calls an LLM or sends data to somebody.
- A check that needs to remember the previous run: there is no database.
- A threshold that nobody can explain. Say in the pull request where it comes from.
