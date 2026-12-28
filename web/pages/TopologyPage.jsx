import { useEffect, useMemo, useState } from 'react'
import { ReactFlow, Background, Controls } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Verdetto, NonLetto, Vista, Pill, Dot } from '../ui/index.js'
import { livelloServizio } from '../adattatori.js'
import './ops.css'
import { TIPI_NODO } from '../components/TopoNode.jsx'
import { SyncOutlined, RightOutlined, LeftOutlined } from '@ant-design/icons'
import { FONT, SPACE, MONO } from '../theme.js'
import { buildMap, buildGroup, rollup, repliche, topologyNodeId, chiaveDi, acctKey, acctLabel, STATUS_COLOR, VIA } from '../topoGraph.js'
import { familyPrefixes, serviceKey } from '../serviceName.js'
import { rischi as calcolaRischi, usiDiretti, impatto } from '../topoImpact.js'
import Loading from '../components/Loading.jsx'
import { raggruppaLetture, serviziNonLetti } from '../../shared/letture.js'


// --- Vista «Rete»: dove VIVE ogni risorsa (VPC → subnet → zona), con le stesse card della mappa. ---
//
// Sono due domande diverse e per questo restano due lenti: «chi chiama chi» (Dipendenze) e «dove sta»
// (Rete). Ma il linguaggio visivo deve essere uno: prima questa vista disegnava i servizi come div con
// stili scritti a mano, senza icona, senza tipo e senza stato, quindi la stessa risorsa aveva due facce
// nella stessa pagina. Ora sono le card del secondo livello, e il colore è quello dei check.
function buildNetworkGraph(net, t, statoDi = new Map()) {
  const gruppi = []
  for (const acc of net.accounts ?? []) {
    for (const v of acc.vpcs ?? []) {
      const egress = [v.igw ? 'IGW' : null, v.nat > 0 ? `NAT×${v.nat}` : null, v.nat === null || v.igw === null ? t('topo.netEgressUnread') : null].filter(Boolean).join(' · ')
      const risorse = (v.subnets ?? []).flatMap((sn) =>
        (sn.services ?? []).map((x) => ({
          // Il payload della rete portava solo i nomi: ora porta anche il tipo, che è quello che serve
          // per l'icona e per non far sembrare tutto la stessa cosa.
          nome: typeof x === 'string' ? x : x.name,
          tipo: typeof x === 'string' ? null : x.type,
          zona: [sn.name || sn.id, sn.az, t(sn.public ? 'topo.subnetPublic' : 'topo.subnetPrivate')].filter(Boolean).join(' · '),
          az: sn.az ?? null,
        })),
      )
      gruppi.push({
        id: `vpc:${acc.account}:${v.id}`,
        account: acc.account,
        titolo: v.name || v.id,
        sotto: [acc.label, v.cidr, egress ? t('topo.esceDa', { egress }) : null].filter(Boolean).join(' · '),
        colore: acc.color || 'var(--off)',
        risorse,
      })
    }
    // Due gruppi, perché sono due fatti: «non è in una VPC» lo ha detto AWS, «non letta» vuol dire che non si sa.
    for (const [id, elenco, chiave] of [
      ['novpc', acc.noVpc ?? [], 'topo.noVpc'],
      ['nonletti', acc.nonLetti ?? [], 'topo.netUnread'],
    ]) {
      if (!elenco.length) continue
      gruppi.push({
        id: `${id}:${acc.account}`,
        account: acc.account,
        titolo: t(chiave),
        sotto: `${acc.label} · ${t(`${chiave}Sub`)}`,
        colore: acc.color || 'var(--off)',
        tratteggiato: true,
        risorse: elenco.map((x) => ({
          nome: typeof x === 'string' ? x : x.name,
          tipo: typeof x === 'string' ? null : x.type,
          zona: null,
          az: null,
        })),
      })
    }
  }

  const GW = 268
  const TESTA = 52
  const RIGA = 62
  const CODA = 14
  const GAPX = 40
  const nodes = []
  let x = 0
  for (const g of gruppi) {
    const prefissi = familyPrefixes(g.risorse.map((r) => r.nome))
    nodes.push({
      id: g.id,
      position: { x, y: 0 },
      data: { label: '' },
      draggable: false,
      selectable: false,
      style: {
        width: GW,
        height: TESTA + Math.max(1, g.risorse.length) * RIGA + CODA,
        borderRadius: 12,
        border: `1.5px ${g.tratteggiato ? 'dashed' : 'solid'} ${g.colore}`,
        background: 'var(--panel)',
      },
    })
    nodes.push({
      id: `${g.id}::h`,
      parentId: g.id,
      extent: 'parent',
      draggable: false,
      selectable: false,
      position: { x: 12, y: 10 },
      data: {
        label: (
          <div className="dg-topo-rete" title={g.sotto} style={{ width: GW - 34 }}>
            <div style={{ fontWeight: 650, fontSize: FONT.small }}>{g.titolo}</div>
            <div style={{ fontSize: FONT.micro, opacity: 0.7 }}>{g.sotto}</div>
          </div>
        ),
      },
      style: { border: 'none', background: 'transparent', padding: 0, width: GW - 24 },
    })
    g.risorse.forEach((r, i) => {
      const vero = statoDi.get(`${g.account}::${r.nome}`)
      nodes.push({
        id: `${g.id}::${r.nome}`,
        parentId: g.id,
        extent: 'parent',
        draggable: false,
        type: 'svc',
        position: { x: 14, y: TESTA + i * RIGA },
        style: { width: GW - 28, height: 52 },
        data: {
          name: r.nome,
          prefissi,
          type: r.tipo ?? vero?.type ?? null,
          // Lo stato viene dai check, come sulla mappa: una risorsa giù dentro la sua subnet è
          // l'informazione per cui vale la pena guardare questa vista quando qualcosa non va.
          color: STATUS_COLOR[vero?.overall] ?? STATUS_COLOR.unknown,
          repliche: vero ? repliche(vero) : null,
          meta: [r.tipo ?? vero?.type, r.az].filter(Boolean).join(' · '),
          title: [r.nome, r.zona].filter(Boolean).join('\n'),
          servizio: vero ?? null,
        },
      })
    })
    x += GW + GAPX
  }
  return {
    nodes,
    hasData: gruppi.length > 0,
    reti: gruppi.filter((g) => g.id.startsWith('vpc:')).length,
    fuori: gruppi.filter((g) => g.id.startsWith('novpc:')).reduce((n, g) => n + g.risorse.length, 0),
  }
}

const STRETTO = () => window.matchMedia?.('(max-width: 860px)').matches ?? false
const CANVAS = {
  // Alta quanto basta: a `calc(100vh - 300px)` su uno schermo grande erano 1200px per un disegno alto
  // 300, e la mappa galleggiava in mezzo al vuoto con i box piccoli in un angolo.
  height: 'min(calc(100vh - 320px), 620px)',
  minHeight: 420,
  border: '1px solid var(--line)',
  borderRadius: 'var(--r)',
  position: 'relative',
  background: 'var(--bg)',
}

// Il PANNELLO a destra: cosa si sa di ciò che è selezionato. È l'innesto che tutti gli strumenti seri
// hanno (Kiali, Datadog, Workload Discovery) e che qui mancava: senza, tutto quello che si vuole dire
// deve stare sulla card, e una card che dice tutto non si legge.
function Pannello({ scelto, servizi, topo, rischi, t, onApri, onApriServizio }) {
  if (!scelto) {
    return (
      <div className="dg-topo-panel">
        <span className="ui-mute">{t('topo.panel.hint')}</span>
      </div>
    )
  }
  if (scelto.tipo === 'gruppo') {
    const r = rollup(scelto.membri, Date.now(), rischi)
    return (
      <div className="dg-topo-panel">
        <Pill livello={r.problemi ? 'crit' : r.aRischio ? 'warn' : 'ok'}>
          {r.problemi ? t('topo.panel.problems', { n: r.problemi }) : r.aRischio ? t('topo.g.risk', { n: r.aRischio }) : t('topo.g.noProblems')}
        </Pill>
        <div className="dg-topo-panel-title">{scelto.titolo}</div>
        <span className="ui-mute">{t('topo.panel.members', { n: r.membri })}</span>
        {r.aRischio > 0 && (
          <span className="ui-t-warn">
            {t('topo.g.risk', { n: r.aRischio })}: {r.causa}
          </span>
        )}
        <button type="button" className="ui-azione" onClick={() => onApri(scelto.key)}>
          {t('topo.panel.open')} <RightOutlined aria-hidden="true" />
        </button>
        <div className="dg-topo-panel-list">
          {/* La chiave è l'identità della RISORSA, non quella del nodo: sotto un nodo `account::nome`
              possono stare più risorse omonime, e due righe con la stessa chiave lasciano una riga
              appesa quando la lista si accorcia (vedi web/serviceName.js). */}
          {scelto.membri.map((s) => (
            <div key={s.esterno ? s.esterno.id : serviceKey(s)} className="dg-topo-panel-row">
              <Dot livello={livelloServizio(s)} />
              <span className="ui-mono" style={{ fontSize: 12.5 }}>
                {s.name}
              </span>
              <small className="ui-faint">{s.type}</small>
            </div>
          ))}
        </div>
      </div>
    )
  }

  // Una RISORSA: lo stato, e le relazioni dedotte con la loro provenienza. La provenienza si dice
  // sempre, perché «citato in una env var» e «un load balancer instrada qui» sono due cose diverse e
  // solo una delle due è un flusso.
  const s = scelto.servizio
  const chiave = chiaveDi(s)
  const entranti = (topo.edges ?? []).filter((e) => e.target === chiave)
  const uscenti = (topo.edges ?? []).filter((e) => e.source === chiave)
  // Anche i nodi che non sono servizi nostri (un sistema di terzi, una coda non dichiarata) hanno un
  // nome: senza, nel pannello delle relazioni compariva l'identificativo grezzo `ext:host:…`.
  const nomeDi = new Map([
    ...(topo.nodes ?? []).map((n) => [n.id, n.name]),
    ...(topo.extraNodes ?? []).map((n) => [n.id, n.label ?? n.id]),
  ])
  const imp = impatto(chiave, servizi, topo.edges ?? [])
  const colpe = rischi.get(chiave) ?? null
  const riga = (e, verso) => {
    const altro = verso === 'in' ? e.source : e.target
    return (
      <div key={`${verso}${e.source}${e.target}`} className="dg-topo-panel-row">
        <span />
        <span className="ui-mono" style={{ fontSize: 12.5 }}>
          {nomeDi.get(altro) ?? altro.split('::').pop()}
        </span>
        {/* La provenienza come pillola: blu quando e' un puntatore vero, neutra quando e' dedotta. */}
        <span className="ui-who">
          {(e.vias ?? []).map((v) =>
            VIA[v]?.forte ? (
              <Pill key={v} livello="info">
                {t(`topo.legend.${v}`)}
              </Pill>
            ) : (
              <b key={v}>{t(`topo.legend.${v}`)}</b>
            ),
          )}
        </span>
      </div>
    )
  }
  const elenco = (nomi) => (nomi.length > 0 ? ` ${nomi.slice(0, 6).join(', ')}${nomi.length > 6 ? '…' : ''}` : '')
  return (
    <div className="dg-topo-panel">
      {!s.esterno && <Pill livello={livelloServizio(s)}>{t(`topo.stato.${livelloServizio(s)}`)}</Pill>}
      <div className="dg-topo-panel-title ui-mono">{s.name}</div>
      <span className="ui-mute">
        {s.esterno ? (s.esterno.hosts ?? []).join(' · ') || t('topo.ext.meta') : [s.type, acctLabel(s)].filter(Boolean).join(' · ')}
      </span>
      {s.checks?.runtime?.summary && <span>{s.checks.runtime.summary}</span>}
      {/* Il salto al dettaglio del servizio (check, log, eventi): la mappa dice dove guardare, e il passo
          dopo è guardarci. Di un sistema fuori da AWS non abbiamo un dettaglio, quindi lì non si offre. */}
      {!s.esterno && onApriServizio && s.overall !== 'unknown' && (
        <button type="button" className="ui-azione" onClick={() => onApriServizio(s)}>
          {t('topo.panel.openService')} <RightOutlined aria-hidden="true" />
        </button>
      )}
      {/* LE DUE RISPOSTE per cui questa pagina esiste (vedi web/topoImpact.js): chi ne soffre se si
          ferma (nella tinta del marchio, come nel disegno), e da cosa dipende lui, che è dove si guarda quando è lui a
          non funzionare. Contano anche i rimbalzi: la dipendenza indiretta è proprio quella che a mente
          non si ricostruisce. */}
      <div className="dg-topo-panel-impact">
        <div>
          <b style={{ color: 'var(--brand)' }}>{t('topo.panel.blast', { n: imp.aValle.length })}</b>
          <span className="ui-mute">{elenco(imp.aValle)}</span>
        </div>
        <div>
          <b>{t('topo.panel.dependsOn', { n: imp.dipendenze.length })}</b>
          <span className="ui-mute">{elenco(imp.dipendenze)}</span>
        </div>
        {colpe && <div className="ui-t-warn">{t('topo.panel.riskWhy', { names: colpe.join(', ') })}</div>}
      </div>
      <div className="dg-topo-panel-list">
        {entranti.length > 0 && <div className="dg-topo-panel-sub">{t('topo.panel.in', { n: entranti.length })}</div>}
        {entranti.map((e) => riga(e, 'in'))}
        {uscenti.length > 0 && <div className="dg-topo-panel-sub">{t('topo.panel.out', { n: uscenti.length })}</div>}
        {uscenti.map((e) => riga(e, 'out'))}
        {entranti.length + uscenti.length === 0 && <small className="ui-faint">{t('topo.panel.none')}</small>}
      </div>
    </div>
  )
}

// Pagina Topologia: due lenti. «Architettura» = la mappa a gruppi, con dentro le risorse.
// «Rete» = dove vive ogni servizio (VPC → subnet) + egress. Entrambe read-only, on-demand.
// `services` arriva GIÀ filtrato dai filtri globali; la vista Rete si restringe agli stessi account.
export default function TopologyPage({ services = [], accountLabels, dark, statusReady = true, statusErrore = null, filtriAttivi = false, onApriServizio, t = (k) => k }) {
  const [view, setView] = useState('deps')
  // UN AMBIENTE PER VOLTA: due ambienti insieme sono due architetture identiche sovrapposte.
  const [conto, setConto] = useState(null)
  // Il LIVELLO: la mappa dei gruppi, oppure dentro un gruppo. È la tesi C4, un diagramma un livello,
  // ed è ciò che fa scendere un ambiente vero da 30-38 card a 6-8 box.
  const [gruppoAperto, setGruppoAperto] = useState(null)
  // Le relazioni dedotte da permessi IAM e security group: 61 secondi di chiamate AWS per due archi in
  // più. Spente finché non le si chiede.
  const [deboli, setDeboli] = useState(false)
  const [scelto, setScelto] = useState(null)
  const [topo, setTopo] = useState({ edges: [], extraNodes: [], nodes: [], unread: [] })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [net, setNet] = useState(null)
  const [netLoading, setNetLoading] = useState(false)
  const [netError, setNetError] = useState(null)

  // Di default si chiede il giro VELOCE, e non è una scorciatoia: misurato sulla flotta vera, il giro
  // completo costa 66,5 secondi contro 5,5 e porta DUE archi in più su 34. Quei 61 secondi stanno tutti
  // nelle passate IAM e security group, che deducono relazioni da un permesso o da una regola di rete,
  // vere, ma non sono un flusso. Chi le vuole le chiede con l'interruttore, sapendo cosa costano.
  useEffect(() => {
    let vivo = true
    setLoading(true)
    setError(null)
    fetch(`/api/topology?deboli=${deboli ? '1' : '0'}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => vivo && setTopo({ edges: d.edges ?? [], extraNodes: d.extraNodes ?? [], nodes: d.nodes ?? [], unread: d.unread ?? [] }))
      .catch((e) => vivo && setError(e.message))
      .finally(() => vivo && setLoading(false))
    return () => {
      vivo = false
    }
  }, [deboli])

  useEffect(() => {
    if (view !== 'net' || net) return
    setNetLoading(true)
    setNetError(null)
    fetch('/api/network')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setNet)
      .catch((e) => setNetError(e.message))
      .finally(() => setNetLoading(false))
  }, [view, net])

  const shownNet = useMemo(
    () => (!net || !accountLabels ? net : { accounts: (net.accounts ?? []).filter((a) => accountLabels.has(a.label)) }),
    [net, accountLabels],
  )
  // Era un riferimento a una variabile che non esiste più: aprire la scheda «Rete» buttava giù la pagina
  // con un ReferenceError, cioè schermo bianco.
  // Lo stato per la vista di rete, indicizzato come lo nomina il payload della rete (`account::nome`).
  const statoDiRete = useMemo(() => new Map(services.map((s) => [`${acctKey(s)}::${s.name}`, s])), [services])
  const netGraph = useMemo(() => buildNetworkGraph(shownNet ?? {}, t, statoDiRete), [shownNet, t, statoDiRete])

  // I SERVIZI della mappa vengono dal grafo, non dallo stato della flotta. È la correzione che cambia
  // l'attesa vera: `/api/status` fa gli otto check su tutti i servizi di tutti gli account e ci mette
  // decine di secondi, e finché non tornava questa pagina scriveva «Nessun servizio»: che non è
  // «non ce ne sono», è «non li ho ancora guardati», e sono due cose diverse.
  //
  // `topo.nodes` porta nome, account e tipo di ogni risorsa: basta a disegnare la mappa. Lo stato
  // (problemi, task attivi, prossima esecuzione) arriva dopo e ARRICCHISCE i box, senza bloccarli.
  // Un nodo del grafo è `account::nome`, e sotto quel nome possono stare PIÙ risorse: un servizio ECS
  // e il suo ALB, o la stessa ECS in due cluster. Il grafo le tiene insieme di proposito (gli archi si
  // deducono per nome, sul server), ma allora lo stato del nodo non può essere «l'ultimo letto», che
  // è quello che faceva una `Map` costruita così: un box verde con una risorsa giù dietro è
  // esattamente la bugia che questa pagina non deve dire. Vince il PEGGIORE.
  const SEV_NODO = { down: 0, degraded: 1, unknown: 2, up: 3, idle: 4, disabled: 5 }
  const peggiore = (a, b) => ((SEV_NODO[a?.overall] ?? 2) <= (SEV_NODO[b?.overall] ?? 2) ? a : b)
  const perChiave = useMemo(() => {
    const m = new Map()
    for (const x of services) {
      const k = topologyNodeId(x)
      m.set(k, m.has(k) ? peggiore(m.get(k), x) : x)
    }
    return m
  }, [services])
  const servizi = useMemo(() => {
    // Senza il grafo dal server si disegna la flotta, ma DEDUPLICATA per chiave di nodo: due omonimi
    // darebbero due nodi con lo stesso id a React Flow, che è la stessa classe di guaio delle chiavi
    // duplicate in una lista (un nodo di troppo, o uno che resta appeso).
    if (!topo.nodes?.length) return [...perChiave.values()]
    return topo.nodes.map((n) => {
      const vero = perChiave.get(n.id)
      if (vero) return vero
      return { name: n.name, type: n.type, account: { key: n.account, label: n.account }, overall: 'unknown' }
    })
  }, [topo, perChiave])

  const conti = useMemo(() => {
    const m = new Map()
    for (const s of servizi) {
      const k = acctKey(s)
      if (!m.has(k)) m.set(k, { key: k, label: acctLabel(s) ?? k, n: 0 })
      m.get(k).n += 1
    }
    return [...m.values()].sort((a, b) => b.n - a.n)
  }, [servizi])
  const contoAttivo = conti.some((c) => c.key === conto) ? conto : conti[0]?.key ?? null
  useEffect(() => {
    if (conto !== contoAttivo) setConto(contoAttivo)
  }, [contoAttivo])

  const serviziAmbiente = useMemo(
    () => (contoAttivo ? servizi.filter((s) => acctKey(s) === contoAttivo) : servizi),
    [servizi, contoAttivo],
  )

  // Il rischio si calcola sulla flotta INTERA, non sull'ambiente mostrato: le dipendenze cross-account
  // esistono (una lambda di staging che legge il database di produzione) e tagliarle fuori nasconderebbe
  // proprio i casi per cui si guarda un disegno invece di un elenco.
  const rischi = useMemo(() => calcolaRischi(servizi, topo.edges ?? []), [servizi, topo])
  const usi = useMemo(() => usiDiretti(topo.edges ?? []), [topo])
  const mappa = useMemo(
    () => buildMap(serviziAmbiente, topo, t, { rischi, usi, statoPronto: statusReady }),
    [serviziAmbiente, topo, t, rischi, usi, statusReady],
  )
  const dentro = useMemo(
    () => (gruppoAperto ? buildGroup(gruppoAperto, serviziAmbiente, topo, t, { rischi, usi }) : null),
    [gruppoAperto, serviziAmbiente, topo, t, rischi, usi],
  )

  const nodes = dentro ? dentro.nodes : mappa.nodes
  const edges = dentro ? dentro.edges : mappa.edges
  // `fitView` inquadra solo al mount: cambiando livello o ambiente l'insieme cambia e la vista
  // resterebbe dov'era, spesso fuori dal disegno. Rimontando su una firma si reinquadra. Nella firma c'e'
  // anche l'altezza: quando arriva lo stato i riquadri crescono di una riga e l'ultimo finiva tagliato.
  const firma = useMemo(() => `${contoAttivo}|${gruppoAperto}|${nodes.map((n) => `${n.id}:${n.style?.height ?? ''}`).join(',')}`, [contoAttivo, gruppoAperto, nodes])

  const apriGruppo = (key) => {
    setGruppoAperto(key)
    setScelto(null)
  }
  const risali = () => {
    setGruppoAperto(null)
    setScelto(null)
  }
  // La selezione tiene solo CHI è stato scelto, non una copia dei suoi dati. Teneva l'oggetto: il
  // pannello restava alla fotografia del momento del clic mentre la mappa si aggiornava, quindi cliccando
  // prima che lo stato della flotta arrivasse i pallini restavano grigi per sempre, e sembrava che di
  // quei servizi non si sapesse niente.
  const alClic = (n) => {
    if (n.type === 'gruppo') {
      setScelto({ tipo: 'gruppo', key: n.data.key })
      return
    }
    if (n.type === 'svc') setScelto({ tipo: 'risorsa', chiave: n.id })
  }

  // Il pannello si ricompone a ogni render dai dati VIVI, a partire dall'identità selezionata.
  const vivo = useMemo(() => {
    if (!scelto) return null
    if (scelto.tipo === 'gruppo') {
      const box = mappa.nodes.find((n) => n.data.key === scelto.key)
      return box ? { tipo: 'gruppo', key: scelto.key, titolo: box.data.titolo, membri: box.data.membri } : null
    }
    const dentroLista = dentro?.nodes ?? []
    const card = dentroLista.find((n) => n.id === scelto.chiave && n.type === 'svc')
    return card ? { tipo: 'risorsa', servizio: card.data.servizio } : null
  }, [scelto, mappa, dentro])

  // I selettori come pillole della nuova interfaccia (`ui-seg`), non come controlli di antd: sono due
  // scelte di vista, e devono leggersi come quelle della barra in alto.
  const seg = (voci, attiva, scegli, etichetta) => (
    <div className="ui-seg" role="group" aria-label={etichetta}>
      {voci.map((v) => (
        <button key={v.value} type="button" aria-pressed={attiva === v.value} onClick={() => scegli(v.value)}>
          {v.label}
        </button>
      ))}
    </div>
  )
  // Quanti nodi dell'ambiente hanno un problema: e' la frase del verdetto, «la mappa e' verde?», prima
  // di cominciare a cercare il rosso nel disegno.
  const livelli = serviziAmbiente.map((s) => livelloServizio(s))
  const conProblemi = livelli.filter((l) => l === 'crit' || l === 'warn').length

  const vista = (
    <Vista
      nome={t('topo.title')}
      voci={['deps', 'net'].map((k) => ({ key: k, label: t(`topo.tab.${k}`) }))}
      attiva={view}
      onCambia={setView}
    />
  )
  // Nessun riquadro da disegnare perche' le letture sono cadute: non e' «nessun servizio».
  const rotta = view === 'net' ? !net && netError : !serviziAmbiente.length && (error || (!statusReady && statusErrore))
  if (rotta)
    return (
      <div className="ui-pagina">
        <NonLetto cosa={view === 'net' ? 'reti' : 'mappa'} errore={rotta} extra={vista} t={t} />
      </div>
    )
  if (view === 'deps' && statusReady && !loading && !serviziAmbiente.length)
    return (
      <div className="ui-pagina">
        <Verdetto forte={t('topo.v.vuota')} dettaglio={t('home.v.nessunoSotto')} extra={vista} />
      </div>
    )

  return (
    <div className="ui-pagina">
      <Verdetto
        livello={view !== 'deps' || !statusReady ? undefined : livelli.includes('crit') ? 'crit' : conProblemi ? 'warn' : 'ok'}
        forte={
          view === 'deps'
            ? statusReady && (conProblemi ? t('topo.v.problemi', { n: conProblemi }) : t('topo.v.nessuno'))
            : netGraph.hasData && t('topo.v.reti', { n: netGraph.reti })
        }
        resto={
          view === 'deps'
            ? statusReady
              ? ` ${t('topo.v.in', { env: conti.find((c) => c.key === contoAttivo)?.label ?? t('topo.v.mappa') })}`
              : t('topo.title')
            : netGraph.hasData
              ? netGraph.fuori > 0 && t('topo.v.fuori', { n: netGraph.fuori })
              : t('topo.title')
        }
        dettaglio={view === 'deps' ? null : t('topo.netDesc')}
        extra={vista}
      />

      {view === 'deps' ? (
        <>
          {(error || (!statusReady && statusErrore)) && (
            <div className="ui-readwarn">
              {t(error ? 'topo.senzaFrecce' : 'nonLetto.servizi')}: {error || statusErrore}
            </div>
          )}
          <div className="ui-filtri">
            {/* La mappa disegna un ambiente per volta: con «Tutti» scelto in alto si dice quale. */}
            {conti.length > 1 &&
              seg(
                conti.map((c) => ({ value: c.key, label: `${c.label} · ${c.n}` })),
                contoAttivo,
                (v) => {
                  setConto(v)
                  risali()
                },
                t('topo.ambiente'),
              )}
            {gruppoAperto ? (
              <>
                <button type="button" className="ui-azione" onClick={risali}>
                  <LeftOutlined aria-hidden="true" /> {t('topo.crumb.back')}
                </button>
                <span>
                  {t('topo.crumb.map')} / <b style={{ color: 'var(--ink)' }}>{t(`topo.g.${gruppoAperto}`)}</b>
                </span>
              </>
            ) : (
              <span>{t('topo.mapHint')}</span>
            )}
            {/* I filtri della barra restringono le altre pagine, non questa: qui il disegno è
                l'ambiente intero, perché un'architettura con metà dei nodi via non è un'architettura.
                Dirlo evita la domanda «perché vedo anche quello che ho filtrato». */}
            {filtriAttivi && <span className="ui-faint">{t('topo.filtersIgnored')}</span>}
            {/* Una freccia che manca perché AWS non ha risposto è uguale a una freccia che non esiste. */}
            {topo.unread.length > 0 && (
              <span className="ui-faint" role="status" title={raggruppaLetture(topo.unread).map((g) => `${g.what} · ${g.account ?? '?'} · ${g.reason} · ${g.services.length || '*'}`).join('\n')}>
                {serviziNonLetti(topo.unread) ? t('topo.unread', { n: serviziNonLetti(topo.unread) }) : t('topo.unreadShared')}
              </span>
            )}
            <label>
              <input type="checkbox" checked={deboli} onChange={(e) => setDeboli(e.target.checked)} />
              {t(deboli ? 'topo.weak.on' : 'topo.weak.off')}
            </label>
          </div>

          {/* La mappa NON aspetta gli archi. I box vengono dai servizi, che la pagina ha già in mano;
              le relazioni arrivano da /api/topology, che su una flotta vera è un giro di decine di
              chiamate AWS (55 secondi a cache fredda, misurati). Prima la pagina restava sullo spinner
              per tutto quel tempo e si leggeva come «carica all'infinito»: ora il disegno c'è subito e
              le frecce compaiono quando arrivano, con una riga che dice che stanno arrivando. */}
          {serviziAmbiente.length === 0 ? (
            <div style={{ ...CANVAS, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {loading || !statusReady ? (
                <Loading text={t('topo.loading')} />
              ) : (
                <div className="ui-vuoto">{t('topo.noServices')}</div>
              )}
            </div>
          ) : (
            <div style={{ ...CANVAS, display: 'flex', overflow: 'hidden' }}>
              <div style={{ flex: 1, position: 'relative' }}>
                {/* Due attese diverse, e si dice quale: le frecce arrivano da /api/topology, lo stato dei
                    servizi da /api/status (decine di secondi sulla flotta vera). Senza dirlo, una mappa
                    grigia con «stato non letto» su ogni riquadro si legge come un guasto del disegno. */}
                {(loading || (!statusReady && !statusErrore)) && (
                  <div className="dg-topo-loading" role="status">
                    <SyncOutlined spin style={{ marginInlineEnd: 6 }} />
                    {loading ? t(deboli ? 'topo.loadingWeak' : 'topo.loadingEdges') : t('topo.loadingState')}
                  </div>
                )}
                <ReactFlow
                  key={firma}
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={TIPI_NODO}
                  // Sul telefono si parte leggibili dal primo gruppo e si trascina: inquadrare tutto
                  // rendeva il testo di quattro pixel.
                  fitView={!STRETTO()}
                  defaultViewport={{ x: 14, y: 14, zoom: 0.95 }}
                  // Può ingrandire fino a 1,6: con `maxZoom: 1` un disegno da 1028px in una tela da 1900
                  // restava piccolo in mezzo al vuoto invece di riempirla.
                  fitViewOptions={{ padding: 0.12, maxZoom: 1.6 }}
                  minZoom={0.3}
                  colorMode={dark ? 'dark' : 'light'}
                  proOptions={{ hideAttribution: true }}
                  nodesConnectable={false}
                  nodesDraggable={false}
                  onNodeClick={(_, n) => alClic(n)}
                  onNodeDoubleClick={(_, n) => n.type === 'gruppo' && apriGruppo(n.data.key)}
                  onPaneClick={() => setScelto(null)}
                >
                  <Background variant="dots" gap={20} size={1} />
                  <Controls showInteractive={false} />
                </ReactFlow>
              </div>
              {/* Il pannello prende larghezza SOLO quando c'è qualcosa da dire: a mappa non selezionata
                  quei 280px li usa il disegno, ed è la differenza fra una tela che ci sta e una che
                  `fitView` rimpicciolisce fino a rendere il testo di dieci pixel. */}
              {vivo && (
                <Pannello
                  scelto={vivo}
                  servizi={servizi}
                  topo={topo}
                  rischi={rischi}
                  t={t}
                  onApri={apriGruppo}
                  onApriServizio={onApriServizio}
                />
              )}
            </div>
          )}
          <p className="ui-note">{t('topo.edgeHint')}</p>
        </>
      ) : (
        <>
          {netError && <div className="ui-readwarn">{netError}</div>}
          <div style={CANVAS}>
            {netLoading ? (
              <div style={{ textAlign: 'center', paddingTop: 120 }}>
                <Loading text={t('topo.netLoading')} />
              </div>
            ) : !netGraph.hasData ? (
              <div className="ui-vuoto">{t('topo.netEmpty')}</div>
            ) : (
              <ReactFlow
                nodes={netGraph.nodes}
                edges={[]}
                nodeTypes={TIPI_NODO}
                fitView={!STRETTO()}
                defaultViewport={{ x: 14, y: 14, zoom: 0.95 }}
                fitViewOptions={{ padding: 0.12, maxZoom: 1.4 }}
                nodesDraggable={false}
                nodesConnectable={false}
                colorMode={dark ? 'dark' : 'light'}
                proOptions={{ hideAttribution: true }}
                onNodeClick={(_, n) => n.type === 'svc' && n.data.servizio && onApriServizio?.(n.data.servizio)}
              >
                <Background />
                <Controls showInteractive={false} />
              </ReactFlow>
            )}
          </div>
        </>
      )}
    </div>
  )
}
