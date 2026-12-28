// JSON from a file, or from stdin with `-`.
import { readFile } from 'node:fs/promises'

export async function readJson(path, what) {
  let raw
  if (path === '-') {
    const chunks = []
    for await (const c of process.stdin) chunks.push(Buffer.from(c))
    raw = Buffer.concat(chunks).toString('utf8')
  } else raw = await readFile(path, 'utf8')
  try {
    return JSON.parse(raw)
  } catch {
    // Never the original message: V8 quotes the start of the input, and a plan can hold secrets.
    throw new Error(`${what} is not valid JSON`)
  }
}

export function checkAccount(account, accounts) {
  if (account && !Object.hasOwn(accounts, account)) throw new Error(`unknown account '${account}' (known: ${Object.keys(accounts).join(', ') || 'none'})`)
}
