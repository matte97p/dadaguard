// Where the runner starts the GitHub Action (`main` in action.yml). It always runs: a check on how it was started could
// be wrong, and an action that does nothing is green.
import { run } from './githubAction.js'

process.exitCode = 2
process.exitCode = await run(process.env)
