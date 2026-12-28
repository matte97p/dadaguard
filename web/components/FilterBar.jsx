import { Select, Tooltip, Button, Dropdown } from 'antd'
import {
  AppstoreOutlined,
  AlertOutlined,
  GlobalOutlined,
  ClockCircleOutlined,
  DeploymentUnitOutlined,
  SaveOutlined,
  DeleteOutlined,
} from '@ant-design/icons'
import { Tabs } from '../ui/index.js'
import './servizi.css'

// Servizi: le tendine di prima, senza ricerca e senza il bottone «solo problemi», che sulla pagina
// sono il campo e il chip sopra la lista. Due controlli per la stessa cosa si contraddicono.
export const FILTER_FIELDS_SERVIZI = ['type', 'status', 'region', 'schedule', 'managed', 'presets']

// Barra filtri condivisa da tutte le pagine. Lo stato vive in App (persiste tra le pagine); qui
// mostriamo solo i controlli richiesti da `fields`, così ogni pagina espone solo i filtri sensati.
export default function FilterBar({
  fields,
  typeFilter,
  setTypeFilter,
  statusFilter,
  setStatusFilter,
  regionFilter,
  setRegionFilter,
  scheduleFilter,
  setScheduleFilter,
  managedFilter,
  setManagedFilter,
  typeOptions,
  statusOptions,
  regionOptions,
  filtersActive,
  resetFilters,
  presets,
  quickPresets,
  applyPreset,
  deletePreset,
  onSavePreset,
  className = '',
  // Ancora per il CSS (su Servizi le tendine si chiudono sul telefono) e per il video demo.
  vista = 'filtri',
  t,
}) {
  const has = (f) => fields.includes(f)
  return (
    <div className={`sv-filtri ${className}`.trim()} data-view={vista}>
      {has('type') && (
        <Select
          mode="multiple"
          allowClear
          maxTagCount="responsive"
          placeholder={t('filter.type')}
          value={typeFilter}
          onChange={setTypeFilter}
          options={typeOptions}
          style={{ minWidth: 120 }}
          suffixIcon={<AppstoreOutlined />}
        />
      )}
      {has('status') && (
        <Select
          mode="multiple"
          allowClear
          maxTagCount="responsive"
          placeholder={t('filter.status')}
          value={statusFilter}
          onChange={setStatusFilter}
          options={statusOptions}
          style={{ minWidth: 120 }}
          suffixIcon={<AlertOutlined />}
        />
      )}
      {has('region') && (
        <Select
          mode="multiple"
          allowClear
          maxTagCount="responsive"
          placeholder={t('filter.region')}
          value={regionFilter}
          onChange={setRegionFilter}
          options={regionOptions}
          style={{ minWidth: 120 }}
          suffixIcon={<GlobalOutlined />}
        />
      )}
      {has('schedule') && (
        <Tooltip title={t('filter.scheduleTip')}>
          <Select
              value={scheduleFilter}
            onChange={setScheduleFilter}
            style={{ minWidth: 130 }}
            suffixIcon={<ClockCircleOutlined />}
            options={[
              { value: 'all', label: t('filter.schedule.all') },
              { value: 'cron', label: t('filter.schedule.cron') },
              { value: 'ondemand', label: t('filter.schedule.ondemand') },
            ]}
          />
        </Tooltip>
      )}
      {has('managed') && (
        <Tooltip title={t('filter.tfTip')}>
          <Select
              value={managedFilter}
            onChange={setManagedFilter}
            style={{ minWidth: 130 }}
            suffixIcon={<DeploymentUnitOutlined />}
            options={[
              { value: 'all', label: t('filter.tf.all') },
              { value: 'managed', label: t('filter.tf.managed') },
              { value: 'unmanaged', label: t('filter.tf.unmanaged') },
            ]}
          />
        </Tooltip>
      )}
      {filtersActive && (
        <Button type="link" onClick={resetFilters}>
          {t('filter.reset')}
        </Button>
      )}
      {has('presets') && (
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              {
                type: 'group',
                label: t('preset.quick'),
                children: quickPresets.map((qp) => ({
                  key: `q_${qp.key}`,
                  label: t(qp.labelKey),
                  onClick: () => applyPreset(qp.filters),
                })),
              },
              { type: 'divider' },
              ...(presets.length
                ? presets.map((p) => ({
                    key: p.name,
                    onClick: () => applyPreset(p.filters),
                    label: (
                      <span
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          minWidth: 170,
                          gap: 16,
                        }}
                      >
                        {p.name}
                        <DeleteOutlined
                          onClick={(e) => {
                            e.stopPropagation()
                            deletePreset(p.name)
                          }}
                          style={{ color: 'var(--faint)' }}
                        />
                      </span>
                    ),
                  }))
                : [{ key: '__none', label: t('preset.none'), disabled: true }]),
              { type: 'divider' },
              { key: '__save', icon: <SaveOutlined />, label: t('preset.save'), onClick: onSavePreset },
            ],
          }}
        >
          <Button icon={<SaveOutlined />}>
            {t('preset.label')}
          </Button>
        </Dropdown>
      )}
    </div>
  )
}

// La riga sopra la lista di Servizi: la ricerca, le tendine (`children`, chiuse dietro un bottone sul
// telefono) e, attaccati alla lista, i chip di stato col conteggio. I chip sono scorciatoie dei filtri
// di App (vedi `vociChip` in web/servizi.js), non uno stato della pagina: quello che premi qui lo
// ritrovi scelto nella tendina Stato, e viceversa.
export function FiltroServizi({ query, onQuery, voci, attiva, onChip, nTendine = 0, aperti, onApri, children, t }) {
  return (
    <>
      <div className="sv-barra">
        <input
          className="sv-search"
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={t('svc.cerca')}
          aria-label={t('svc.cerca')}
        />
        {/* Solo sul telefono (vedi servizi.css): sopra i 720px le tendine stanno sempre aperte. Il
            numero dice quante sono scelte, perche' chiuse non si vedono. */}
        <button type="button" className="ui-kbd sv-filtri-btn" aria-expanded={Boolean(aperti)} onClick={onApri}>
          {nTendine ? t('svc.filtri.n', { n: nTendine }) : t('svc.filtri')}
        </button>
        {children}
      </div>
      <Tabs voci={voci} attiva={attiva} onCambia={onChip} />
    </>
  )
}
