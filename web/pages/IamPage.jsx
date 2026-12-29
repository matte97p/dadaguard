import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Attesa, NonLetto, Tabs, Verdetto } from '../ui/index.js'
import Coda from '../components/Coda.jsx'
import { ChiArriva, ChiHaPolicy } from '../components/Permessi.jsx'
import { perAccount, personeEGruppi, soloDegliAccount } from '../chiPuo.js'
import { cercaNeiGruppi } from '../vociAccessi.js'
import { fmtAgo } from '../format.js'
import { leggi } from './spesaKit.js'
import './accessi.css'

// «Chi puo' entrare»: per persona (cosa puo' fare Tizio), per risorsa (chi arriva a questo database) e per permesso
// (chi ha questa policy). Tutto in sola lettura.

// Le viste di prima: `sso` elencava i permessi del portale con dentro le persone, che ora sono le righe.
const VISTE = { sso: 'persone', persone: 'persone', resource: 'resource', policy: 'policy' }

export default function IamPage({ services = [], accountFilter = [], t = (k) => k, lang }) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [r, setR] = useState({})
  // La ricerca sta nell'indirizzo, come nelle altre pagine: resta dopo una ricarica e si manda come link.
  const query = params.get('q') ?? ''
  // La voce chiesta da un link di prima (`needle`, `arn`) o di adesso (`voce`). Si tiene: una risorsa fuori dall'elenco
  // resterebbe senza riga appena se ne apre un'altra.
  const [chiesta] = useState(() => {
    const nome = params.get('needle') ?? params.get('arn')
    return nome ? `${params.get('account') ?? ''}|${nome}` : params.get('voce')
  })

  useEffect(() => {
    let vivo = true
    setR({})
    const prendi = (k, url) => leggi(url, (x) => vivo && (setR((p) => ({ ...p, [k]: x })), true))
    prendi('mappa', '/api/accessi/mappa?ore=168')
    prendi('sso', '/api/iam/sso')
    prendi('policies', `/api/iam/policies?lang=${lang ?? ''}`)
    return () => {
      vivo = false
    }
  }, [lang])

  const mappa = r.mappa?.dati
  const sso = r.sso?.dati
  const chi = useMemo(() => soloDegliAccount(personeEGruppi({ mappa, sso }), accountFilter), [mappa, sso, accountFilter])
  const vista = VISTE[params.get('view')] ?? 'persone'
  const pronta = vista === 'resource' || (vista === 'policy' ? r.policies : r.mappa && r.sso)

  // Un account scelto in alto vale anche qui; per le persone vedi `soloDegliAccount`.
  const passa = (k) => k == null || !accountFilter?.length || accountFilter.includes(k)
  const gruppi =
    vista === 'policy' ? gruppiPolicy(r.policies?.dati, passa, t) : vista === 'resource' ? gruppiRisorse(services.filter((s) => passa(s.account?.key)), chiesta, t) : gruppiPersone(chi, t)

  const fonti = mappa?.fonti ?? {}
  // `available: false` = nessuno dei nostri account vede Identity Center: una cosa che non si sa, non un errore.
  const senzaPortale = sso && !sso.available && !fonti.sso?.ok
  const errori = [
    r.sso?.errore && t('accessi.mappa.fonteRotta', { fonte: 'Identity Center', motivo: r.sso.errore }),
    r.mappa?.errore && t('accessi.mappa.fonteRotta', { fonte: 'Teleport', motivo: r.mappa.errore }),
    fonti.ruoli?.assente && t('accessi.mappa.senzaMappa', { param: fonti.ruoli.assente }),
    fonti.ruoli?.errore && t('accessi.mappa.fonteRotta', { fonte: 'SSM', motivo: fonti.ruoli.errore }),
    fonti.sso?.errore && t('accessi.mappa.fonteRotta', { fonte: 'Identity Center', motivo: fonti.sso.errore }),
    fonti.teleport?.errore && t('accessi.mappa.fonteRotta', { fonte: 'Teleport', motivo: fonti.teleport.errore }),
    ...(vista === 'policy' ? [r.policies?.errore, ...(r.policies?.dati?.accounts ?? []).filter((a) => a.error).map((a) => `${a.label}: ${a.error}`)] : []),
  ].filter(Boolean)

  const admin = chi.persone.filter((p) => p.admin.length).length
  const muta = r.sso?.errore && r.mappa?.errore
  // Con una fonte sola il conto e' parziale: il numero si dice quando ci sono tutte e due.
  const verdetto = chi.persone.length && r.sso && r.mappa
    ? { forte: t('iam.v.persone', { n: chi.persone.length }), resto: admin ? `, ${t('iam.v.admin', { n: admin })}` : null }
    : !r.sso || !r.mappa
      ? { resto: t('iam.loading') }
      : errori.length
        ? { livello: 'warn', forte: t('nonLetto.permessi') }
        : { resto: t('iam.v.nessuno') }

  const cambia = (view) => setParams(view === 'persone' ? {} : { view }, { replace: true })
  const indirizzo = ({ voce, q = query }) => setParams({ ...(vista === 'persone' ? {} : { view: vista }), ...(q ? { q } : {}), ...(voce ? { voce } : {}) }, { replace: true })
  const viste = cercaNeiGruppi(gruppi, query)
  const vuoto = query.trim() ? t('accessi.nessunRisultato') : vista === 'policy' ? t('iam.none') : vista === 'resource' ? t('iam.nothing') : senzaPortale ? t('iam.ssoNone') : t('accessi.mappa.vuoto')

  return (
    <div className="so-col">
      {muta ? <NonLetto cosa="permessi" errore={r.sso.errore} t={t} /> : <Verdetto {...verdetto} dettaglio={mappa?.configurato ? t('iam.v.conTeleport') : t('iam.v.soloPortale')} />}
      {!muta &&
        errori.map((e) => (
          <div key={e} className="ui-readwarn">
            {e}
          </div>
        ))}
      <div className="ac-filtri">
        <Tabs voci={['persone', 'resource', 'policy'].map((k) => ({ key: k, label: t(`iam.tab.${k}`) }))} attiva={vista} onCambia={cambia} />
        <input type="search" className="ui-campo" placeholder={t(`iam.cerca.${vista}`)} aria-label={t(`iam.cerca.${vista}`)} value={query} onChange={(e) => indirizzo({ q: e.target.value, voce: params.get('voce') })} />
      </div>
      {!pronta && <Attesa />}
      {pronta && (
        <Coda
          key={vista}
          gruppi={viste}
          iniziale={params.get('voce') ?? chiesta}
          onScelta={(voce) => indirizzo({ voce })}
          onVai={navigate}
          vuoto={errori.length && !query.trim() ? null : <p className="ui-note">{vuoto}</p>}
          t={t}
        />
      )}
    </div>
  )
}

// ── Per persona ──
function gruppiPersone({ persone, gruppi, team }, t) {
  const account = (permessi) => perAccount(permessi).map((a) => ({ id: a.account, meta: a.nomi.join(', ') }))
  const voce = (p) => {
    const conti = perAccount(p.permessi)
    const dove = [conti.length ? t('iam.account', { n: conti.length, nomi: conti.map((c) => c.account).join(', ') }) : null, p.ruoli?.length ? t('iam.ruoliN', { n: p.ruoli.length }) : null].filter(Boolean)
    return {
      key: `persona:${p.nome}`,
      livello: p.admin.length ? 'warn' : 'off',
      etichetta: p.admin.length ? t('iam.amministratore') : t('accessi.g.persona'),
      icona: 'iam',
      nome: p.nome,
      sotto: dove.join(' · ') || t('iam.nessunAccesso'),
      dove: [...(p.teams ?? []), ...(p.gruppiSso ?? [])].join(', ') || t('accessi.g.persona'),
      quando: p.ultimoLogin ? fmtAgo(p.ultimoLogin, t) : null,
      cosa: p.admin.length ? t('iam.puoTutto', { nomi: p.admin.join(', ') }) : dove.length ? t('iam.entraIn', { dove: dove.join(', ') }) : t('iam.nessunAccesso'),
      perche: p.soloSso ? t('iam.soloPortale') : null,
      elenchi: [
        { titolo: t('iam.portale'), righe: account(p.permessi) },
        { titolo: t('iam.teleport'), righe: (p.ruoli ?? []).map((x) => ({ id: x })), mono: true },
        { titolo: t('accessi.mappa.col.team'), righe: (p.teams ?? []).map((x) => ({ id: x, meta: (p.teamsSenzaRuoli ?? []).includes(x) ? t('accessi.mappa.soloRepo') : null })) },
        { titolo: t('iam.gruppiPortale'), righe: (p.gruppiSso ?? []).map((x) => ({ id: x })) },
      ],
    }
  }
  return [
    { key: 'admin', titolo: t('iam.g.admin'), sotto: t('iam.g.adminSotto'), voci: persone.filter((p) => p.admin.length).map(voce), quante: 10 },
    { key: 'altri', titolo: t(persone.some((p) => p.admin.length) ? 'iam.g.altri' : 'accessi.g.persone'), voci: persone.filter((p) => !p.admin.length).map(voce), quante: 12 },
    {
      key: 'gruppi',
      titolo: t('iam.g.muti'),
      sotto: t('iam.g.mutiSotto'),
      voci: gruppi.map((g) => ({
        key: `gruppo:${g.nome}`,
        livello: 'warn',
        etichetta: t('iam.group'),
        icona: 'iam',
        nome: g.nome,
        sotto: perAccount(g.permessi).map((a) => a.account).join(', '),
        cosa: t('iam.gruppoMuto'),
        elenchi: [{ titolo: t('iam.portale'), righe: account(g.permessi) }],
      })),
    },
    {
      key: 'team',
      titolo: t('iam.g.team'),
      sotto: t('iam.g.teamSotto'),
      voci: team.map((x) => ({
        key: `team:${x.team}`,
        livello: 'off',
        etichetta: 'Team',
        icona: 'iam',
        nome: x.team,
        sotto: x.soloRepo ? t('accessi.mappa.soloRepo') : t('iam.ruoliN', { n: x.ruoli?.length ?? 0 }),
        quando: t('accessi.personeN', { n: x.membri?.length ?? 0 }),
        cosa: x.soloRepo ? t('iam.teamRepo') : t('iam.teamApre', { n: x.ruoli?.length ?? 0 }),
        elenchi: [
          { titolo: t('accessi.mappa.col.ruoli'), righe: (x.ruoli ?? []).map((n) => ({ id: n })), mono: true },
          { titolo: t('accessi.mappa.col.membri'), righe: (x.membri ?? []).map((n) => ({ id: n })), nota: x.membri?.length ? null : t('accessi.mappa.nessunMembro') },
        ],
      })),
    },
  ]
}

// ── Per risorsa ── Chi ci arriva si legge aprendo la scheda: e' una lettura per risorsa.
function gruppiRisorse(services, chiesta, t) {
  const voce = (account, etichetta, nome, tipo) => ({
    key: `${account}|${nome}`,
    livello: 'off',
    etichetta,
    icona: tipo ?? 'secret',
    nome,
    sotto: [tipo, etichetta].filter(Boolean).join(' · '),
    cosa: t('iam.chiCiArriva', { nome }),
    senzaTitolo: true,
    corpo: <ChiArriva account={account} risorsa={nome} t={t} />,
  })
  const m = new Map()
  for (const s of services) {
    const k = s.account?.key ?? '__none__'
    if (!m.has(k)) m.set(k, { key: k, titolo: s.account?.label ?? t('iam.senzaAccount'), voci: [], quante: 10 })
    m.get(k).voci.push(voce(k, s.account?.label ?? '', s.name, s.type))
  }
  const gruppi = [...m.values()]
  // Un link puo' chiedere una risorsa che non e' un servizio dell'elenco (un secret, un bucket): sta in cima, da sola.
  if (chiesta && chiesta.includes('|') && !chiesta.includes('|arn:') && !gruppi.some((g) => g.voci.some((v) => v.key === chiesta))) {
    const i = chiesta.indexOf('|')
    gruppi.unshift({ key: 'chiesta', titolo: t('iam.g.chiesta'), voci: [voce(chiesta.slice(0, i), m.get(chiesta.slice(0, i))?.titolo ?? '', chiesta.slice(i + 1), null)] })
  }
  return gruppi
}

// ── Per permesso ──
const gruppiPolicy = (dati, passa, t) =>
  (dati?.accounts ?? [])
    .filter((a) => passa(a.account))
    .map((a) => ({
      key: a.account,
      titolo: a.label,
      quante: 10,
      voci: (a.policies ?? []).map((p) => ({
        key: `${a.account}|${p.arn}`,
        livello: 'off',
        etichetta: a.label,
        icona: 'secret',
        nome: p.name,
        sotto: t('iam.attachments', { n: p.attachments }),
        dove: t('iam.policy'),
        cosa: t('iam.attachments', { n: p.attachments }),
        senzaTitolo: true,
        corpo: <ChiHaPolicy account={a.account} arn={p.arn} t={t} />,
      })),
    }))
