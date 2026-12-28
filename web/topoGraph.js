import { nodeIdOf } from '../shared/nodeId.js'

// Chiave di un nodo: la STESSA del server, presa dal modulo condiviso (shared/nodeId.js). Erano due
// omonime con firme diverse, e due chiavi che divergono fondono o sdoppiano i nodi in silenzio.
export const topologyNodeId = nodeIdOf
// Per un servizio e' `account::nome`; un sistema esterno ha gia' un id suo (`ext:host:esempio.com`), perche' non
// sta in nessun account.
export const chiaveDi = (s) => (s?.esterno ? s.esterno.id : topologyNodeId(s))

// Un cron si riconosce dal fatto che il check runtime ha uno schedule: il TIPO non basta, perché una
// lambda a orario e una lambda a evento sono lo stesso tipo AWS. È lo stesso segnale che il dead-man
// switch usa per decidere se un silenzio è un guasto.
export function haSchedule(s) {
  const r = s?.checks?.runtime
  return Boolean(r?.schedule || r?.scheduleExpr || r?.nextRunAt)
}
