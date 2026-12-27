import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTerraformPlan } from '../server/terraform/planJson.js'

const resource = (address, actions, change = {}) => ({
  address,
  mode: 'managed',
  type: 'aws_instance',
  provider_name: 'registry.terraform.io/hashicorp/aws',
  change: { actions, ...change },
})

test('plan JSON: create reports address and changed attribute paths, never values', () => {
  const plan = {
    format_version: '1.2',
    terraform_version: '1.9.0',
    resource_changes: [
      resource('aws_instance.api', ['create'], {
        before: null,
        after: { ami: 'ami-private', instance_type: 't3.small', tags: { Name: 'api-prod' } },
        after_unknown: { id: true },
      }),
    ],
  }
  const out = parseTerraformPlan(plan)
  assert.equal(out.changes[0].action, 'create')
  assert.deepEqual(new Set(out.changes[0].changedAttributes), new Set(['ami', 'instance_type', 'tags.Name', 'id']))
  assert.equal(out.summary.create, 1)
  assert.equal(out.summary.changed, 1)
  assert.doesNotMatch(JSON.stringify(out), /ami-private|api-prod|t3\.small/)
})

test('plan JSON: update lists changed paths without before/after values', () => {
  const out = parseTerraformPlan({
    resource_changes: [
      resource('aws_db_instance.main', ['update'], {
        before: { instance_class: 'db.t3.small', allocated_storage: 20 },
        after: { instance_class: 'db.t3.medium', allocated_storage: 20 },
      }),
    ],
  })
  assert.equal(out.changes[0].action, 'update')
  assert.deepEqual(out.changes[0].changedAttributes, ['instance_class'])
  assert.doesNotMatch(JSON.stringify(out), /db\.t3\./)
})

test('plan JSON: delete and both create/delete orders are classified', () => {
  const out = parseTerraformPlan({
    resource_changes: [
      resource('aws_s3_bucket.old', ['delete'], { before: { bucket: 'secret-name' }, after: null }),
      resource('aws_instance.replace_a', ['create', 'delete'], { before: {}, after: {} }),
      resource('aws_instance.replace_b', ['delete', 'create'], { before: {}, after: {} }),
    ],
  })
  assert.deepEqual(out.changes.map((c) => c.action), ['delete', 'replace', 'replace'])
  assert.equal(out.summary.delete, 1)
  assert.equal(out.summary.replace, 2)
  assert.doesNotMatch(JSON.stringify(out), /secret-name/)
})

test('plan JSON: no-op and read are retained but are not counted as changes', () => {
  const out = parseTerraformPlan({
    resource_changes: [
      resource('aws_instance.stable', ['no-op'], { before: { size: 1 }, after: { size: 1 } }),
      { ...resource('data.aws_ami.base', ['read']), mode: 'data' },
    ],
  })
  assert.deepEqual(out.changes.map((c) => c.action), ['no-op', 'read'])
  assert.equal(out.summary.changed, 0)
  assert.deepEqual(out.changes[0].changedAttributes, [])
})

test('plan JSON: sensitive and unknown subtrees expose paths only', () => {
  const out = parseTerraformPlan({
    resource_changes: [
      resource('aws_lambda_function.api', ['update'], {
        before: { environment: { variables: { TOKEN: 'old-secret', MODE: 'old' } } },
        after: { environment: { variables: { TOKEN: 'new-secret', MODE: 'prod' } } },
        before_sensitive: { environment: { variables: { TOKEN: true } } },
        after_sensitive: { environment: { variables: { TOKEN: true } } },
        after_unknown: { arn: true },
      }),
    ],
  })
  assert.deepEqual(new Set(out.changes[0].changedAttributes), new Set(['environment.variables.TOKEN', 'environment.variables.MODE', 'arn']))
  const serialized = JSON.stringify(out)
  assert.doesNotMatch(serialized, /old-secret|new-secret|old|prod/)
})

test('plan JSON: replace paths become stable attribute paths', () => {
  const out = parseTerraformPlan({
    resource_changes: [
      resource('aws_instance.api', ['delete', 'create'], {
        before: { subnet_id: 'subnet-old' },
        after: { subnet_id: 'subnet-new' },
        replace_paths: [['subnet_id'], ['root_block_device', 0, 'volume_size']],
      }),
    ],
  })
  assert.deepEqual(out.changes[0].replacePaths, ['subnet_id', 'root_block_device[0].volume_size'])
})

test('plan JSON: malformed input fails closed', () => {
  assert.throws(() => parseTerraformPlan(null), /JSON object/)
  assert.throws(() => parseTerraformPlan({ resource_changes: {} }), /resource_changes must be an array/)
})

test('plan JSON: unknown action is explicit, not silently treated as no-op', () => {
  const out = parseTerraformPlan({ resource_changes: [resource('aws_unknown.x', ['future-action'])] })
  assert.equal(out.changes[0].action, 'unknown')
  assert.equal(out.summary.unknown, 1)
})
