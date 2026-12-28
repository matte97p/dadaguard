// Dietro un login (Cloudflare Access, un proxy con OAuth) la sessione a un certo punto scade, e le letture
// falliscono tutte insieme con un errore di rete che non dice niente. Nel browser si ricarica la pagina e si
// torna al login; nell'app aperta dalla schermata Home il bottone per ricaricare non c'e', quindi la
// dashboard resterebbe ferma sui dati di prima. Qui si chiede solo la testata della pagina, senza seguire i
// rinvii: un rinvio, o un 401, vuol dire «rifai il login». Rete assente o server rotto NON lo sono.
export async function sessioneScaduta({ chiedi = fetch } = {}) {
  try {
    const r = await chiedi('/', { method: 'HEAD', redirect: 'manual', cache: 'no-store' })
    return r.type === 'opaqueredirect' || r.status === 401
  } catch {
    return false
  }
}
