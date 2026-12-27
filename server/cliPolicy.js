// Exit policy for the CI check command. `--fail-on` is a threshold: each level also fails on
// everything worse than itself. `unknown` is the strictest one, so it must fail on degraded/down
// too: a pipeline that refuses unverifiable health cannot go green on a service that is down.
// It stays opt-in: the default (`down`) is unchanged.
export function shouldFail(services = [], failOn = 'down') {
  switch (failOn) {
    case 'none':
      return false
    case 'unknown':
      // Inspect individual checks: unknown and idle have the same aggregate severity, so an idle
      // check encountered first must not hide an unknown result in the service-level reduction.
      return services.some(
        (s) =>
          ['unknown', 'degraded', 'down'].includes(s.overall) ||
          Object.values(s.checks ?? {}).some((c) => c?.status === 'unknown'),
      )
    case 'degraded':
      return services.some((s) => s.overall === 'degraded' || s.overall === 'down')
    case 'down':
    default:
      return services.some((s) => s.overall === 'down')
  }
}

// Pure matching policy shared by the check CLI and its tests.
export function matchesServiceFilter(services = [], query) {
  if (!query) return true
  return services.some((s) => s?.name === query || s?.name?.includes(query))
}
