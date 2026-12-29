import { CloseOutlined } from '@ant-design/icons'
import { asList } from '../filters.js'
import './filtri.css'

// I filtri dell'elenco dei servizi: una riga per domanda, e ogni risposta e' una pillola. Si vede tutto insieme e si
// sceglie con un clic, senza aprire una tendina per scoprire cosa c'e' dentro. Lo stato vive in App: resta nell'URL.
export default function FilterBar({
  typeFilter,
  setTypeFilter,
  statusFilter,
  setStatusFilter,
  regionFilter,
  setRegionFilter,
  scheduleFilter = 'all',
  setScheduleFilter,
  managedFilter = 'all',
  setManagedFilter,
  typeOptions = [],
  statusOptions = [],
  regionOptions = [],
  managedOptions = [],
  presets = [],
  problemsOnly = false,
  setProblemsOnly,
  applyPreset,
  deletePreset,
  onSavePreset,
  t,
}) {
  const uno = (k) => ({ value: k, label: t(`filter.solo.${k}`) })
  return (
    <div className="fl" data-view="filtri-servizi">
      <Molti titolo={t('filter.status')} opzioni={statusOptions} scelte={statusFilter} onScelte={setStatusFilter}>
        <button type="button" aria-pressed={problemsOnly} onClick={() => setProblemsOnly(!problemsOnly)}>
          {t('filter.problemsOnly')}
        </button>
      </Molti>
      <Molti titolo={t('filter.type')} opzioni={typeOptions} scelte={typeFilter} onScelte={setTypeFilter} />
      {/* Con una region sola non c'e' niente da scegliere. */}
      {(regionOptions.length > 1 || asList(regionFilter).length > 0) && <Molti titolo={t('filter.region')} opzioni={regionOptions} scelte={regionFilter} onScelte={setRegionFilter} />}
      <Uno titolo={t('filter.parte')} opzioni={['cron', 'ondemand'].map(uno)} scelta={scheduleFilter} onScelta={setScheduleFilter} />
      {/* Un link vecchio puo' averlo gia' scelto: allora si vede comunque, per poterlo togliere. */}
      {(managedOptions.length > 0 || managedFilter !== 'all') && (
        <Uno titolo="Terraform" opzioni={(managedOptions.length ? managedOptions : [managedFilter]).map(uno)} scelta={managedFilter} onScelta={setManagedFilter} />
      )}
      <Gruppo titolo={t('preset.label')}>
        {presets.map((p) => (
          <span key={p.name} className="fl-mia">
            <button type="button" onClick={() => applyPreset(p.filters)}>
              {p.name}
            </button>
            <button type="button" onClick={() => deletePreset(p.name)} aria-label={t('preset.togli', { nome: p.name })} title={t('preset.togli', { nome: p.name })}>
              <CloseOutlined />
            </button>
          </span>
        ))}
        <button type="button" className="fl-salva" onClick={onSavePreset}>
          {t('preset.save')}
        </button>
      </Gruppo>
    </div>
  )
}

const Gruppo = ({ titolo, children }) => (
  <div className="fl-riga" role="group" aria-label={titolo}>
    <b>{titolo}</b>
    <div>{children}</div>
  </div>
)

function Molti({ titolo, opzioni, scelte, onScelte, children }) {
  const attive = asList(scelte)
  if (!opzioni.length) return null
  return (
    <Gruppo titolo={titolo}>
      {children}
      {opzioni.map((o) => (
        <button key={o.value} type="button" aria-pressed={attive.includes(o.value)} onClick={() => onScelte(attive.includes(o.value) ? attive.filter((x) => x !== o.value) : [...attive, o.value])}>
          {o.label}
        </button>
      ))}
    </Gruppo>
  )
}

// Una risposta sola: ripremerla la toglie, e valgono tutti.
const Uno = ({ titolo, opzioni, scelta, onScelta }) => (
  <Gruppo titolo={titolo}>
    {opzioni.map((o) => (
      <button key={o.value} type="button" aria-pressed={scelta === o.value} onClick={() => onScelta(scelta === o.value ? 'all' : o.value)}>
        {o.label}
      </button>
    ))}
  </Gruppo>
)
