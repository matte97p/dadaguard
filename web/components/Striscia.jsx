import { quota, raggruppaSegni, tacche } from '../muro.js'

const ora = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

// Il tempo, in orizzontale: una corsia per cosa, le ore sotto, e una riga verticale su «adesso». A
// destra di adesso ci sono le prossime ore: i giri dei cron gia' in programma, vuoti perche' non sono
// ancora successi. La usano la home (tre corsie: stato, rilasci, cron) e la pagina Tempo (una corsia
// per servizio), cosi' le due scale si leggono allo stesso modo.
export default function Striscia({ stretto = false, da, now, fino, corsie = [], ogni = 3, fasce = 108, onSegno, className = '', t = (k) => k }) {
  const perc = (x) => `${quota(x, da, fino)}%`
  return (
    <div className={`st ${className}`.trim()}>
      <div className="st-corsie">
        {corsie.map((c) => (
          <div key={c.key} className={`st-corsia${c.rotta ? ' st-rotta' : ''}`} {...(c.dati ?? {})}>
            <div className="st-nome">{c.nome}</div>
            <div className="st-pista">
              {c.stato?.map((f) => (
                <i key={f.da} className={`st-stato ui-bg-${f.livello}`} style={{ left: perc(f.da), width: `calc(${quota(f.a, da, fino) - quota(f.da, da, fino)}% - 1px)` }} title={`${ora(f.da)} · ${t(`home.liv.${f.livello}`)}${f.motivi?.length ? `: ${f.motivi.join(', ')}` : ''}`} />
              ))}
              {c.lettaDa && <i className="st-nonletto" style={{ left: 0, width: `calc(${perc(c.lettaDa)} - 10px)` }} title={t('striscia.nonLetto')} />}
              {c.eventi?.filter((e) => e.fine && e.fine - e.t > (fino - da) / fasce).map((e) => (
                <i key={`d${e.id ?? e.t}`} className={`st-durata st-${e.livello}`} style={{ left: perc(e.t), width: `${quota(e.fine, da, fino) - quota(e.t, da, fino)}%` }} />
              ))}
              {raggruppaSegni(c.eventi, { da, fino, fasce }).map((g) => {
                const uno = g.eventi.length === 1 ? g.eventi[0] : null
                const testo = g.eventi.slice(0, 6).map((e) => `${ora(e.t)} ${[e.nome, e.futuro ? t('striscia.previsto') : t(`striscia.${e.livello}`), e.chi].filter(Boolean).join(' · ')}`)
                if (g.eventi.length > 6) testo.push(t('caso.altri', { n: g.eventi.length - 6 }))
                return (
                  <button
                    key={`${g.t}${g.futuro}`}
                    type="button"
                    className={`st-segno st-${g.livello}${g.futuro ? ' st-futuro' : ''}`}
                    style={{ left: perc(uno ? uno.t : g.t) }}
                    title={testo.join('\n')}
                    aria-label={testo.join(', ')}
                    disabled={!onSegno}
                    onClick={() => onSegno?.(g, c)}
                  >
                    {g.eventi.length > 1 ? g.eventi.length : null}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
        <div className="st-adesso" aria-hidden="true">
          <i style={{ left: perc(now) }} />
        </div>
      </div>
      <div className="st-corsia st-asse" aria-hidden="true">
        <div className="st-nome" />
        <div className="st-pista">
          {tacche({ da, fino, ogni })
            .filter((x) => Math.abs(quota(x, da, fino) - quota(now, da, fino)) > (stretto ? 14 : 5.5))
            .map((x) => (
              <span key={x} style={{ left: perc(x) }}>
                {ora(x)}
              </span>
            ))}
          <b style={{ left: perc(now) }}>{t('home.asse.adesso')}</b>
        </div>
      </div>
    </div>
  )
}
