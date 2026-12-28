import { Dot } from '../ui/index.js'
import { fmtAgo } from '../format.js'

// La frase di un problema: prima in parole semplici («Il deploy è fallito»), poi il dettaglio com'e'
// arrivato. La stessa in una riga della home e in cima al pannello, cosi' cliccando si ritrova quello che
// si e' letto.
export const fraseVoce = (v, t) => `${t(`frase.${v.frase}`)}${v.volte > 1 ? ` ${t('frase.volte', { n: v.volte })}` : ''}`
// Il dettaglio del server puo' cominciare con un simbolo (⚠, ✓): qui il colore c'e' gia'.
export const maiuscola = (s) => {
  const x = String(s ?? '').replace(/^[\u2600-\u27bf]\ufe0f?\s*/u, '')
  return x.charAt(0).toUpperCase() + x.slice(1)
}

export default function CosaSuccede({ voci, t }) {
  return (
    <section className="cs">
      <h4>{t('svc.cosaSucede')}</h4>
      <ul>
        {voci.map((v) => (
          <li key={v.frase}>
            <Dot livello={v.livello} />
            <div>
              <b>{fraseVoce(v, t)}</b>
              {v.when && <small>{fmtAgo(v.when, t)}</small>}
              {v.testo && <p>{maiuscola(v.testo)}</p>}
              {v.full && <pre>{v.full}</pre>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
