// Quello che si sa di un rilascio e di un cron oltre alla sua riga: i link, il comando per i log, quanto dura di
// solito, perche' e' fallito. Le righe stanno in elencoTempo.js. Tutto puro.
import { statoCron, motivoCorsa, statoReaper } from '../shared/cron.js'
import { comandoAws, linkAws } from '../shared/accessoAws.js'
import { filtriTag } from '../shared/tagFiltro.js'
import { accessoPer } from './accesso.js'

// ── Deploy ──────────────────────────────────────────────────────────────────────────────────────

// I link «Apri altrove» di una build. Il server li mandera' composti in `altrove` (commit su GitHub,
// progetto CodeBuild); finche' non arrivano restano i due link che la build porta gia': i log di
// CloudWatch e la dashboard di Cloudflare. Un link uguale a un altro non si ripete.
export function linkBuild(b, t = (k) => k) {
  const etichetta = { 'github-commit': 'rilasci.link.commit', codebuild: 'rilasci.link.codebuild' }
  const out = []
  for (const a of Array.isArray(b?.altrove) ? b.altrove : []) {
    if (!a?.url) continue
    out.push({ label: t(etichetta[a.chiave] ?? 'rilasci.link.altro'), href: a.url, nota: a.filtro ?? null })
  }
  if (b?.logsUrl) out.push({ label: t('rilasci.link.logBuild'), href: b.logsUrl, nota: 'CloudWatch' })
  if (b?.deployUrl) out.push({ label: t('rilasci.link.cloudflare'), href: b.deployUrl, nota: 'Cloudflare' })
  const visti = new Set()
  return out.filter((l) => !visti.has(l.href) && visti.add(l.href))
}

// ── Cron ────────────────────────────────────────────────────────────────────────────────────────

// Esito di una corsa, stato di un cron e motivo di un fallimento: in shared/cron.js, perché li usa
// anche il canvas delle corse in Slack (server/notify/corse.js), e due copie dicono due cose.
export { livelloCorsa, statoCron, motivoCorsa } from '../shared/cron.js'

// Il nome da leggere di un cron: il percorso del suo codice (il tag `Codice`, vedi shared/codice.js),
// che il server mette in `etichetta`; senza tag, lo schedule di sempre. Pura.
export const nomeCron = (c) => c?.etichetta ?? c?.name ?? ''

// `?tag=<chiave>:<valore>` (anche ripetuto, e valgono insieme) apre l'elenco dei soli cron coi tag
// indicati: e' il link di un riepilogo che riguarda un gruppo di cron, per esempio quelli di un team.
// Torna le stringhe `chiave:valore` valide, nell'ordine dell'indirizzo, senza doppioni. Pura.
export function filtriTagDaUrl(search = '') {
  return filtriTag(new URLSearchParams(search || '').getAll('tag')).map((f) => `${f.chiave}:${f.valore}`)
}

// Il reaper di un job, quando è un PROBLEMA: la riga prende il suo stato (`statoCron`), e il
// suggerimento deve dire perché, altrimenti un job «Ok 3 h fa» con la pillola rossa è un indovinello.
// A posto, il reaper non dice niente. Pura.
export function avvisoReaper(c, t = (k) => k) {
  const sr = statoReaper(c)
  if (!(sr === 'crit' || sr === 'warn') || statoCron(c) === 'off') return null
  const ultima = (c.reaper.runs ?? []).find((r) => !r.running)
  return t('rilasci.cron.reaperGuasto', { stato: t(`rilasci.cron.stato.${sr}`), motivo: motivoCorsa(ultima, t) ?? '' }).replace(/\s*·\s*$/, '')
}

// Durata di una corsa: quella vera se e' finita, quella maturata finora se gira.
export function durataCorsa(run, now = Date.now()) {
  if (!run?.startedAt) return null
  if (run.durationMs != null && !run.running) return run.durationMs
  const fine = run.running ? now : run.endedAt
  if (!fine) return null
  return Math.max(0, fine - run.startedAt)
}

// Quanto dura di solito: la mediana delle corse riuscite, calcolata dal server (server/meta/cron.js)
// e mandata come `durataTipicaMs`, null con meno di due corse. Una corsa sola non e' un'abitudine, e
// un «di solito» inventato fa sembrare lento un cron sano.
export function durataTipica(cron) {
  return Number.isFinite(cron?.durataTipicaMs) ? cron.durataTipicaMs : null
}

// Il comando per leggere i log da terminale. Si compone solo quando il log group e' certo: lo dichiara
// il cron (ECS), o e' quello che AWS da' per convenzione a ogni Lambda. Altrimenti niente: un comando
// inventato si copia, fallisce, e insegna a non fidarsi degli altri.
// Teleport o profilo SSO secondo l'installazione (vedi shared/accessoAws.js).
export function comandoCron(cron) {
  if (typeof cron?.comando === 'string' && cron.comando) return cron.comando
  const gruppo = cron?.logGroup ?? (cron?.type === 'lambda' && cron?.function ? `/aws/lambda/${cron.function}` : null)
  if (!gruppo) return null
  return comandoAws(`aws logs tail ${gruppo} --since 1h`, accessoPer(cron.account, cron.accountLabel), { region: cron.region ?? null })
}

// I link «Apri altrove» di un cron. Arriveranno dal server in `altrove`; quello che si sa gia' e' il log
// group, e il link alla console CloudWatch si compone dal nome e dalla regione senza indovinare niente.
export function linkCron(cron, t = (k) => k) {
  const out = []
  const accesso = accessoPer(cron?.account, cron?.accountLabel)
  const etichetta = { 'cloudwatch-log': 'rilasci.link.cloudwatch', 'posthog-log': 'rilasci.link.posthogLog' }
  for (const a of Array.isArray(cron?.altrove) ? cron.altrove : []) {
    if (a?.url) out.push({ label: t(etichetta[a.chiave] ?? 'rilasci.link.altro'), href: linkAws(a.url, accesso), nota: a.filtro ?? null })
  }
  const gruppo = cron?.logGroup ?? (cron?.type === 'lambda' && cron?.function ? `/aws/lambda/${cron.function}` : null)
  if (gruppo && cron?.region && !out.some((l) => l.href.includes('cloudwatch'))) {
    // La console vuole il nome del log group con `/` scritto `$252F` (doppia codifica): e' il formato
    // dei suoi link, non una scelta nostra.
    const nome = encodeURIComponent(gruppo).replace(/%/g, '$25')
    out.push({
      label: t('rilasci.link.cloudwatch'),
      href: linkAws(`https://${cron.region}.console.aws.amazon.com/cloudwatch/home?region=${cron.region}#logsV2:log-groups/log-group/${nome}`, accesso),
      nota: gruppo,
    })
  }
  return out
}
