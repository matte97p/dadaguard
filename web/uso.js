// Quanto di quello che paghiamo si usa davvero, risorsa per risorsa (`/api/efficienza`). Puro: lo legge la pagina Uso e lo
// provano i test.
import { matchesAny } from './filters.js'

// Sopra «al limite» non c'e' margine per un picco; nei database si guarda la memoria LIBERA.
export const AL_LIMITE = { cpu: 80, mem: 85, memLibera: 10 }
export const GRUPPI_USO = ['limite', 'grandi', 'giuste', 'senzaMisure']

const TAGLIA = new Set(['taglia', 'rds-taglia'])

function servizio(s) {
  const motivo = s.cpuP95 >= AL_LIMITE.cpu ? 'cpu' : s.memP95 >= AL_LIMITE.mem ? 'mem' : null
  return {
    tipo: 'calcolo',
    nome: s.nome,
    cpu: s.cpuP95 ?? null,
    mem: s.memP95 ?? null,
    taglia: s.cpu ? { cpu: s.cpu, memMb: s.memMb } : null,
    motivo,
    valore: motivo === 'cpu' ? s.cpuP95 : motivo === 'mem' ? s.memP95 : null,
  }
}

function database(d) {
  // Memoria «usata» come nei servizi, cosi' le due percentuali dicono la stessa cosa in tutto l'elenco.
  const mem = d.memLiberaMin == null ? null : 100 - d.memLiberaMin
  const motivo = d.cpuP95 >= AL_LIMITE.cpu ? 'cpu' : d.memLiberaMin != null && d.memLiberaMin < AL_LIMITE.memLibera ? 'memDb' : null
  return {
    tipo: 'db',
    nome: d.id,
    cpu: d.cpuP95 ?? null,
    mem,
    taglia: d.classe ?? null,
    motivo,
    valore: motivo === 'cpu' ? d.cpuP95 : motivo === 'memDb' ? d.memLiberaMin : null,
  }
}

// Ogni risorsa col suo gruppo e con le leve che la riguardano. Dentro un gruppo, prima quella che costa di piu'.
export function vociUso(dati, accountFilter = []) {
  const riga = (base, x) => {
    const leve = (dati.leve ?? []).filter((l) => l.oggetto === base.nome && l.account === x.account && l.usdMese > 0.5)
    const senza = base.cpu == null && base.mem == null
    return {
      ...base,
      key: `uso:${x.account}:${base.nome}`,
      account: x.account,
      usdMese: x.usdMese ?? null,
      oraria: x.oraria ?? null,
      interno: dentroIlDatabase(x.interno),
      leve,
      gruppo: base.motivo ? 'limite' : x.proposta ? 'grandi' : senza ? 'senzaMisure' : 'giuste',
      siRecupera: x.proposta ? (leve.find((l) => TAGLIA.has(l.tipo))?.usdMese ?? null) : null,
    }
  }
  const passa = (x) => matchesAny(x.account, accountFilter)
  return [...(dati?.servizi ?? []).filter(passa).map((s) => riga(servizio(s), s)), ...(dati?.database ?? []).filter(passa).map((d) => riga(database(d), d))].sort(
    (a, b) => GRUPPI_USO.indexOf(a.gruppo) - GRUPPI_USO.indexOf(b.gruppo) || (b.siRecupera ?? 0) - (a.siRecupera ?? 0) || (b.usdMese ?? 0) - (a.usdMese ?? 0) || a.nome.localeCompare(b.nome),
  )
}

// La misura piu' alta fra CPU e memoria: e' quella che decide se la taglia e' giusta.
export function piuUsata(v) {
  if (v.cpu == null && v.mem == null) return null
  return (v.mem ?? -1) > (v.cpu ?? -1) ? { k: 'mem', v: v.mem } : { k: 'cpu', v: v.cpu }
}

// I giorni recenti come serie per i grafici; `null` se non c'e' niente da disegnare.
export function serieUso(o) {
  const ha = (s) => (s ?? []).filter((v) => v != null).length > 1
  if (!o || (!ha(o.cpu) && !ha(o.mem))) return null
  return { inizio: o.inizio, passoMs: o.passoMs, punti: (o.cpu ?? o.mem).length, cpu: ha(o.cpu) ? o.cpu : null, mem: ha(o.mem) ? o.mem : null, copie: ha(o.copie) ? o.copie : null }
}

// Quello che non si e' letto: le stime (Container Insights spento) e le letture negate, che tolgono righe dall'elenco.
export function avvisiUso(dati, accountFilter = []) {
  return Object.entries(dati?.accounts ?? {})
    .filter(([k]) => matchesAny(k, accountFilter))
    .flatMap(([k, a]) => (a.avvisi ?? []).map((x) => ({ ...x, conto: a.label ?? k })))
}

// Cosa c'e' da guardare DENTRO un database, dalle statistiche di Postgres quando si leggono: tabelle con troppe righe
// morte o lette per intero, indici che nessuno usa, connessioni ferme su un lock. `null` se quel database non le ha.
export function dentroIlDatabase(interno) {
  if (!interno) return null
  if (interno.errore) return { errore: interno.errore, voci: [] }
  const delleTabelle = (interno.tabelle ?? []).flatMap((x) =>
    (x.segnali ?? []).map((s) => ({
      tipo: s,
      nome: `${x.schema}.${x.tabella}`,
      byte: s === 'morte' ? x.totale : x.heap,
      n: s === 'morte' ? Math.round((x.morte / Math.max(1, x.vive + x.morte)) * 100) : x.letture_intere,
    })),
  )
  const degliIndici = (interno.indiciInutili ?? []).map((x) => ({ tipo: 'indice', nome: `${x.schema}.${x.indice}`, byte: x.byte, n: null }))
  return {
    errore: null,
    inAttesa: interno.db?.in_attesa ?? 0,
    // «Mai usato» vale per i nodi letti: su una replica non letta quell'indice puo' servire ogni minuto.
    tuttiINodi: Boolean(interno.indiciNodi && !interno.indiciNodi.falliti),
    voci: [...delleTabelle, ...degliIndici].sort((a, b) => (b.byte ?? 0) - (a.byte ?? 0)),
  }
}
