import { Select, Tooltip, Button, Dropdown } from 'antd'
import { conAntd } from './conAntd.jsx'
import {
  AppstoreOutlined,
  AlertOutlined,
  GlobalOutlined,
  ClockCircleOutlined,
  DeploymentUnitOutlined,
  SaveOutlined,
  DeleteOutlined,
} from '@ant-design/icons'
import './servizi.css'

// Barra filtri condivisa da tutte le pagine. Lo stato vive in App (persiste tra le pagine); qui
// mostriamo solo i controlli richiesti da `fields`, così ogni pagina espone solo i filtri sensati.
function FilterBar({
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

export default conAntd(FilterBar)
