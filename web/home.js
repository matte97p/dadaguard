// Le cose da sistemare, calcolate UNA volta sola in App: le legge la home, il numero accanto a «Adesso» e il
// pannello di un servizio. Prima la home leggeva piu' fonti delle altre pagine, e il numero nel menu cambiava
// passando da una pagina all'altra. Puro: lo provano i test.
import { livelloSegnale, ownerSegnale, rangoLivello } from './adattatori.js'
import { casiDi, dividiCasi, perLaHome } from './casi.js'
import { matchesAny } from './filters.js'
import { buildSignals } from './nowSignals.js'
import { displayName } from './serviceName.js'

export const ORE_HOME = 24

// `fonti`: quello che non sta in /api/status e /api/deploys (waf, budgets, tempi, cron, web, spesa).
export function casiDellaHome({ services = [], deploys = null, alarmi, fonti = {}, accountFilter = [], t = (k) => k }) {
  const { waf, budgets, tempi, cron, web, spesa } = fonti
  const perChiave = new Map(services.map((s) => [`svc:${s.account?.key ?? '-'}:${s.resourceId ?? s.name}`, s]))
  const righe = buildSignals({ services, deploys: deploys ?? {}, waf, budgets, alarmi, tempi, cron, web, spesa, hours: ORE_HOME, t, nameOf: displayName })
    .filter((s) => s.accountKey == null || matchesAny(s.accountKey, accountFilter))
    .map((s) => {
      const servizio = s.kind === 'service' ? perChiave.get(s.id) : null
      return { ...s, servizio, livello: livelloSegnale(s), owner: ownerSegnale(s, servizio) }
    })
    .filter(perLaHome)
    .sort((a, b) => rangoLivello(a.livello) - rangoLivello(b.livello))
  // Tutte, per tutti: di chi e' ognuna lo dice la sua riga.
  const tutti = casiDi({ righe, services })
  return { gruppi: dividiCasi(tutti), tutti }
}
