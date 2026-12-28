// dadaguard scan: every check on the fleet, as the dashboard does them. With `--out` it also reads the
// dependencies, and saves everything for who has no credentials.
import { access, constants } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { FAIL_ON, matchesServiceFilter } from '../cliPolicy.js'
import { LANGS } from '../i18n.js'
import { parseOptions, UsageError } from './options.js'
import { readFleet, unlisted } from './fleet.js'
import { buildScan, saveScan } from './scanFile.js'
import { crosses, serviceTable, tally, unreadLines } from './text.js'

export const usage = 'Usage: dadaguard scan [--service <text>] [--fail-on none|down|degraded|unknown] [--lang <code>] [--json] [--out <file>]'
const spec = { usage, flags: { '--json': 'json' }, values: { '--service': 'service', '--fail-on': ['failOn', FAIL_ON], '--lang': ['lang', LANGS], '--out': 'out' } }

export async function run(argv, { print }) {
  const { service, out, json, failOn = 'down', lang = 'en' } = parseOptions(argv, spec)
  // A file with a part of the fleet would look like the whole fleet to whoever reads it.
  if (service && out) throw new UsageError(`--service cannot be used with --out: the file must have the whole fleet\n${usage}`)
  // Now, and not after minutes of reading.
  if (out) await access(dirname(resolve(out)), constants.W_OK).catch(() => { throw new Error(`cannot write in ${dirname(resolve(out))}`) })

  const { getStatus } = await import('../status.js')
  const status = await getStatus(lang)
  if (!status.services.length) throw new Error('no service found: check the AWS credentials and the configuration')
  if (service && !matchesServiceFilter(status.services, service)) throw new Error(`no service matched --service '${service}'`)
  const services = service ? status.services.filter((s) => s.name.includes(service)) : status.services

  const fleet = out ? await readFleet({ who: 'dadaguard scan' }) : {}
  if (out) {
    await saveScan(out, buildScan({ status, fleet, lang }))
    console.error(`dadaguard scan: ${services.length} services, ${fleet.edges?.length ?? 'unknown'} dependencies → ${out}`)
  }

  const unread = [...unlisted(status.discoveryProblems), ...(fleet.unread ?? []).filter((u) => u.reason)]
  const missing = unreadLines({ unread, edges: fleet.edges })
  const failed = crosses(services, failOn, { unread, edges: fleet.edges })
  if (json) print(JSON.stringify({ generatedAt: status.generatedAt, mode: status.mode, services, unread }, null, 2))
  else {
    print([
      ...serviceTable(services),
      '',
      tally(services),
      ...(missing.length ? ['', 'Incomplete:', ...missing.map((l) => `    ${l}`)] : []),
      ...(failed ? ['', `Threshold crossed: --fail-on ${failOn}`] : []),
    ].join('\n'))
  }
  return failed ? 1 : 0
}
