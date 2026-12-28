// The report as Markdown, for a comment on a pull request.
//
// Every word that comes from AWS or from the plan is in a code span: a resource can have any name, and in a span no
// link, mention, image or HTML works. Lists and no tables, because a `|` in a name would break the row.
//
// A comment has a maximum length, and nobody reads a thousand lines: long lists are cut, and say so.
import { LABEL, LINK, ORDER, REASON, dependentsLine } from '../terraform/planImpact.js'
import { oneLine, plural, symbol, tally, unreadLines } from './text.js'

const MAX = { comment: 60_000, services: 25, changes: 5, dependents: 10, loose: 20, problems: 20, unread: 10, text: 200 }

export function code(value) {
  // Control characters and direction marks can hide a part of the name.
  let s = oneLine(String(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' '))
  if (s.length > MAX.text) s = `${s.slice(0, MAX.text)}…`
  if (!s) return '`-`'
  const fence = '`'.repeat(Math.max(0, ...(s.match(/`+/g) ?? []).map((x) => x.length)) + 1)
  const pad = s.startsWith('`') || s.endsWith('`') ? ' ' : ''
  return `${fence}${pad}${s}${pad}${fence}`
}

const cut = (list, max, line, indent = '') => [...list.slice(0, max).flatMap(line), ...(list.length > max ? [`${indent}- and ${list.length - max} more`] : [])]

function planSection(p) {
  const out = ['### Terraform plan', '', `${plural(p.summary.changes, 'change')}, ${plural(p.services.length, 'monitored service')} touched.`]
  if (p.services.length) out.push('')
  out.push(...cut(p.services, MAX.services, (s) => {
    const changes = p.changes.flatMap((c) => c.services.filter((x) => x.id === s.id).map((hit) => [c, hit]))
    const lines = [`- ${s.interrupts ? '✗' : '·'} ${code(s.id)} (${code(s.type)}): ${s.interrupts ? `**${LABEL[s.effect]}**` : LABEL[s.effect]}${ORDER[s.replaceOrder] ?? ''}`]
    lines.push(...cut(changes, MAX.changes, ([c, hit]) => {
      const how = [hit.through.length ? `via ${hit.through.map(code).join(' > ')}` : null, LINK[hit.link], hit.account === 'assumed' ? 'account not verified' : null].filter(Boolean)
      return `  - ${c.action} ${code(c.address)}${how.length ? ` (${how.join(', ')})` : ''}`
    }, '  '))
    if (s.dependents === null) lines.push('  - who depends on it: unknown, the dependencies could not be read')
    else if (!s.dependents.length) lines.push(`  - no known dependents${p.unread.length ? ', but not everything could be read: see below' : ''}`)
    else {
      lines.push(`  - ${dependentsLine(s.dependents)}`)
      if (s.interrupts) lines.push(...cut(s.dependents, MAX.dependents, (d) => `    - ${code(d.id)} ${d.evidence}${d.hops > 1 ? `, ${plural(d.hops, 'step')} away` : ''}`, '    '))
    }
    return lines
  }))
  const loose = p.changes.filter((c) => c.mapping.status !== 'mapped')
  if (loose.length) {
    out.push('', `<details><summary>Not linked to a service (${loose.length})</summary>`, '')
    out.push(...cut(loose, MAX.loose, (c) => `- ${c.action} ${code(c.address)}: ${c.mapping.status === 'new' ? 'new resource' : (REASON[c.mapping.reason] ?? c.mapping.reason)}`))
    out.push('', '</details>')
  }
  if (p.unread.some((u) => !u.reason) && loose.length) out.push('', 'A part of the fleet could not be listed: a resource shown as not monitored may be in it.')
  return out
}

// Cutting the lists is almost always enough. Names can be long, though, and a comment that is too long is refused whole.
function fit(lines) {
  let length = 0
  const n = lines.findIndex((l) => (length += l.length + 1) > MAX.comment)
  if (n < 0) return lines
  const kept = lines.slice(0, n)
  const open = kept.filter((l) => l.startsWith('<details>')).length > kept.filter((l) => l === '</details>').length
  return [...kept, ...(open ? ['', '</details>'] : []), '', 'Cut here: the report is longer than a comment can be.']
}

export function markdown(r, services) {
  const missing = unreadLines({ unread: r.unread, edges: r.dependencies ? undefined : null })
  const out = ['## Dadaguard']
  for (const t of r.thresholds.crossed) out.push('', `**Threshold crossed:** \`${t}\``)
  if (r.plan) out.push('', ...planSection(r.plan))
  out.push('', '### Fleet', '', tally(services))
  if (r.fleet.problems.length) {
    out.push('', ...cut(r.fleet.problems, MAX.problems, (p) => `- ${symbol(p.overall)} ${code(p.id)}${p.type ? ` (${code(p.type)})` : ''}: ${p.overall}${p.reason ? `, ${code(p.reason)}` : ''}${p.touched ? ' **touched by the plan**' : ''}`))
  }
  if (missing.length) out.push('', '### Incomplete', '', ...cut(missing, MAX.unread, (l) => `- ${code(l)}`))
  const end = ['', `<sub>From a scan of ${code(r.scannedAt ?? 'an unknown time')}. Dependencies come from configuration, not from observed traffic. A missing AWS permission hides some of them.</sub>`]
  return [...fit(out.flatMap((l) => l.split('\n'))), ...end].join('\n')
}
