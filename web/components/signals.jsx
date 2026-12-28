import { Badge, Tag, Tooltip, Typography } from 'antd'
import {
  CheckCircleFilled,
  CloseCircleFilled,
  ExclamationCircleFilled,
  MinusCircleFilled,
  QuestionCircleFilled,
} from '@ant-design/icons'
import { fmtMs, fmtCount } from '../format.js'
import Sparkline from './Sparkline.jsx'

// Pezzi condivisi tra le due viste della flotta (card e tabella): stato, testo di un segnale,
// valore di una metrica. Stanno qui per non farle divergere — se il colore di "degraded" o il modo
// di accorciare un summary cambia, cambia in un posto solo.

const { Text } = Typography

export const STATUS = {
  up: { status: 'success', tag: 'success' },
  degraded: { status: 'warning', tag: 'warning' },
  down: { status: 'error', tag: 'error' },
  idle: { status: 'default', tag: 'default' },
  disabled: { status: 'default', tag: 'default' },
  unknown: { status: 'default', tag: 'default' },
}

// Colore di STATO (riservato): errori/throttle spiccano; il resto resta in ink normale. Il colore
// non è mai l'unico segnale — ogni valore ha la sua label. Palette allineata ad antd.
export const STAT_TONE = { critical: 'var(--crit)', warning: 'var(--warn)', serious: 'var(--warn)', good: 'var(--ok)' }

// Logo Terraform colorato per stato del drift: solo il logo, il testo (sì/no · diffs) nel tooltip.
const TF_COLOR = { up: 'var(--ok)', degraded: 'var(--crit)', down: 'var(--crit)', unknown: 'var(--warn)' }
export function TerraformIcon({ status, size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={TF_COLOR[status] ?? 'var(--off)'} aria-hidden="true">
      <path d="M1.44 0v7.575l6.561 3.79V3.787zm21.12 4.227l-6.561 3.789v7.577l6.561-3.789zM8.72 4.23v7.575l6.562 3.79V8.019zm0 8.405v7.574L15.282 24v-7.578z" />
    </svg>
  )
}

// Il badge parlante: in stato "problema" dice IL PERCHÉ (il check colpevole: "ESECUZIONE",
// "ALLARME") invece del generico "ATTENZIONE"/"GIÙ"; altrove l'etichetta di stato. Il dettaglio
// esatto (+ quanti altri check sono coinvolti) va nel tooltip.
export function statusText(service, t) {
  const isBad = service.overall === 'degraded' || service.overall === 'down'
  const causeKey = isBad ? service.cause : null
  const causeCheck = causeKey ? service.checks?.[causeKey] : null
  const more = (service.causes?.length ?? 0) - 1
  return {
    text: isBad && causeKey ? t(`cause.${causeKey}`) : t(`card.status.${service.overall ?? 'unknown'}`),
    tip: isBad
      ? [t(`card.status.${service.overall}`), causeCheck?.summary ?? causeCheck?.reason].filter(Boolean).join(' — ') +
        (more > 0 ? ` (+${more})` : '')
      : null,
  }
}

// Tag di stato, mostrato solo quando c'è qualcosa da dire: un "OK" verde su ogni riga sana è rumore,
// il pallino verde lo dice già.
export function StatusTag({ service, t, style }) {
  if (service.overall === 'up') return null
  const { text, tip } = statusText(service, t)
  return (
    <Tooltip title={tip}>
      <Tag
        color={(STATUS[service.overall] ?? STATUS.unknown).tag}
        style={{ marginInlineEnd: 0, fontWeight: 600, fontSize: 11, lineHeight: '18px', ...style }}
      >
        {text}
      </Tag>
    </Tooltip>
  )
}

// Il pallino di stato NON può essere solo colore: su una riga sana il tag ("OK") è nascosto di
// proposito, quindi senza un nome accessibile chi usa uno screen reader — o chi non distingue
// verde da rosso — non ha alcun segnale. `role="img"` + aria-label danno la parola; `title` la
// mostra anche al puntatore.
export function StatusDot({ status, t }) {
  const label = t ? t(`card.status.${status ?? 'unknown'}`) : (status ?? 'unknown')
  return (
    <span role="img" aria-label={label} title={label} style={{ display: 'inline-flex' }}>
      <Badge status={(STATUS[status] ?? STATUS.unknown).status} />
    </span>
  )
}

// Il glifo di stato della tabella: una FORMA diversa per stato, non un pallino di colore diverso.
// Serve perché in colonna lo stato "su" non ha testo accanto (un "OK" su 41 righe sane è rumore):
// col solo colore, chi non distingue verde da rosso — o guarda uno schermo scadente, o stampa la
// pagina — non ha alcun segnale. Il colore resta, come rinforzo, non come unico portatore.
//   ✓ su · ! degradato · ✕ giù · ⊖ inattivo/disattivato · ? sconosciuto
const GLYPH = {
  up: { Icon: CheckCircleFilled, color: 'var(--ok)' },
  degraded: { Icon: ExclamationCircleFilled, color: 'var(--warn)' },
  down: { Icon: CloseCircleFilled, color: 'var(--crit)' },
  idle: { Icon: MinusCircleFilled, color: 'var(--off)' },
  disabled: { Icon: MinusCircleFilled, color: 'var(--off)' },
  unknown: { Icon: QuestionCircleFilled, color: 'var(--off)' },
}

// `decorative`: quando l'etichetta di stato è già scritta accanto (i chip del riepilogo), il glifo è
// decorazione — con un nome accessibile si farebbe annunciare due volte ("GIÙ 2 GIÙ"). In tabella
// invece è l'UNICO portatore dello stato sulle righe sane, quindi lì parla.
export function StatusGlyph({ status, t, size = 14, decorative = false }) {
  const { Icon, color } = GLYPH[status] ?? GLYPH.unknown
  const label = t ? t(`card.status.${status ?? 'unknown'}`) : (status ?? 'unknown')
  const icon = <Icon style={{ color, fontSize: size }} aria-hidden="true" />
  if (decorative) {
    return (
      <span aria-hidden="true" style={{ display: 'inline-flex' }}>
        {icon}
      </span>
    )
  }
  return (
    <span role="img" aria-label={label} title={label} style={{ display: 'inline-flex' }}>
      {icon}
    </span>
  )
}

// Un summary del server ("sha 9f2a1c · 3g fa · da GitHubActions") è UNA frase: il primo pezzo è il
// fatto, il resto è contesto → primo pezzo in ink normale, il resto muto (e un filo più piccolo)
// sulla stessa riga. dropParen: la cadenza tra parentesi è già scritta altrove → via.
export function Summary({ text, dropParen = false, extra = null }) {
  const s = dropParen ? String(text).replace(/\s*\([^()]*\)/, '') : String(text)
  const [head, ...rest] = s.split(' · ').map((p) => p.trim()).filter(Boolean)
  const tail = [...rest, extra].filter(Boolean).join(' · ')
  return (
    <>
      <span>{head}</span>
      {tail && (
        <Text type="secondary" style={{ fontSize: 11 }}>
          {' '}
          · {tail}
        </Text>
      )}
    </>
  )
}

// Il tooltip del grafico riporta min/max/ultimo NELL'UNITÀ della metrica: la tile dice "~6.3s", il
// tooltip non può dire "6300" (la serie CloudWatch è in ms). L'unità la dichiara il server.
export const SPARK_FMT = { ms: (v) => fmtMs(Math.round(v)), count: (v) => fmtCount(Math.round(v)) }

// Valore di una metrica + il suo andamento. L'andamento sta SEMPRE attaccato alla metrica che
// descrive (mai sciolto accanto ad altri numeri): è l'etichetta della metrica a dire cosa disegna.
export function MetricValue({ metric, window, showLabel = false, color, inline = false }) {
  if (!metric) return <span>—</span>
  // `inline`: valore e andamento AFFIANCATI (per la tabella, dove una riga più alta delle altre
  // rompe il ritmo verticale) invece che impilati (per la card, dove c'è l'altezza).
  if (inline) {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
        <span className="dg-num" style={{ color: color ?? (metric.tone ? STAT_TONE[metric.tone] : undefined) }}>
          {metric.value}
        </span>
        {metric.spark?.length > 2 && (
          <Sparkline
            data={metric.spark}
            width={44}
            height={11}
            label={[metric.label, window].filter(Boolean).join(' · ')}
            fmt={SPARK_FMT[metric.sparkUnit] ?? SPARK_FMT.count}
          />
        )}
      </span>
    )
  }
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', lineHeight: 1.15 }}>
      {showLabel && (
        <Text type="secondary" style={{ fontSize: 10, letterSpacing: 0.2, whiteSpace: 'nowrap' }}>
          {metric.label || ' '}
        </Text>
      )}
      <span
        style={{
          fontSize: 13,
          fontWeight: 600,
          whiteSpace: 'nowrap',
          color: color ?? (metric.tone ? STAT_TONE[metric.tone] : undefined),
        }}
      >
        {metric.value}
      </span>
      {metric.spark?.length > 2 && (
        <Sparkline
          data={metric.spark}
          label={[metric.label, window].filter(Boolean).join(' · ')}
          fmt={SPARK_FMT[metric.sparkUnit] ?? SPARK_FMT.count}
        />
      )}
    </span>
  )
}

// Logica pura in ../format.js (testabile con node --test: questo file è JSX). Ri-esportata qui perché
// in tabella la latenza ha una colonna sua, e il grafico eredita l'etichetta dall'intestazione.
export { latencyMetric, latencyOf } from '../format.js'
