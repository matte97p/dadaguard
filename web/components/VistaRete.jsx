import { Dot, IconaTipo, NomeLungo } from '../ui/index.js'
import { tipoLabel } from './tipoLabel.js'
import './mappa.css'

// Sopra questo numero il riquadro di chi non sta in una rete parte chiuso: sul telefono sono schermate intere.
const APERTI = 12

const nomeDi = (x) => (typeof x === 'string' ? x : x.name)
const tipoDi = (x) => (typeof x === 'string' ? null : x.type)

// Dove sta ogni servizio: una scheda per rete, dentro le sue sottoreti con chi ci vive. Un elenco e non un disegno:
// fra due servizi della stessa sottorete non c'e' una freccia da seguire, c'e' un nome da trovare.
function Chi({ x, conto, statoDi, onServizio }) {
  const nome = nomeDi(x)
  const s = statoDi.get(`${conto}::${nome}`)
  const dentro = (
    <>
      <IconaTipo tipo={tipoDi(x) ?? s?.servizio?.type} />
      <NomeLungo famiglia={s?.testa} coda={s?.coda ?? nome} title={nome} />
      {s && (s.livello === 'crit' || s.livello === 'warn') && <Dot livello={s.livello} />}
    </>
  )
  return s?.servizio ? (
    <button type="button" className="mp-chi" onClick={() => onServizio(s.servizio)}>
      {dentro}
    </button>
  ) : (
    <span className="mp-chi">{dentro}</span>
  )
}

function Sottorete({ sn, conto, statoDi, onServizio, t }) {
  return (
    <div className="mp-sotto">
      <div>
        <b>{sn.name || sn.id}</b>
        <small>{[sn.az, sn.public && t('topo.subnetPublic')].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="mp-chi-fila">
        {(sn.services ?? []).length ? sn.services.map((x) => <Chi key={nomeDi(x)} x={x} conto={conto} statoDi={statoDi} onServizio={onServizio} />) : <small>{t('mp.rete.vuota')}</small>}
      </div>
    </div>
  )
}

export default function VistaRete({ conti, statoDi, onServizio, t }) {
  const comune = { statoDi, onServizio, t }
  return conti.map((a) => (
    <section key={a.account} className="mp-conto">
      <h2>{a.label}</h2>
      {(a.vpcs ?? []).map((v) => {
        const esce = [v.igw ? t('mp.rete.internet') : null, v.nat > 0 ? t('mp.rete.nat', { n: v.nat }) : null, v.nat === null || v.igw === null ? t('topo.netEgressUnread') : null].filter(Boolean)
        return (
          <article key={v.id} className="mp-rete">
            <header>
              <h3>{v.name || v.id}</h3>
              <small>{[v.cidr, esce.length ? t('topo.esceDa', { egress: esce.join(', ') }) : t('mp.rete.chiusa')].filter(Boolean).join(' · ')}</small>
            </header>
            {(v.subnets ?? []).map((sn) => (
              <Sottorete key={sn.id} sn={sn} conto={a.account} {...comune} />
            ))}
          </article>
        )
      })}
      {/* Due riquadri, perche' sono due fatti: «non e' in una rete» lo dice AWS, «non letta» vuol dire che non si sa. */}
      {[
        ['topo.noVpc', a.noVpc],
        ['topo.netUnread', a.nonLetti],
      ].map(([k, elenco]) =>
        elenco?.length ? (
          <details key={k} className="mp-rete mp-fuori" open={elenco.length <= APERTI}>
            <summary>
              <h3>{t(k)}</h3>
              <small>{[t('mp.rete.quanti', { n: elenco.length }), t(`${k}Sub`)].join(' · ')}</small>
            </summary>
            {[...Map.groupBy(elenco, tipoDi)].map(([tipo, gruppo]) => (
              <div key={tipo} className="mp-sotto">
                <div>
                  <b>{tipoLabel(tipo, t)}</b>
                  <small>{t('mp.rete.quanti', { n: gruppo.length })}</small>
                </div>
                <div className="mp-chi-fila">
                  {gruppo.map((x) => (
                    <Chi key={nomeDi(x)} x={x} conto={a.account} statoDi={statoDi} onServizio={onServizio} />
                  ))}
                </div>
              </div>
            ))}
          </details>
        ) : null,
      )}
    </section>
  ))
}
