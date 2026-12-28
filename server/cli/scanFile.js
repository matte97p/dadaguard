// The scan file: the result of the checks and the inventory of the fleet, together. Who has the credentials writes
// it, who writes the report reads it without calling AWS. It holds real names and account ids, and no value of an
// environment variable: internal data all the same, so only its owner can read it.
import { open, readFile } from 'node:fs/promises'
import { buildInventory, readInventory } from '../terraform/inventory.js'

export const SCAN_KIND = 'dadaguard-scan'
export const SCAN_VERSION = 1

export const buildScan = ({ status, fleet, lang }) => ({
  kind: SCAN_KIND,
  version: SCAN_VERSION,
  generatedAt: status.generatedAt,
  mode: status.mode,
  lang,
  status: { services: status.services },
  inventory: buildInventory({ ...fleet, now: new Date(status.generatedAt) }),
})

export function readScan(data) {
  if (!data || typeof data !== 'object' || data.kind !== SCAN_KIND) throw new TypeError('not a Dadaguard scan (write one with `dadaguard scan --out <file>`)')
  if (data.version !== SCAN_VERSION) throw new TypeError(`scan version ${data.version} is not supported (expected ${SCAN_VERSION})`)
  if (!Array.isArray(data.status?.services)) throw new TypeError('the scan has no services: the file is not complete')
  return { generatedAt: data.generatedAt ?? null, mode: data.mode ?? null, lang: data.lang ?? 'en', services: data.status.services, fleet: readInventory(data.inventory) }
}

export async function saveScan(path, scan) {
  const file = await open(path, 'w', 0o600)
  try {
    await file.chmod(0o600) // the mode above only counts for a new file
    await file.writeFile(`${JSON.stringify(scan, null, 2)}\n`)
  } finally {
    await file.close()
  }
}

export async function loadScan(path) {
  const raw = await readFile(path, 'utf8')
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error('the scan is not valid JSON') // never the original message: V8 quotes the input
  }
  return readScan(data)
}
