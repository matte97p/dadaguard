// Options of the command line. A typo must stop the command before it reads anything: an option that is ignored
// makes a pipeline believe it checks more than it does.
//
//   spec = { usage, positional?: 'name', flags: { '--json': 'json' }, values: { '--out': 'out', '--fail-on': ['failOn', LEVELS] } }
export class UsageError extends Error {}

export function parseOptions(argv, { usage, positional = null, flags = {}, values = {} }) {
  const out = {}
  const wrong = (message) => new UsageError(`${message}\n${usage}`)
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (Object.hasOwn(flags, a)) out[flags[a]] = true
    else if (Object.hasOwn(values, a)) {
      const [key, allowed] = [].concat(values[a])
      const v = argv[++i]
      if (v == null || v === '' || v.startsWith('--')) throw wrong(`${a} needs a value`)
      if (allowed && !allowed.includes(v)) throw wrong(`invalid ${a}: '${v}' (expected ${allowed.join(' | ')})`)
      if (key in out) throw wrong(`${a} given twice`)
      out[key] = v
    } else if (a.startsWith('-')) throw wrong(`unknown option ${a}`)
    else if (!positional) throw wrong(`unexpected argument '${a}'`)
    else if (positional in out) throw wrong(`only one ${positional} at a time`)
    else out[positional] = a
  }
  return out
}
