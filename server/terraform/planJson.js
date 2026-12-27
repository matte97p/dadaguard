import { isDeepStrictEqual } from 'node:util'

const ACTIONS = new Set(['no-op', 'read', 'create', 'update', 'delete', 'forget'])
const MAX_CHANGED_PATHS = 100

function actionKind(actions) {
  if (!Array.isArray(actions) || actions.length === 0) return 'unknown'
  if (actions.includes('create') && actions.includes('delete')) return 'replace'
  if (actions.includes('create')) return 'create'
  if (actions.includes('delete')) return 'delete'
  if (actions.includes('update')) return 'update'
  if (actions.includes('forget')) return 'forget'
  if (actions.includes('read')) return 'read'
  if (actions.every((a) => a === 'no-op')) return 'no-op'
  return 'unknown'
}

function pathText(path) {
  return path.reduce((out, part) => {
    if (typeof part === 'number') return `${out}[${part}]`
    const key = String(part)
    return out ? `${out}.${key}` : key
  }, '')
}

// Return only attribute paths. Never copy a Terraform value into the output.
// Sensitive/unknown subtrees are collapsed to their parent path.
function changedPaths(before, after, beforeSensitive, afterSensitive, afterUnknown, prefix = '') {
  const paths = []
  const visit = (a, b, bs, as, au, path) => {
    if (isDeepStrictEqual(a, b) && au !== true) return
    if (bs === true || as === true || au === true) {
      paths.push(path || '$')
      return
    }
    const aObj = a !== null && typeof a === 'object' && !Array.isArray(a)
    const bObj = b !== null && typeof b === 'object' && !Array.isArray(b)
    if (aObj || bObj) {
      const keys = new Set([...Object.keys(aObj ? a : {}), ...Object.keys(bObj ? b : {})])
      if (!keys.size) {
        paths.push(path || '$')
        return
      }
      for (const key of keys) {
        visit(
          aObj ? a[key] : undefined,
          bObj ? b[key] : undefined,
          bs && typeof bs === 'object' ? bs[key] : false,
          as && typeof as === 'object' ? as[key] : false,
          au && typeof au === 'object' ? au[key] : false,
          path ? `${path}.${key}` : key,
        )
      }
      return
    }
    // Arrays are intentionally reported at the containing attribute path. Element-level diffs
    // are unstable across provider normalization and can expose more structure than is useful.
    paths.push(path || '$')
  }

  visit(before, after, beforeSensitive, afterSensitive, afterUnknown, prefix)
  return [...new Set(paths)]
}

function replacePathText(path) {
  return Array.isArray(path) ? pathText(path) : null
}

// Parse Terraform show -json output. The result is deliberately value-free: it contains resource
// addresses, actions and changed attribute paths, never before/after/planned_values or raw values.
export function parseTerraformPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw new TypeError('Terraform plan must be a JSON object')
  }
  const resourceChanges = plan.resource_changes ?? []
  if (!Array.isArray(resourceChanges)) {
    throw new TypeError('Terraform plan resource_changes must be an array')
  }

  const changes = resourceChanges.map((resource) => {
    const change = resource?.change ?? {}
    const actions = Array.isArray(change.actions) ? change.actions.filter((a) => ACTIONS.has(a)) : []
    const action = actionKind(actions)
    const changed = action !== 'no-op' && action !== 'read'
    const attributes = changed
      ? changedPaths(
          change.before,
          change.after,
          change.before_sensitive,
          change.after_sensitive,
          change.after_unknown,
        )
      : []
    return {
      address: typeof resource?.address === 'string' ? resource.address : null,
      moduleAddress: typeof resource?.module_address === 'string' ? resource.module_address : null,
      mode: typeof resource?.mode === 'string' ? resource.mode : null,
      type: typeof resource?.type === 'string' ? resource.type : null,
      providerName: typeof resource?.provider_name === 'string' ? resource.provider_name : null,
      action,
      actions,
      changed,
      changedAttributes: attributes.slice(0, MAX_CHANGED_PATHS),
      changedAttributesTruncated: attributes.length > MAX_CHANGED_PATHS,
      replacePaths: Array.isArray(change.replace_paths)
        ? change.replace_paths.map(replacePathText).filter(Boolean)
        : [],
    }
  })

  const summary = changes.reduce((out, item) => {
    out[item.action] = (out[item.action] ?? 0) + 1
    if (item.changed) out.changed += 1
    return out
  }, { changed: 0 })

  return {
    formatVersion: typeof plan.format_version === 'string' ? plan.format_version : null,
    terraformVersion: typeof plan.terraform_version === 'string' ? plan.terraform_version : null,
    changes,
    summary,
  }
}
