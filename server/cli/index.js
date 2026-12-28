#!/usr/bin/env node
// One command line on top of the engine of the dashboard. See docs/cli.md and RFC 0002.
//
// Exit code: 0 done, 1 a threshold was crossed, 2 could not run. stdout has only the result.
const print = console.log.bind(console)
console.log = console.error // the logger writes info lines there

// Imported only when needed: a command that works from a file must not load the AWS SDK.
const VERBS = {
  scan: ['run the checks on the fleet, and save them to a file', () => import('./scan.js')],
  inspect: ['show one service, what it depends on and who depends on it', () => import('./inspect.js')],
  report: ['write a saved scan for people, with the impact of a Terraform plan', () => import('./report.js')],
}
const help = () => ['Usage: dadaguard <command> [options]', '', ...Object.entries(VERBS).map(([v, [what]]) => `  ${v.padEnd(9)}${what}`), '', 'dadaguard <command> --help shows the options.'].join('\n')

const [verb, ...rest] = process.argv.slice(2)
const wantsHelp = (a) => a === '--help' || a === '-h'
let code = 2
try {
  if (wantsHelp(verb)) {
    print(help())
    code = 0
  } else if (!Object.hasOwn(VERBS, verb ?? '')) {
    console.error(`dadaguard: ${verb ? `unknown command '${verb}'` : 'no command given'}\n${help()}`)
  } else {
    const command = await VERBS[verb][1]()
    if (rest.some(wantsHelp)) {
      print(command.usage)
      code = 0
    } else code = await command.run(rest, { print })
  }
} catch (err) {
  console.error(`dadaguard ${verb}: ${err.message}`)
  code = 2
}
// Writing to a pipe is asynchronous: exiting right away cut a large result at 64 KB. The callback of an empty
// write comes after everything before it is out.
await new Promise((done) => process.stdout.write('', done))
process.exit(code)
