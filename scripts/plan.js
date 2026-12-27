// Offline, value-free summary of a Terraform plan JSON document.
// Usage: node scripts/plan.js <plan.json | ->
// Or:    npm run plan:json -- plan.json
// Pass '-' to read JSON from stdin. No Terraform binary, AWS credentials, network or writes are used.
import { readFile } from 'node:fs/promises'
import { parseTerraformPlan } from '../server/terraform/planJson.js'

// V8 quotes the start of the input in its SyntaxError (`Unexpected token 'p', "password=…`): the plan
// is sensitive, so the original message must never reach stderr or a CI log.
function parseJson(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('input is not valid JSON (expected the output of `terraform show -json`)')
  }
}

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

const args = process.argv.slice(2)
const usage = 'Usage: node scripts/plan.js <plan.json | ->  (use - for stdin)'

if (args.length === 1 && args[0] === '--help') {
  console.log(usage)
} else if (args.length !== 1) {
  console.error(usage)
  process.exitCode = 2
} else {
  try {
    const raw = args[0] === '-' ? await readStdin() : await readFile(args[0], 'utf8')
    const plan = parseJson(raw)
    const report = parseTerraformPlan(plan)
    console.log(JSON.stringify(report, null, 2))
  } catch (err) {
    console.error(`dadaguard plan: ${err.message}`)
    process.exitCode = 2
  }
}
