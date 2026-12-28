import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Attesa, Dot, IconaTipo, NomeLungo, NonLetto, Verdetto, Vista } from '../ui/index.js'
import Vicini from '../components/Vicini.jsx'
import VistaRete from '../components/VistaRete.jsx'
import { tipoLabel } from '../components/tipoLabel.js'
import { cosaSuccede } from '../servizi.js'
import { elencoMappa, nodiMappa, sceltaIniziale, vicini } from '../mappa.js'
import { rischi } from '../topoImpact.js'
import { raggruppaLetture, serviziNonLetti } from '../../shared/letture.js'
import '../components/mappa.css'
import './ops.css'

const QUANTI = 30

// Si scarica una volta e resta: le dipendenze e la rete non cambiano mentre si guarda.
function useLettura(url) {
  const [r, setR] = useState({ url: null, dati: null, errore: null })
  useEffect(() => {
    if (!url) return undefined
    let vivo = true
    setR((prima) => ({ ...prima, url, errore: null, inCorso: true }))
    fetch(url)
      .then((x) => (x.ok ? x.json() : Promise.reject(new Error(`HTTP ${x.status}`))))
      .then((dati) => vivo && setR({ url, dati, errore: null, inCorso: false }))
      .catch((e) => vivo && setR((prima) => ({ ...prima, errore: e.message, inCorso: false })))
    return () => {
      vivo = false
    }
  }, [url])
  return r
}

// «Chi dipende da chi»: si sceglie un servizio e si legge chi ne soffre se si ferma e di cosa ha bisogno. La scelta
// sta nell'indirizzo, cosi' si manda a un collega. La seconda vista dice in che rete sta ogni servizio.
export default function MappaPage({ services = [], accountFilter = [], accountLabels, statusReady = true, statusErrore = null, onApriServizio, t = (k) => k }) {
  const [params, setParams] = useSearchParams()
  const vista = params.get('vista') === 'rete' ? 'net' : 'deps'
  // Permessi IAM e regole di rete costano circa un minuto di chiamate per pochi archi in piu': solo se li chiedi.
  const [deboli, setDeboli] = useState(false)
  const [cerca, setCerca] = useState('')
  const [tutti, setTutti] = useState(false)
  const grafo = useLettura(vista === 'deps' ? `/api/topology?deboli=${deboli ? '1' : '0'}` : null)
  const rete = useLettura(vista === 'net' ? '/api/network' : null)

  const scrivi = (k, v) =>
    setParams((p) => {
      if (v) p.set(k, v)
      else p.delete(k)
      return p
    })
  // Sotto i 1180px l'elenco sta in fondo: chi sceglie da li' deve vedere la risposta, che e' in cima.
  const scegli = (k) => {
    scrivi('s', k)
    if (window.matchMedia?.('(max-width: 1180px)').matches) window.scrollTo(0, 0)
  }
  const nodi = useMemo(() => nodiMappa({ services, topo: grafo.dati ?? {} }), [services, grafo.dati])
  const edges = useMemo(() => grafo.dati?.edges ?? [], [grafo.dati])
  const conti = useMemo(() => [].concat(accountFilter ?? []), [accountFilter])
  const elenco = useMemo(() => elencoMappa(nodi, edges, { conti, cerca }), [nodi, edges, conti, cerca])
  const primo = useMemo(() => sceltaIniziale(elencoMappa(nodi, edges, { conti })), [nodi, edges, conti])
  const scelto = nodi.get(params.get('s')) ?? primo
  const dati = useMemo(() => (scelto ? vicini(scelto.chiave, nodi, edges) : null), [scelto, nodi, edges])
  const colpe = useMemo(() => rischi(services, edges), [services, edges])

  const extra = <Vista nome={t('topo.title')} voci={['deps', 'net'].map((k) => ({ key: k, label: t(`topo.tab.${k}`) }))} attiva={vista} onCambia={(k) => scrivi('vista', k === 'net' ? 'rete' : null)} />

  if (vista === 'net') {
    const visti = (rete.dati?.accounts ?? []).filter((a) => !accountLabels || accountLabels.has(a.label))
    const reti = visti.reduce((n, a) => n + (a.vpcs ?? []).length, 0)
    const fuori = visti.reduce((n, a) => n + (a.noVpc ?? []).length, 0)
    if (rete.errore && !rete.dati) return <NonLetto cosa="reti" errore={rete.errore} extra={extra} t={t} />
    if (!rete.dati) return <><Verdetto resto={t('topo.netLoading')} extra={extra} /><Attesa /></>
    return (
      <>
        <Verdetto forte={t('topo.v.reti', { n: reti })} resto={fuori > 0 && t('topo.v.fuori', { n: fuori })} dettaglio={t('topo.netDesc')} extra={extra} />
        {visti.some((a) => a.vpcs?.length || a.noVpc?.length || a.nonLetti?.length) ? <VistaRete conti={visti} statoDi={nodi} onServizio={onApriServizio} t={t} /> : <p className="ui-vuoto">{t('topo.netEmpty')}</p>}
      </>
    )
  }

  if (!nodi.size) {
    const errore = grafo.errore || (!statusReady && statusErrore)
    if (errore) return <NonLetto cosa="mappa" errore={errore} extra={extra} t={t} />
    if (!statusReady || grafo.inCorso) return <><Verdetto resto={t('topo.loading')} extra={extra} /><Attesa /></>
    return <Verdetto forte={t('topo.v.vuota')} dettaglio={t('home.v.nessunoSotto')} extra={extra} />
  }

  // Finche' le dipendenze non sono lette, «nessuno» sarebbe una risposta inventata.
  const lette = Boolean(grafo.dati)
  const soffrono = dati.usato.diretti.length + dati.usato.rimbalzo.length
  const nonLette = grafo.dati?.unread ?? []
  const colpevoli = colpe.get(scelto.chiave)
  const guaio = scelto.livello === 'crit' || scelto.livello === 'warn'
  const stato = guaio && scelto.servizio ? cosaSuccede(scelto.servizio) : colpevoli ? t('mp.aRischio', { nomi: colpevoli.slice(0, 3).join(', ') }) : null
  const mostrati = tutti || cerca ? elenco : elenco.slice(0, QUANTI)
  return (
    <>
      <Verdetto
        livello={guaio ? scelto.livello : undefined}
        forte={lette ? (soffrono ? t('mp.v.forte', { nome: scelto.nome, n: soffrono }) : t('mp.v.nessuno', { nome: scelto.nome })) : undefined}
        resto={lette ? undefined : grafo.errore ? t('topo.senzaFrecce') : t('topo.loading')}
        dettaglio={lette && soffrono ? t('mp.v.dettaglio', { d: dati.usato.diretti.length, r: dati.usato.rimbalzo.length }) : lette ? t('mp.v.nessunoSotto') : undefined}
        extra={extra}
      />
      {grafo.errore && <div className="ui-readwarn">{`${t('topo.senzaFrecce')}: ${grafo.errore}`}</div>}
      {!statusReady && statusErrore && <div className="ui-readwarn">{`${t('nonLetto.servizi')}: ${statusErrore}`}</div>}
      {/* Una dipendenza che manca perche' AWS non ha risposto e' uguale a una che non esiste: si dice. */}
      {nonLette.length > 0 && (
        <div className="ui-readwarn" role="status" title={raggruppaLetture(nonLette).map((g) => `${g.what} · ${g.account ?? '?'} · ${g.reason} · ${g.services.length || '*'}`).join('\n')}>
          {serviziNonLetti(nonLette) ? t('topo.unread', { n: serviziNonLetti(nonLette) }) : t('topo.unreadShared')}
        </div>
      )}
      <div className="mp">
        <div className="mp-tavolo">
          <Vicini nodo={scelto} dati={dati} stato={stato} onScegli={scegli} onServizio={onApriServizio} t={t} />
          {dati.permessi.length > 0 && (
            <p className="ui-note">
              <b>{t('mp.permessi')}</b> {dati.permessi.map((p) => p.nome).join(', ')}
            </p>
          )}
          <footer className="mp-legenda">
            <span>
              <i /> {t('mp.certo')}
            </span>
            <span>
              <i className="mp-probabile" /> {t('mp.probabile')}
            </span>
            <label>
              <input type="checkbox" checked={deboli} onChange={(e) => setDeboli(e.target.checked)} />
              {t(deboli ? (grafo.inCorso ? 'topo.loadingWeak' : 'topo.weak.on') : 'topo.weak.off')}
            </label>
          </footer>
        </div>
        <aside className="mp-elenco">
          <h2>{t('mp.elenco')}</h2>
          <input type="search" className="ui-campo" value={cerca} onChange={(e) => setCerca(e.target.value)} placeholder={t('svc.cerca')} aria-label={t('svc.cerca')} />
          <p>{t('mp.elencoSotto')}</p>
          <ul>
            {mostrati.map((n) => (
              <li key={n.chiave}>
                <button type="button" aria-pressed={n.chiave === scelto.chiave} onClick={() => scegli(n.chiave)}>
                  <IconaTipo tipo={n.tipo} />
                  <span>
                    <b>
                      <NomeLungo famiglia={n.testa} coda={n.coda} title={n.nome} />
                    </b>
                    <small>{[tipoLabel(n.tipo, t), n.contoLabel].filter(Boolean).join(' · ')}</small>
                  </span>
                  {(n.livello === 'crit' || n.livello === 'warn') && <Dot livello={n.livello} />}
                  <b title={t('mp.soffrono', { n: n.soffrono })}>{lette ? n.soffrono : ''}</b>
                </button>
              </li>
            ))}
          </ul>
          {!mostrati.length && <p className="ui-vuoto">{t('svc.vuoto')}</p>}
          {mostrati.length < elenco.length && (
            <button type="button" className="mp-altri" onClick={() => setTutti(true)}>
              {t('sl.altri', { n: elenco.length - mostrati.length })}
            </button>
          )}
        </aside>
      </div>
    </>
  )
}
