// The words the commands have in common.
import { shouldFail } from '../cliPolicy.js'
import { unreadLine } from '../terraform/planImpact.js'
import { raggruppaLetture } from '../../shared/letture.js'

const SYMBOL = { up: '✓', degraded: '!', down: '✗', idle: '·', disabled: '·', unknown: '?' }
export const symbol = (status) => SYMBOL[status] ?? '?'
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// The check that explains the status: the cause when there is one, or the first with that status.
export function reasonOf(service) {
  const checks = service.checks ?? {}
  const check = checks[service.cause] ?? Object.values(checks).find((c) => c?.status === service.overall)
  return check?.summary ?? check?.reason ?? ''
}

export const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
export function serviceTable(services) {
  const rows = services.map((s) => [`${symbol(s.overall)} ${s.name}`, s.account?.key ?? '-', String(s.overall), oneLine(reasonOf(s))])
  const width = (i) => Math.max(...rows.map((r) => r[i].length))
  const w = rows.length ? [width(0), width(1), width(2)] : []
  return rows.map((r) => r.map((x, i) => (i < 3 ? x.padEnd(w[i]) : x)).join('  ').trimEnd())
}

const ORDER = ['down', 'degraded', 'unknown', 'idle', 'disabled', 'up']
export const count = (list, key) => list.reduce((m, x) => ((m[x[key]] = (m[x[key]] ?? 0) + 1), m), {})
export function tally(services) {
  const n = count(services, 'overall')
  return [plural(services.length, 'service'), ...ORDER.filter((k) => n[k]).map((k) => `${n[k]} ${k}`)].join(' · ')
}

// One line for each thing that could not be listed or read, with the reason. Empty = everything was read.
export function unreadLines({ unread = [], edges } = {}) {
  const listed = unread.filter((u) => !u.reason).map((u) => `could not list ${u.what}${u.account ? ` in ${u.account}` : ''}${u.error ? `: ${oneLine(u.error)}` : ''}`)
  const read = raggruppaLetture(unread.filter((u) => u.reason)).map((g) => `could not read ${unreadLine(g)}`)
  return [...listed, ...read, ...(edges === null ? ['could not read the dependencies'] : [])]
}

// `edges` is null when the dependencies could not be read, and undefined when nobody asked for them.
export function crosses(services, failOn, { unread = [], edges } = {}) {
  return shouldFail(services, failOn) || (failOn === 'unknown' && (unread.length > 0 || edges === null))
}
