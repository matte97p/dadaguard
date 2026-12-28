import { useEffect, useState } from 'react'
import { Pill } from '../ui/index.js'
import { azioniPerServizio, chiArriva } from '../chiPuo.js'
import { leggi } from '../pages/spesaKit.js'
import { Elenco } from './Coda.jsx'

// Le due schede di «Chi puo' entrare» che si leggono da AWS solo quando si aprono: chi arriva a una risorsa, e chi ha
// un permesso.
function useLettura(url) {
  const [r, setR] = useState(null)
  useEffect(() => {
    let vivo = true
    setR(null)
    leggi(url, (x) => vivo && (setR(x), true))
    return () => {
      vivo = false
    }
  }, [url])
  return r
}

const viaDetta = (via, t) => via.map((x) => (x.ampio ? t('iam.viaAmpio', { nome: x.nome }) : x.nome)).join(', ')

export function ChiArriva({ account, risorsa, t }) {
  const r = useLettura(`/api/iam/access?account=${encodeURIComponent(account)}&needle=${encodeURIComponent(risorsa)}`)
  if (!r) return <p className="ca-anche">{t('iam.loading')}</p>
  if (r.errore) return <div className="ui-readwarn">{`${t('nonLetto.permessi')}: ${r.errore}`}</div>
  const c = chiArriva(r.dati)
  const righe = (xs) => xs.map((x) => ({ id: x.nome, meta: viaDetta(x.via, t) }))
  const nessuno = !c.permessi.length
  return (
    <>
      {r.dati.ssoErrore && <div className="ui-readwarn">{t('iam.portaleNonLetto', { e: r.dati.ssoErrore })}</div>}
      {nessuno && !r.dati.ssoErrore && <p className="ca-anche">{t('iam.noAccess')}</p>}
      <Elenco titolo={t('iam.persone')} righe={righe(c.persone)} t={t} />
      <Elenco titolo={t('iam.groups')} righe={righe(c.gruppi)} t={t} />
      <Elenco titolo={t('iam.rolesServizi')} righe={righe(c.ruoli)} mono t={t} />
      <Elenco titolo={t('iam.users')} righe={righe(c.utenti)} mono t={t} />
      {!nessuno && (
        <section>
          <h3>{t('iam.cosaPossono')}</h3>
          {c.permessi.map((p) => (
            <div key={p.nome} className="ac-permesso">
              <b>{p.nome}</b>
              {p.ampio && <Pill livello="warn">{t('iam.broadGrant')}</Pill>}
              <Azioni azioni={p.azioni} />
            </div>
          ))}
        </section>
      )}
      <p className="ca-anche">{t('iam.resourceHeuristic')}</p>
    </>
  )
}

export function ChiHaPolicy({ account, arn, t }) {
  const r = useLettura(`/api/iam/policy?account=${encodeURIComponent(account)}&arn=${encodeURIComponent(arn)}`)
  if (!r) return <p className="ca-anche">{t('iam.loading')}</p>
  if (r.errore) return <div className="ui-readwarn">{`${t('nonLetto.permessi')}: ${r.errore}`}</div>
  const { entities = {}, statements = [], description } = r.dati
  const righe = (xs = []) => xs.map((x) => ({ id: x }))
  const nessuno = !['roles', 'users', 'groups'].some((k) => entities[k]?.length)
  return (
    <>
      {description && <p className="ca-anche">{description}</p>}
      {nessuno && <p className="ca-anche">{t('iam.nessunoLaUsa')}</p>}
      <Elenco titolo={t('iam.rolesServizi')} righe={righe(entities.roles)} mono t={t} />
      <Elenco titolo={t('iam.users')} righe={righe(entities.users)} mono t={t} />
      <Elenco titolo={t('iam.groups')} righe={righe(entities.groups)} mono t={t} />
      <section>
        <h3>{t('iam.grants')}</h3>
        {!statements.length && <p className="ca-anche">{t('iam.noGrants')}</p>}
        {statements.map((st, i) => (
          <div key={i} className="ac-permesso">
            <Azioni azioni={st.actions} />
            <p className="ui-mono">{(st.resources ?? []).join(' · ')}</p>
          </div>
        ))}
      </section>
    </>
  )
}

function Azioni({ azioni }) {
  return azioniPerServizio(azioni).map((a) => (
    <p key={a.servizio}>
      {a.servizio !== a.azioni && <b className="ui-mono">{a.servizio}</b>}
      <span className="ui-mono">{a.azioni}</span>
    </p>
  ))
}
