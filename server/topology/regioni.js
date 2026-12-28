// Dove si legge un servizio: con quali credenziali e in quale region. Senza import, lo usano la topologia e la rete.

// Credenziali/region per un servizio: dall'account, con override di region per-servizio.
export function awsFor(service, accounts) {
  const a = service.account ? accounts[service.account] : null
  return {
    profile: a?.profile,
    roleArn: a?.roleArn,
    externalId: a?.externalId,
    region: service.aws?.region ?? a?.region,
  }
}

// I servizi divisi per account E region: load balancer, security group e subnet esistono in una region sola, e un client
// ne interroga una. `cosa` completa il nome della lettura quando l'account ha più region, così chi legge `unread` sa quale
// manca. Pura.
export function perRegione(services, accounts) {
  const gruppi = new Map()
  const region = new Map()
  for (const s of services) {
    const account = s.account ?? '__none__'
    const aws = awsFor(s, accounts)
    const k = `${account}|${aws.region ?? ''}`
    if (!gruppi.has(k)) gruppi.set(k, { account, aws, services: [] })
    gruppi.get(k).services.push(s)
    region.set(account, (region.get(account) ?? new Set()).add(aws.region ?? null))
  }
  return [...gruppi.values()].map((g) => ({
    ...g,
    chi: { account: g.account === '__none__' ? null : g.account },
    cosa: (nome) => (region.get(g.account).size > 1 ? `${nome} in ${g.aws.region ?? 'the default region'}` : nome),
  }))
}
