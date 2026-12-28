import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRightOutlined } from '@ant-design/icons'
import { Attesa, Tabs, Verdetto } from '../ui/index.js'
import Coda from '../components/Coda.jsx'
import { daSistemare, proprietariMacchine } from '../accessi.js'
import { contaFamiglie, controlliNonLetti, FAMIGLIE, vociPorte, zoneWaf } from '../porte.js'
import { fmtAgo } from '../format.js'
import { leggi } from './spesaKit.js'

// «Da chiudere»: quali porte sono aperte, e quale si chiude per prima. Una coda sola con dentro sicurezza, login,
// database e firewall, divisa per quando muoversi e non per strumento.
const ORE = 24
export default function PortePage({ accountFilter = [], concessa = () => true, t = (k) => k, lang }) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [r, setR] = useState({})
  const sicurezza = concessa(['security'])

  useEffect(() => {
    let vivo = true
    setR({})
    const prendi = (k, url) => leggi(url, (x) => vivo && (setR((p) => ({ ...p, [k]: x })), true))
    if (sicurezza) prendi('security', `/api/security?lang=${lang ?? ''}`)
    prendi('teleport', `/api/teleport?ore=${ORE}`)
    prendi('waf', `/api/waf?hours=${ORE}`)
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
        ore: ORE,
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
      link: v.to ? { label: t(v.famiglia === 'persone' ? 'porte.vaiAccessi' : 'porte.vaiIam'), to: v.to } : null,
    }))
  const gruppi = ['crit', 'warn', 'info'].map((l) => ({ key: l, titolo: t(`porte.g.${l}`), sotto: t(`porte.g.${l}Sotto`), voci: viste.filter((v) => v.livello === l) }))
  const oggi = voci.filter((v) => v.livello === 'crit').length
  const presto = voci.filter((v) => v.livello === 'warn').length

  const zone = zoneWaf(r.waf?.dati)
  const errori = [
    ...['security', 'teleport', 'waf'].map((k) => [t(`porte.fonte.${k}`), r[k]?.errore ?? (k === 'teleport' ? audit?.errore : k === 'waf' ? r.waf?.dati?.error : null)]),
    ...zone.errori.map((z) => [z.zona, z.errore]),
    ...controlliNonLetti(r.security?.dati?.unread, accountFilter).map((x) => [x.account ?? t('porte.fonte.security'), t('porte.controlliN', { n: x.controlli.length, motivo: x.motivo })]),
  ].filter(([, e]) => e)
  // Le zone senza blocchi e quelle di cui Cloudflare non dice niente: una riga, solo guardando il firewall.
  const noteWaf = [zone.pulite > 0 && t('waf.zonesClean', { n: zone.pulite }), zone.ignote.length > 0 && `${t('waf.zonesNoDataset', { n: zone.ignote.length })} ${zone.ignote.join(' · ')}`].filter(Boolean)
  // Un dato di ore fa si mostra, ma non regge un «tutto chiuso»: il verdetto aspetta quello nuovo.
  const vecchia = [r.security, r.teleport, r.waf].some((x) => x?.vecchio)
  const pronta = (!sicurezza || r.security) && r.teleport && r.waf && !vecchia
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
    <div className="so-col">
      <Verdetto {...verdetto} dettaglio={t('porte.v.dettaglio')} />
      {errori.length > 0 && <div className="ui-readwarn">{t('soldi.errori', { cosa: errori.map(([k, e]) => `${k} (${e})`).join(', ') })}</div>}
      {voci.length > 0 && (
        <Tabs
          voci={[{ key: 'tutte', label: t('porte.f.tutte'), n: voci.length }, ...FAMIGLIE.filter((f) => conta[f]).map((f) => ({ key: f, label: t(`porte.f.${f}`), n: conta[f] }))]}
          attiva={scelta}
          onCambia={(k) => setParams(k === 'tutte' ? {} : { di: k }, { replace: true })}
        />
      )}
      {!pronta && voci.length === 0 && <Attesa />}
      <Coda key={scelta} gruppi={gruppi} onVai={navigate} t={t} vuoto={null} />
      {(scelta === 'traffico' || voci.length === 0) && noteWaf.length > 0 && <p className="ui-note">{noteWaf.join(' ')}</p>}
      {mac > 0 && (
        <div className="cd-altrove">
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
