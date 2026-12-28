// Un tetto (budget, quota, piano gratuito) come voce di una coda: la stessa frase in Soldi e in Limiti. Puro.
import { accessoPer } from './accesso.js'
import { comandoBudget, misura } from './tetti.js'
import { soldi } from './pages/spesaKit.js'

const ICONA = { budget: 'budget', quota: 'alarm', freetier: 'spesa' }

export function voceTetto(x, { t, lang, massimo = 100 }) {
  const n = (v) => (x.unita === '$' ? soldi(v, lang) : `${Number(v ?? 0).toLocaleString(lang === 'en' ? 'en-GB' : 'it-IT', { maximumFractionDigits: 1 })} ${x.unita}`.trim())
  const { futuro, pct } = misura(x)
  const stato = x.tipo === 'budget' ? x.stato ?? 'ok' : x.gruppo === 'lontani' ? 'ok' : x.gruppo === 'oltre' ? 'over' : 'warn'
  return {
    key: x.key,
    livello: x.livello,
    etichetta: t(`lm.stato.${x.tipo}.${stato}`),
    icona: ICONA[x.tipo],
    nome: x.nome,
    sotto: [t(`lm.tipo.${x.tipo}`), x.conto, x.periodo ? t(`budget.timeUnit.${x.periodo}`) : null, x.dettaglio].filter(Boolean).join(' · '),
    cifra: `${Math.round(pct)}%`,
    cifraSotto: t(futuro ? 'lm.previsto' : 'lm.usato'),
    quota: (pct / massimo) * 100,
    cosa: t(x.tipo === 'budget' ? 'lm.cosa.budget' : 'lm.cosa.uso', { a: n(x.usato), b: n(x.tetto), p: Math.round(x.pct) }),
    perche: x.previsto != null ? t(x.previsto > x.tetto ? 'lm.fine.oltre' : 'lm.fine.dentro', { v: n(x.previsto) }) : null,
    fare: stato === 'ok' ? null : t(`lm.fare.${x.tipo}.${stato}`),
    comando: x.tipo === 'budget' && stato !== 'ok' ? comandoBudget(x.nome, accessoPer(x.conto)) : null,
    link: x.tipo === 'budget' && stato !== 'ok' ? { label: t('soldi.vaiSpesaMese'), to: '/spesa' } : null,
  }
}
