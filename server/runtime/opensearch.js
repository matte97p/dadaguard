import { metricValues } from './cw.js'
import { identityT } from '../i18n.js'

// RuntimeProvider OpenSearch/Elasticsearch. Lo stato del cluster è pubblicato su CloudWatch AWS/ES
// come ClusterStatus.green/yellow/red (0/1): red = shard primari persi (down), yellow = repliche non
// allocate (degraded). Le metriche AWS/ES hanno dimension ClientId (account) + DomainName: la
// discovery le salva in `aws.dimensions`; a mano basta `aws: { type: opensearch, domain, clientId }`.
// Permesso: cloudwatch:GetMetricData.
const DEFAULT_WINDOW_MIN = 15

export async function opensearchRuntime(cfg, aws, opts = {}) {
  const t = opts.t ?? identityT
  const win = cfg.windowMinutes ?? DEFAULT_WINDOW_MIN
  const dims =
    cfg.dimensions ??
    (cfg.domain
      ? [
          { Name: 'DomainName', Value: cfg.domain },
          ...(cfg.clientId ? [{ Name: 'ClientId', Value: cfg.clientId }] : []),
        ]
      : [])
  const m = await (opts.metricValues ?? metricValues)(
    aws,
    'AWS/ES',
    dims,
    [
      ['red', 'ClusterStatus.red', 'Maximum'],
      ['yellow', 'ClusterStatus.yellow', 'Maximum'],
      ['nodes', 'Nodes', 'Minimum'],
    ],
    win,
  )
  // Nessun punto su nessuna metrica = dominio inesistente, dimension sbagliate o metriche in ritardo.
  // `aggregate` torna 0 su una serie vuota, e zero rossi si leggeva «cluster verde · 0 nodi».
  if (!['red', 'yellow', 'nodes'].some((k) => m.series?.[k]?.length)) {
    return { status: 'unknown', reason: t('opensearch.nodata', { window: `${win}m` }) }
  }
  const status = m.red >= 1 ? 'down' : m.yellow >= 1 ? 'degraded' : 'up'
  const state = m.red >= 1 ? t('opensearch.red') : m.yellow >= 1 ? t('opensearch.yellow') : t('opensearch.green')
  // "cluster giallo" è il colore, non la conseguenza: chi legge la notifica non sa se ha perso dati o
  // solo ridondanza. Il perché sta in `alert` — la frase per la chat — come per tutti gli altri
  // provider: la card tiene la riga compatta, che accanto ha il pannello del cluster.
  const summary = t('opensearch.summary', { state, nodes: Math.round(m.nodes) })
  const why = m.red >= 1 ? t('opensearch.why.red') : m.yellow >= 1 ? t('opensearch.why.yellow') : ''
  return { status, summary, ...(why ? { alert: summary + why } : {}) }
}
