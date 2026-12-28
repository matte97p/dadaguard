import { IconaTipo } from '../ui/index.js'
import { gruppiPerTipo } from '../muro.js'

// Il muro: la flotta intera in una schermata, una zona per ambiente. Le caselle grandi sono i guai, col
// nome e la causa scritti dentro; quelle piccole sono i servizi che stanno bene. Quando si apre un caso
// si accendono le caselle di chi ne soffre: e' la cosa che un elenco non sa mostrare.
//
// Tutto e' cliccabile e tutto apre lo stesso pannello accanto: il muro non naviga da nessuna parte.
export default function Muro({ zone = [], aperto, soffrono, onCaso, onServizio, onZona, tipoLabel, etichetta, t = (k) => k }) {
  const tocca = (s) => (soffrono?.has(s) ? ' mu-soffre' : '')
  return (
    <div className="mu" data-view="muro">
      {zone.map((z) => (
        <section key={z.key} className={`mu-zona mu-z-${z.livello}${z.stretta ? ' mu-stretta' : ''}`} aria-label={z.label ?? t('muro.senzaConto')}>
          <header>
            {z.label && !z.fuori ? (
              <button type="button" onClick={() => onZona?.(z.key)} title={t('muro.soloQui', { env: z.label })}>
                {z.label}
              </button>
            ) : (
              <span>{z.label ?? t('muro.senzaConto')}</span>
            )}
            <p>
              {z.conta.crit > 0 && (
                <span className="ui-t-crit">
                  <b>{z.conta.crit}</b> {t('muro.rotti', { n: z.conta.crit })}
                </span>
              )}
              {z.conta.warn > 0 && (
                <span className="ui-t-warn">
                  <b>{z.conta.warn}</b> {t('muro.guardare')}
                </span>
              )}
              {z.conta.ok > 0 && (
                <span className="ui-t-ok">
                  <b>{z.conta.ok}</b> {t('muro.aPosto')}
                </span>
              )}
              {z.conta.off > 0 && (
                <span>
                  <b>{z.conta.off}</b> {t('muro.spenti', { n: z.conta.off })}
                </span>
              )}
            </p>
          </header>
          {z.casi.length + z.tessere.length === 0 && <p className="mu-vuota">{t('muro.vuota')}</p>}
          <div className="mu-griglia">
            {z.casi.map((c) => (
              <button
                key={c.key}
                type="button"
                className={`mu-caso mu-${c.livello}${tocca(c.servizio)}`}
                data-signal={c.righe[0].kind}
                data-service={c.nome}
                aria-pressed={aperto === c.key}
                title={c.titolo}
                onClick={() => onCaso(c)}
              >
                <span className="mu-nome">
                  <IconaTipo tipo={c.servizio?.type ?? c.righe[0].kind} />
                  <b>{c.titolo}</b>
                </span>
                <span className="mu-causa">{c.righe[0].detail || etichetta(c.righe[0])}</span>
              </button>
            ))}
            {!z.compatta &&
              z.tessere.map((x) => (
                <button
                  key={x.key}
                  type="button"
                  className={`mu-tessera mu-t-${x.livello}${tocca(x.servizio)}`}
                  data-service={x.servizio.name}
                  aria-pressed={aperto === x.key}
                  title={`${x.nome} · ${tipoLabel(x.tipo)} · ${t(`home.liv.${x.livello}`)}`}
                  onClick={() => onServizio(x)}
                >
                  <IconaTipo tipo={x.tipo} />
                  <span>{x.nome}</span>
                </button>
              ))}
          </div>
          {z.compatta && (
            <div className="mu-gruppi">
              {gruppiPerTipo(z.tessere).map((g) => (
                <div key={g.tipo ?? '-'} className="mu-gruppo">
                  <span>
                    <IconaTipo tipo={g.tipo} />
                    {tipoLabel(g.tipo)} <b>{g.voci.length}</b>
                  </span>
                  <div>
                    {g.voci.map((x) => (
                      <button
                        key={x.key}
                        type="button"
                        className={`mu-punto mu-t-${x.livello}${tocca(x.servizio)}`}
                        data-service={x.servizio.name}
                        aria-pressed={aperto === x.key}
                        aria-label={`${x.nome}, ${t(`home.liv.${x.livello}`)}`}
                        title={`${x.nome} · ${t(`home.liv.${x.livello}`)}`}
                        onClick={() => onServizio(x)}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  )
}
