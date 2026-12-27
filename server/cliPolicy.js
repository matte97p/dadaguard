// Exit policy for the CI check command. Unknown is deliberately separate from degraded/down:
// callers can opt into strict verification without changing the existing default behavior.
export function shouldFail(services = [], failOn = 'down') {
  switch (failOn) {
    case 'none':
      return false
    case 'unknown':
      // Inspect individual checks: unknown and idle have the same aggregate severity, so an idle
      // check encountered first must not hide an unknown result in the service-level reduction.
      return services.some((s) => Object.values(s.checks ?? {}).some((c) => c?.status === 'unknown'))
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
