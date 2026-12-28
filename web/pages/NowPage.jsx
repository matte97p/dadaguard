import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRightOutlined } from '@ant-design/icons'
import { Verdetto, NonLetto, seTuttoLetto, Lista, Sezione, RigaProblema, Drawer, NomeLungo, useSchermoLargo } from '../ui/index.js'
import { buildSignals, AREE, areaDi, contaPerArea, famiglieDelleRighe, nomeDivisoInFamiglia } from '../nowSignals.js'
import { displayName, serviceKey } from '../serviceName.js'
import { fmtAgo } from '../format.js'
import { matchesAny } from '../filters.js'
import { livelloSegnale, ownerSegnale, ownerServizio, teamServizio, comandoServizio, rangoLivello, buildRecenti, storicoPer } from '../adattatori.js'
import { zoneDelMuro, chiNeSoffre, cambiatoPrima, righeCambiamenti, corsieDelTempo } from '../muro.js'
import Muro from '../components/Muro.jsx'
import Caso from '../components/Caso.jsx'
import Striscia from '../components/Striscia.jsx'
import '../components/servizi.css'
import './muro.css'

// Pagina «Adesso»: la sala di controllo. Tutta la flotta in una schermata (il muro, una casella per
// servizio), accanto il caso aperto (si parte dal piu' grave) e sotto le ultime 24 ore. Nessuna lista
// da scorrere per capire dove guardare: il rosso si vede, e cliccarlo dice chi ne soffre e cosa fare.
// La seconda vista, «Elenco», sono gli stessi guai in fila, con le aree da filtrare.
//
// Lo stato della flotta arriva da App (/api/status), i deploy anche (servono ai numeri della testata);
// il resto lo legge questa pagina. Ogni fonte che manca toglie il suo pezzo e lo dice, senza spegnere
// le altre.

// Colonne dell'elenco sopra gli 860px: stato, nome, cosa è successo, quando, freccia. Al nome va
// quasi quanto a «cosa è successo»: quello va a capo e non perde niente, il nome tagliato sì.
const COLONNE_ADESSO = '112px minmax(0, 1.1fr) minmax(0, 1.2fr) 88px 14px'

const ORE = 24

export default function NowPage({
  services = [],
  alarmiOrfani = [],
  statusReady = false,
  statusLoading,
  statusError,
  refreshKey,
  accountFilter = [],
  deploys = null,
  // La lettura caduta, non «nessun rilascio»: senza, la home era verde anche coi rilasci non letti.
  deploysErrore = null,
  scopertaParziale = false,
  storico = null,
  metaOps = null,
  ruolo = 'dev',
  vista = 'muro',
  ambienti = [],
  onAmbiente,
  onApriServizio,
  t = (k) => k,
  lang,
}) {
  const navigate = useNavigate()
  const [waf, setWaf] = useState(null)
  const [budgets, setBudgets] = useState(null)
  const [tempi, setTempi] = useState(null)
  // I segnali delle viste «Andamento»: cron, servizi web, spesa. Tre letture in piu', in silenzio come
  // quella dei tempi, e non bloccano niente: le righe arrivano quando arrivano.
  const [cron, setCron] = useState(null)
  const [web, setWeb] = useState(null)
  const [spesa, setSpesa] = useState(null)
  // Le dipendenze (chi ne soffre) e le corse dei cron: `null` finche' non sono lette, e se non
  // rispondono restano `null`. La pagina allora dice «non lette», che non e' «nessuna».
  const [topo, setTopo] = useState(null)
  const [corse, setCorse] = useState(null)
  const solo = vista === 'lista'
  // Nell'elenco una tessera per area filtra la lista: «fammi vedere solo i cron».
  const [area, setArea] = useState(null)
  const [errori, setErrori] = useState([])
  // Il caso aperto: la chiave di una casella. `null` = nessuno scelto, e sullo schermo largo si mostra
  // il piu' grave.
  const [scelto, setScelto] = useState(null)
  const largo = useSchermoLargo('(min-width: 1101px)')

  useEffect(() => {
    let vivo = true
    // Due fonti indipendenti: una che non risponde non deve spegnere l'altra, e mostrarne meta' e'
    // meglio che mostrare un errore solo.
    const prendi = (url, set) =>
      fetch(url)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${url}: HTTP ${r.status}`))))
        .then((j) => vivo && set(j))
        .catch((e) => vivo && setErrori((p) => [...p, e.message]))
    setErrori([])
    prendi(`/api/waf?hours=${ORE}`, setWaf)
    prendi(`/api/budgets?lang=${lang ?? ''}`, setBudgets)
    // Le build piu' lente del solito. In silenzio se non risponde: e' un giallo in piu', non una fonte
    // senza la quale la home dice il falso, e un avviso rosso per lei spaventerebbe per niente.
    fetch(`/api/deploys/tempi?lang=${lang ?? ''}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => vivo && setTempi(j))
      .catch(() => {})
    const zitto = (url, set) =>
      fetch(url)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => vivo && set(j))
        .catch(() => {})
    let tz = ''
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''
    } catch {
      /* fuso del server */
    }
    zitto(`/api/runs/storico?giorni=7&tz=${encodeURIComponent(tz)}&lang=${lang ?? ''}`, setCron)
    zitto(`/api/servizi/andamento?ore=24&lang=${lang ?? ''}`, setWeb)
    zitto(`/api/costs/daily?giorni=30&lang=${lang ?? ''}`, setSpesa)
    zitto(`/api/topology?lang=${lang ?? ''}`, setTopo)
    // Stessa finestra della pagina Cron, cosi' le due pagine usano la stessa lettura in cache.
    fetch(`/api/runs?minutes=1440&lang=${lang ?? ''}`)
      .then((r) => (r.ok ? r.json() : { nonLette: true }))
      .catch(() => ({ nonLette: true }))
      .then((j) => vivo && setCorse(j))
    return () => {
      vivo = false
    }
  }, [lang, refreshKey])

  const perChiave = useMemo(() => {
    const m = new Map()
    for (const s of services) m.set(`svc:${s.account?.key ?? '-'}:${s.resourceId ?? s.name}`, s)
    return m
  }, [services])

  // «Da sistemare»: i segnali che mordono (rossi e arancio), dal piu' grave, filtrati per ambiente e
  // ruolo, e in fondo i fallimenti gia' rilasciati che aspettano il giro dopo (`fixed`, in blu).
  // Quelli informativi (un deploy in corso, un riavvio) stanno nella striscia del tempo.
  const righe = useMemo(() => {
    const tutti = buildSignals({ services, deploys: deploys ?? {}, waf, budgets, alarmi: alarmiOrfani, tempi, cron, web, spesa, hours: ORE, t, nameOf: displayName })
    return tutti
      .filter((s) => s.accountKey == null || matchesAny(s.accountKey, accountFilter))
      .map((s) => {
        const servizio = s.kind === 'service' ? perChiave.get(s.id) : null
        return { ...s, servizio, livello: livelloSegnale(s), owner: ownerSegnale(s, servizio), comando: s.comando ?? (servizio ? comandoServizio(servizio) : null) }
      })
      .filter((r) => (r.livello === 'crit' || r.livello === 'warn' || r.level === 'fixed') && (ruolo === 'ops' || r.owner === 'dev'))
      .sort((a, b) => rangoLivello(a.livello) - rangoLivello(b.livello))
  }, [services, deploys, waf, budgets, alarmiOrfani, tempi, cron, web, spesa, accountFilter, ruolo, perChiave, t])

  const serviziRotti = righe.filter((r) => r.kind === 'service' && r.livello === 'crit').length
  const deployFalliti = righe.filter((r) => r.kind === 'deploy' && r.livello === 'crit').length
  // La spesa conta a parte: un budget sforato non ferma niente, e mescolata ai servizi faceva sembrare
  // «10 da guardare» una lista di guasti, quando sette erano costi.
  const inSpesa = (r) => areaDi(r) === 'spesa'
  const daGuardare = righe.filter((r) => r.livello === 'warn' && !inSpesa(r)).length
  const vociSpesa = righe.filter(inSpesa).length
  const rilasciati = righe.filter((r) => r.level === 'fixed').length
  const altriRotti = righe.filter((r) => r.livello === 'crit').length - serviziRotti - deployFalliti

  const build = useMemo(() => buildRecenti(deploys ?? {}, { ore: ORE, accountKeys: accountFilter }), [deploys, accountFilter])
  const inAttesa = !statusReady || statusLoading
  // DevOps: la spesa di oggi (somma degli account visibili, il giorno e' ancora parziale) e i login
  // falliti delle ultime 24 ore. null = non letto, e allora il riquadro non lo mostra.
  const spesaOggi = (() => {
    const voci = Object.entries(metaOps?.spesa ?? {}).filter(([k, v]) => Number.isFinite(v?.oggi) && (!accountFilter.length || accountFilter.includes(k)))
    return voci.length ? Math.round(voci.reduce((x, [, v]) => x + v.oggi, 0)) : null
  })()
  const loginFalliti = Number.isFinite(metaOps?.login?.loginFalliti) ? metaOps.login.loginFalliti : null

  const nonLette = [...errori, ...(deploysErrore ? [t('home.depNonLetti')] : [])]
  const resto = () =>
    [
      daGuardare ? t('home.v.eDaGuardare', { n: daGuardare }) : '',
      vociSpesa ? t('home.v.eSpesa', { n: vociSpesa }) : '',
      rilasciati ? t('home.v.eRilasciati', { n: rilasciati }) : '',
    ].join('')
  const verdetto = (() => {
    if (!statusReady) return { forte: null, resto: t('home.v.attesa') }
    if (!services.length && !righe.length && !scopertaParziale) return { forte: t('home.v.nessuno'), dettaglio: t('home.v.nessunoSotto') }
    if (serviziRotti || deployFalliti || altriRotti) {
      const pezzi = [
        serviziRotti && t('home.v.serviziRotti', { n: serviziRotti }),
        deployFalliti && t('home.v.deployFalliti', { n: deployFalliti }),
        // «altri» solo dopo qualcosa: da soli sono i problemi gravi e basta.
        altriRotti && t(serviziRotti || deployFalliti ? 'home.v.altriRotti' : 'home.v.problemiGravi', { n: altriRotti }),
      ].filter(Boolean)
      return { livello: 'crit', forte: pezzi.join(', '), resto: resto() }
    }
    if (daGuardare) return { livello: 'warn', forte: t('home.v.nienteRotto'), resto: resto() }
    if (vociSpesa && !rilasciati) return { livello: 'warn', forte: t('home.v.nienteRotto'), resto: resto() }
    if (rilasciati) return { livello: 'info', forte: t('home.v.nienteRotto'), resto: resto() }
    return seTuttoLetto({ livello: 'ok', forte: t('home.v.tuttoOk'), resto: '' }, statusError || nonLette.length || scopertaParziale, t)
  })()

  const etichetta = (r) => {
    if (r.kind === 'deploy') return r.livello === 'crit' ? t('home.pill.deployFallito') : t('home.pill.deploy')
    if (r.level === 'fixed') return t('home.pill.rilasciato')
    if (r.kind === 'budget' || r.kind === 'anomaly') return t('home.pill.spesa')
    return t(`home.liv.${r.livello}`)
  }
  const ownerLabel = (r) => (r.servizio && teamServizio(r.servizio)) || t(`home.owner.${r.owner}`)
  const { zone, casi } = useMemo(() => zoneDelMuro({ ambienti, righe, services, accountFilter }), [ambienti, righe, services, accountFilter])
  const tessere = useMemo(() => new Map(zone.flatMap((z) => z.tessere).map((x) => [x.key, x])), [zone])
  const cambiamenti = useMemo(() => righeCambiamenti({ build, storico, accountFilter }), [build, storico, accountFilter])
  // I guai di DevOps che chi guarda da Sviluppo non trova nell'elenco: sul muro restano colorati, e la
  // frase in cima lo dice, o «niente di rotto» accanto a una casella arancio sembrerebbe un errore.
  const altrui = ruolo === 'dev' ? [...tessere.values()].filter((x) => ['crit', 'warn'].includes(x.livello) && ownerServizio(x.servizio) === 'ops').length : 0

  const peggiore = casi.find((c) => c.livello === 'crit' || c.livello === 'warn') ?? null
  const chiaveAperta = scelto ?? (largo ? peggiore?.key ?? null : null)
  const caso = casi.find((c) => c.key === chiaveAperta) ?? null
  const tessera = caso ? null : tessere.get(chiaveAperta) ?? null
  const servizioAperto = caso?.servizio ?? tessera?.servizio ?? null
  const soffrono = useMemo(() => chiNeSoffre(servizioAperto, services, topo?.edges ?? null), [servizioAperto, services, topo])
  const accesi = useMemo(() => new Set((soffrono ?? []).map((v) => v.servizio).filter(Boolean)), [soffrono])
  const prima = useMemo(() => cambiatoPrima({ caso, cambiamenti, services, edges: topo?.edges ?? null }), [caso, cambiamenti, services, topo])

  const apriServizio = (s) => {
    const c = casi.find((x) => x.servizio && serviceKey(x.servizio) === serviceKey(s))
    setScelto(c?.key ?? serviceKey(s))
  }
  // Dall'elenco si apre la stessa casella del muro.
  const apri = (r) => {
    const c = casi.find((x) => x.righe.some((y) => y.id === r.id))
    if (c) return setScelto(c.key)
    if (r.to) navigate(r.to)
  }

  const pannello = (caso || tessera) && (
    <Caso
      key={chiaveAperta}
      caso={caso}
      tessera={tessera}
      soffrono={soffrono}
      prima={prima}
      etichetta={etichetta}
      sottotitolo={[
        servizioAperto?.account?.label ?? caso?.righe[0]?.accountLabel,
        servizioAperto?.type ? tipo(servizioAperto.type, t) : caso ? t(`now.kind.${caso.righe[0].kind}`) : null,
        caso ? ownerLabel(caso.righe[0]) : null,
      ].filter(Boolean).join(' · ')}
      onChiudi={scelto ? () => setScelto(null) : null}
      onServizio={apriServizio}
      onScheda={(s, tab) => onApriServizio?.(s, tab)}
      onVai={navigate}
      t={t}
      lang={lang}
    />
  )

  const tempo = useMemo(() => {
    const { da, now, fino, corsie } = corsieDelTempo({ deploys: deploys ?? {}, crons: corse?.crons ?? [], accountFilter, ore: ORE, avanti: 3 })
    const secchi = storicoPer(storico, accountFilter)?.secchi ?? []
    const mezzora = 30 * 60_000
    // I secchi dello storico coprono le 24 ore che finiscono adesso, dal piu' vecchio.
    const stato = secchi.map((f, i) => ({ da: now - (secchi.length - i) * mezzora, a: now - (secchi.length - i - 1) * mezzora, livello: f?.livello ?? 'off', motivi: f?.motivi ?? [] }))
    const eventi = (ty) => corsie.filter((c) => c.tipo === ty).flatMap((c) => c.eventi.map((e) => ({ ...e, nome: c.nome, corsia: c })))
    return {
      da,
      now,
      fino,
      corsie: [
        { key: 'stato', nome: t('striscia.stato'), stato },
        { key: 'deploy', nome: t(deploysErrore && !deploys ? 'striscia.rilasciNonLetti' : 'striscia.rilasci'), eventi: eventi('deploy') },
        { key: 'cron', nome: t(!corse ? 'striscia.cronAttesa' : corse.nonLette ? 'striscia.cronNonLetti' : 'striscia.cron'), eventi: eventi('cron') },
      ],
    }
  }, [deploys, deploysErrore, corse, storico, accountFilter, t])
  const apriSegno = (g) => {
    const e = g.eventi.find((x) => x.livello === g.livello) ?? g.eventi[0]
    navigate(e.corsia.tipo === 'cron' ? `/cron?cron=${encodeURIComponent(e.corsia.cron)}` : `/deploy?service=${encodeURIComponent(e.corsia.nome)}`)
  }

  const [spesaAperta, setSpesaAperta] = useState(false)

  // Lo stato dei servizi non si e' mai letto: senza, il muro non esiste. Resta quello che si sa (i
  // rilasci, i cron) nella striscia sotto.
  const cieca = Boolean(statusError && !statusReady)
  const vuota = statusReady && !services.length && !righe.length && !scopertaParziale

  return (
    <>
      {cieca ? (
        <NonLetto cosa="servizi" errore={statusError} t={t} />
      ) : (
        <Verdetto
          livello={verdetto.livello}
          forte={verdetto.forte}
          resto={verdetto.resto}
          dettaglio={verdetto.dettaglio ?? (altrui ? t('home.altrui', { n: altrui }) : t(`home.ruolo.${ruolo}`))}
        />
      )}

      {!cieca && statusError && <div className="ui-readwarn">{statusError}</div>}
      {!cieca && nonLette.length > 0 && <div className="ui-readwarn">{t('now.partial')} {nonLette.join(' · ')}</div>}

      {solo ? (
        <>
          <PannelloAree conta={contaPerArea(righe)} area={area} onArea={(a) => setArea((x) => (x === a ? null : a))} t={t} />
          <Elenco {...{ righe, area, inSpesa, etichetta, ownerLabel, apri, inAttesa, spesaAperta, setSpesaAperta, t }} />
        </>
      ) : (
        <>
          {!cieca && !vuota && <div className={`mu-sala${pannello || largo ? '' : ' mu-sola'}`}>
            <div className="mu-sinistra">
              {inAttesa && zone.length === 0 ? (
                <div className="mu mu-attesa" aria-hidden="true">
                  {[0, 1, 2].map((i) => (
                    <section key={i} className="mu-zona" />
                  ))}
                </div>
              ) : (
                <Muro
                  zone={zone}
                  aperto={chiaveAperta}
                  soffrono={accesi}
                  onCaso={(c) => setScelto(c.key)}
                  onServizio={(x) => setScelto(x.key)}
                  onZona={(k) => onAmbiente?.(k)}
                  tipoLabel={(ty) => tipo(ty, t)}
                  etichetta={etichetta}
                  t={t}
                />
              )}
              {ruolo === 'ops' && (vociSpesa > 0 || spesaOggi != null || loginFalliti > 0) && (
                <div className="mu-altrove">
                  {(vociSpesa > 0 || spesaOggi != null) && (
                    <button type="button" onClick={() => navigate('/soldi')}>
                      <b>{t('posto.soldi')}</b>
                      <span>{[vociSpesa ? t('muro.vociSpesa', { n: vociSpesa }) : null, spesaOggi != null ? t('muro.spesaOggi', { usd: spesaOggi }) : null].filter(Boolean).join(', ')}</span>
                      <ArrowRightOutlined aria-hidden="true" />
                    </button>
                  )}
                  {loginFalliti > 0 && (
                    <button type="button" onClick={() => navigate('/accessi')}>
                      <b>{t('posto.accessi')}</b>
                      <span>{t('muro.loginFalliti', { n: loginFalliti })}</span>
                      <ArrowRightOutlined aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>
            {largo && (pannello || <Calma attesa={!statusReady} cambiamenti={cambiamenti} t={t} />)}
          </div>}
          <Sezione titolo={t('striscia.titolo')} sotto={t('striscia.sotto')} extra={<button type="button" className="ui-kbd" onClick={() => navigate('/tempo')}>{t('striscia.apri')}</button>}>
            <Striscia {...tempo} stretto={!largo} onSegno={apriSegno} t={t} />
          </Sezione>
        </>
      )}

      {/* Sull'elenco e sul telefono il caso non ha un posto fisso accanto: si apre sopra. */}
      {(solo || !largo) && (
        <Drawer aperto={Boolean(scelto && pannello)} onChiudi={() => setScelto(null)} titolo={caso?.titolo ?? tessera?.nome} etichettaChiudi={t('ui.chiudi')} nudo>
          {pannello}
        </Drawer>
      )}
    </>
  )
}

function tipo(ty, t) {
  const k = `type.${ty}`
  const l = t(k)
  return l === k ? ty : l
}

// Niente da sistemare: il posto del caso non resta vuoto, dice cosa e' cambiato oggi. E' la prima cosa
// che si guarda quando tutto e' verde e qualcuno chiede «ma avete rilasciato?».
function Calma({ attesa, cambiamenti, t }) {
  return (
    <aside className={`ca ca-${attesa ? 'off' : 'ok'}`} data-view="caso">
      <header>
        <h2>{attesa ? t('home.v.attesa') : t('caso.calma')}</h2>
        <p>{attesa ? t('caso.attesa') : t('caso.calmaSotto')}</p>
      </header>
      {!attesa && (
        <div className="ca-corpo">
          <section>
            <h3>{t('home.cambiato')}</h3>
            {cambiamenti.length === 0 && <p className="ca-anche">{t('home.nienteCambiato')}</p>}
            <ul className="ca-prima">
              {cambiamenti.slice(0, 7).map((e) => (
                <li key={e.key}>
                  <time>{new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</time>
                  <span>
                    <b className={`ui-t-${e.livello}`}>{t(`home.ev.${e.etichetta}`)}</b> {e.servizio} <small>{e.env}</small>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </aside>
  )
}

// I guai in fila, dal piu' grave. La spesa sta sotto, chiusa: costi e budget non sono un guasto, e in
// fila ai servizi rotti non si capiva piu' cosa fermava qualcosa e cosa no.
function Elenco({ righe, area, inSpesa, etichetta, ownerLabel, apri, inAttesa, spesaAperta, setSpesaAperta, t }) {
  const filtrate = righe.filter((r) => !area || areaDi(r) === area)
  const spesaInLista = area === 'spesa'
  const principali = spesaInLista ? filtrate : filtrate.filter((r) => !inSpesa(r))
  const spese = area ? [] : filtrate.filter(inSpesa)
  // Teste di famiglia per account, come nella lista dei servizi: senza, il nome tagliato in fondo
  // perdeva la parte che distingue una riga dall'altra.
  const famiglie = famiglieDelleRighe(filtrate)
  const riga = (r) => (
    <RigaProblema
      key={r.id}
      data-signal={r.kind}
      data-service={r.servizio?.name}
      livello={r.livello}
      etichetta={etichetta(r)}
      icona={r.servizio?.type ?? r.kind}
      nome={<NomeLungo {...nomeDivisoInFamiglia(r, famiglie)} title={r.title} />}
      sotto={[r.accountLabel, r.servizio?.type ? tipo(r.servizio.type, t) : t(`now.kind.${r.kind}`)].filter(Boolean).join(' · ')}
      cosa={r.detail || t(`now.kind.${r.kind}`)}
      owner={ownerLabel(r)}
      quando={r.when ? fmtAgo(r.when, t) : t('now.ongoing')}
      serie={r.serie}
      stretta
      azione={t('home.cosaFare')}
      onApri={() => apri(r)}
    />
  )
  return (
    <>
      <Sezione titolo={t('home.daSistemare')} sotto={t('home.daSistemareSotto')}>
        <Lista compatta griglia={COLONNE_ADESSO} vuoto={inAttesa ? t('home.inLettura') : t('home.nienteDaSistemare')}>
          {principali.map(riga)}
        </Lista>
      </Sezione>
      {spese.length > 0 && (
        <Sezione
          titolo={t('home.spesa')}
          sotto={t('home.spesaSotto', { n: spese.length })}
          extra={
            <button type="button" className="ui-kbd" aria-expanded={spesaAperta} onClick={() => setSpesaAperta((v) => !v)}>
              {spesaAperta ? t('home.spesaNascondi') : t('home.spesaMostra', { n: spese.length })}
            </button>
          }
        >
          {spesaAperta && <Lista compatta griglia={COLONNE_ADESSO}>{spese.map(riga)}</Lista>}
        </Sezione>
      )}
    </>
  )
}

// Le aree dei problemi, in cima all'elenco: per ognuna quanti, colorato dal piu' grave, e una
// barretta che dice quanto pesano i rossi sui gialli. Un'area senza problemi resta, spenta: «zero cron
// rotti» e' un'informazione, e le tessere che spariscono spostano le altre sotto il dito. Toccarne una
// filtra la lista; toccarla di nuovo toglie il filtro.
function PannelloAree({ conta, area, onArea, t }) {
  return (
    <div className="ui-aree" role="group" aria-label={t('home.aree.aria')}>
      {AREE.map((a) => {
        const { crit, warn } = conta[a]
        const n = crit + warn
        const livello = crit ? 'crit' : warn ? 'warn' : null
        return (
          <button key={a} type="button" className={`ui-area${n ? '' : ' ui-area-zero'}`} aria-pressed={area === a} onClick={() => onArea(a)} disabled={!n}>
            <span className="ui-area-et">{t(`home.aree.${a}`)}</span>
            <b className={livello ? `ui-t-${livello}` : undefined}>{n}</b>
            <span className="ui-area-barra" aria-hidden="true">
              {crit > 0 && <i className="ui-bg-crit" style={{ flex: crit }} />}
              {warn > 0 && <i className="ui-bg-warn" style={{ flex: warn }} />}
            </span>
            <small>{n ? [crit ? t('home.aree.rotti', { n: crit }) : null, warn ? t('home.aree.guardare', { n: warn }) : null].filter(Boolean).join(' · ') : t('home.aree.niente')}</small>
          </button>
        )
      })}
    </div>
  )
}
