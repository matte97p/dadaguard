// Pure matching policy shared by the check CLI and its tests.
export function matchesServiceFilter(services = [], query) {
  if (!query) return true
  return services.some((s) => s?.name === query || s?.name?.includes(query))
}
