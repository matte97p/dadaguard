// Le letture che la topologia non è riuscita a fare (`unread`, vedi server/topology/letture.js), per chi le deve
// raccontare: il report di un piano Terraform, il log del server e la pagina. Senza import, perché il report gira
// anche senza AWS.

// Raggruppate per account, cosa e motivo: con un permesso che manca sono una per servizio, e cento righe uguali non
// le legge nessuno. Pura.
export function raggruppaLetture(unread = []) {
  const gruppi = new Map()
  for (const u of unread) {
    const k = [u.account, u.what, u.reason, u.error].join('|')
    if (!gruppi.has(k)) gruppi.set(k, { account: u.account ?? null, what: u.what, reason: u.reason, error: u.error ?? null, services: [] })
    if (u.service) gruppi.get(k).services.push(u.service)
  }
  return [...gruppi.values()]
}

// Quanti servizi hanno almeno una lettura mancata. Zero con `unread` pieno vuol dire che manca un pezzo che è di
// tutti, come le regole dei security group. Pura.
export const serviziNonLetti = (unread = []) => new Set(unread.map((u) => u.service).filter(Boolean)).size
