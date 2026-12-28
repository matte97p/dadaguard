import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRightOutlined } from '@ant-design/icons'
import { Attesa, Tabs, Verdetto } from '../ui/index.js'
import Coda from '../components/Coda.jsx'
import { daSistemare, proprietariMacchine } from '../accessi.js'
import { contaFamiglie, FAMIGLIE, vociPorte } from '../porte.js'
import { fmtAgo } from '../format.js'
import { leggi } from './spesaKit.js'

// Il posto «Accessi»: quali porte sono aperte, e quale si chiude per prima. Una coda sola con dentro
// sicurezza, login, database e firewall, divisa per quando muoversi e non per strumento.
export default function PortePage({ accountFilter = [], concessa = () => true, t = (k) => k, lang }) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [r, setR] = useState({})
  const sicurezza = concessa(['security'])

  useEffect(() => {
    let vivo = true
    setR({})
    const prendi = (k, url) => leggi(url).then((x) => vivo && setR((p) => ({ ...p, [k]: x })))
    if (sicurezza) prendi('security', `/api/security?lang=${lang ?? ''}`)
    prendi('teleport', '/api/teleport?ore=24')
    prendi('waf', '/api/waf?hours=24')
    prendi('flotta', '/api/flotta')
    return () => {
      vivo = false
    }
  }, [lang, sicurezza])

  const tp = r.teleport?.dati
  const audit = tp?.configurato ? tp.audit : null
  const voci = useMemo(
    () =>
      vociPorte({
        findings: r.security?.dati?.findings ?? [],
        accessi: audit ? daSistemare(audit, { proprietari: proprietariMacchine(tp?.heartbeat) }) : [],
        waf: r.waf?.dati?.disabled ? null : r.waf?.dati,
        accountFilter,
        t,
      }),
    [r, audit, tp, accountFilter, t],
  )
  const conta = contaFamiglie(voci)
  const scelta = FAMIGLIE.includes(params.get('di')) ? params.get('di') : 'tutte'
  const viste = voci
    .filter((v) => scelta === 'tutte' || v.famiglia === scelta)
    .map((v) => ({
      ...v,
      etichetta: t(`porte.quando.${v.livello}`),
      quando: v.quando ? fmtAgo(v.quando, t) : null,
      link: { label: t(v.linkIam ? 'porte.vaiIam' : v.famiglia === 'persone' ? 'porte.vaiAccessi' : 'porte.vaiSicurezza'), to: v.to },
    }))
  const gruppi = ['crit', 'warn', 'info'].map((l) => ({ key: l, titolo: t(`porte.g.${l}`), sotto: t(`porte.g.${l}Sotto`), voci: viste.filter((v) => v.livello === l) }))
  const oggi = voci.filter((v) => v.livello === 'crit').length
  const presto = voci.filter((v) => v.livello === 'warn').length

  const errori = ['security', 'teleport', 'waf'].filter((k) => r[k]?.errore || (k === 'teleport' && audit?.errore))
  const pronta = (!sicurezza || r.security) && r.teleport && r.waf
  const mac = (r.flotta?.dati?.macchine ?? []).filter((m) => m.livello === 'crit' || m.livello === 'warn').length

  const verdetto = !pronta
    ? { resto: t('porte.v.attesa') }
    : oggi
      ? { livello: 'crit', forte: t('porte.v.oggi', { n: oggi }), resto: presto ? t('porte.v.ePresto', { n: presto }) : null }
      : presto
        ? { livello: 'warn', forte: t('porte.v.presto', { n: presto }) }
        : errori.length
          ? { livello: 'warn', forte: t('porte.v.nonLetto') }
          : { livello: 'ok', forte: t('porte.v.chiuse') }

  return (
    <div className="sp-col">
      <Verdetto {...verdetto} dettaglio={t('porte.v.dettaglio')} />
      {errori.length > 0 && <div className="ui-readwarn">{t('soldi.errori', { cosa: errori.map((k) => `${t(`porte.fonte.${k}`)} (${r[k].errore ?? audit?.errore})`).join(', ') })}</div>}
      {voci.length > 0 && (
        <Tabs
          voci={[{ key: 'tutte', label: t('porte.f.tutte'), n: voci.length }, ...FAMIGLIE.filter((f) => conta[f]).map((f) => ({ key: f, label: t(`porte.f.${f}`), n: conta[f] }))]}
          attiva={scelta}
          onCambia={(k) => setParams(k === 'tutte' ? {} : { di: k }, { replace: true })}
        />
      )}
      {!pronta && voci.length === 0 && <Attesa />}
      <Coda key={scelta} gruppi={gruppi} onVai={navigate} t={t} vuoto={null} />
      {mac > 0 && (
        <div className="mu-altrove">
          <button type="button" onClick={() => navigate('/flotta')}>
            <b>{t('vista.flotta')}</b>
            <span>{t('porte.mac', { n: mac })}</span>
            <ArrowRightOutlined aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}
