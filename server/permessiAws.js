// Chi ha un permesso in AWS: dal nome di un permission set di Identity Center alle email di chi ce l'ha, da
// solo o attraverso un gruppo. Serve a server/permessi.js per aprire Soldi e Accessi a chi quel permesso lo ha
// gia', senza un secondo elenco di persone che invecchia: tolto il permesso in AWS, si chiude anche qui.
//
// Regola: una lettura a meta' non e' «non ce l'ha». Se manca anche un solo gruppo si lancia, e chi chiama dice
// «non letto» invece di rispondere che la persona non ha il permesso.
import {
  SSOAdminClient,
  ListPermissionSetsCommand,
  DescribePermissionSetCommand,
  ListAccountsForProvisionedPermissionSetCommand,
  ListAccountAssignmentsCommand,
} from '@aws-sdk/client-sso-admin'
import { IdentitystoreClient, DescribeUserCommand, ListGroupMembershipsCommand } from '@aws-sdk/client-identitystore'
import { clientOpts } from './runtime/awsClient.js'
import { credsFor, findInstance } from './sso.js'

async function tutte(client, Comando, input, campo) {
  const out = []
  let NextToken
  do {
    const o = await client.send(new Comando({ ...input, NextToken, MaxResults: 100 }))
    out.push(...(o[campo] ?? []))
    NextToken = o.NextToken
  } while (NextToken)
  return out
}

// `nomi` → Map(nome → Set di email in minuscolo). Un nome che in AWS non esiste resta fuori dalla mappa.
export async function chiHaPermesso(accounts, nomi) {
  const inst = await findInstance(accounts)
  if (!inst) throw new Error('Identity Center non trovato in nessun account')
  const sso = new SSOAdminClient(clientOpts(credsFor(inst.acc)))
  const directory = new IdentitystoreClient(clientOpts(credsFor(inst.acc)))
  const InstanceArn = inst.instanceArn
  const IdentityStoreId = inst.identityStoreId

  const emailLette = new Map()
  const emailDi = (UserId) => {
    if (!emailLette.has(UserId)) {
      emailLette.set(
        UserId,
        directory.send(new DescribeUserCommand({ IdentityStoreId, UserId })).then((u) =>
          // Un utente spento nella directory in AWS non entra piu': nemmeno qui.
          u.UserStatus === 'DISABLED' ? [] : (u.Emails ?? []).map((e) => e.Value?.toLowerCase()).filter(Boolean),
        ),
      )
    }
    return emailLette.get(UserId)
  }
  const gruppiLetti = new Map()
  const membriDi = (GroupId) => {
    if (!gruppiLetti.has(GroupId)) {
      gruppiLetti.set(GroupId, tutte(directory, ListGroupMembershipsCommand, { IdentityStoreId, GroupId }, 'GroupMemberships').then((m) => m.map((x) => x.MemberId?.UserId).filter(Boolean)))
    }
    return gruppiLetti.get(GroupId)
  }

  const cercati = new Set(nomi)
  const out = new Map()
  const arn = await tutte(sso, ListPermissionSetsCommand, { InstanceArn }, 'PermissionSets')
  await Promise.all(
    arn.map(async (PermissionSetArn) => {
      const nome = (await sso.send(new DescribePermissionSetCommand({ InstanceArn, PermissionSetArn }))).PermissionSet?.Name
      if (!cercati.has(nome)) return
      const conti = await tutte(sso, ListAccountsForProvisionedPermissionSetCommand, { InstanceArn, PermissionSetArn }, 'AccountIds')
      const dati = await Promise.all(conti.map((AccountId) => tutte(sso, ListAccountAssignmentsCommand, { InstanceArn, AccountId, PermissionSetArn }, 'AccountAssignments')))
      const utenti = await Promise.all(dati.flat().map((a) => (a.PrincipalType === 'GROUP' ? membriDi(a.PrincipalId) : [a.PrincipalId])))
      const email = await Promise.all([...new Set(utenti.flat())].map(emailDi))
      out.set(nome, new Set(email.flat()))
    }),
  )
  return out
}

const MINUTO = 60_000

// La lettura in memoria. Fino a 5 minuti vale com'e'; fino a 15 risponde subito e rilegge dietro; oltre si aspetta
// quella nuova. Se AWS non risponde l'ultima vale per un'ora in tutto, poi si chiude: un permesso tolto non deve
// restare aperto perche' una lettura continua a fallire. Dopo un errore si riprova dal minuto dopo, non a ogni richiesta.
export function lettorePermessi({ leggi, adesso = Date.now, onErrore = () => {} }) {
  let ultima = null
  let inVolo = null
  let chiave = null
  let fallita = null
  const rileggi = (nomi) =>
    (inVolo ??= Promise.resolve()
      .then(() => leggi(nomi))
      .then((mappa) => {
        fallita = null
        return (ultima = { at: adesso(), mappa })
      })
      .catch((err) => {
        fallita = { at: adesso(), err }
        onErrore(err)
        throw err
      })
      .finally(() => (inVolo = null)))
  return async (nomi) => {
    // Config cambiata a processo vivo: la lettura di prima non sa niente dei nomi nuovi.
    const k = JSON.stringify([...nomi].sort())
    if (k !== chiave) {
      await inVolo?.catch(() => {})
      chiave = k
      ultima = null
      fallita = null
    }
    const eta = ultima ? adesso() - ultima.at : Infinity
    if (eta <= 5 * MINUTO) return ultima.mappa
    const appenaFallita = fallita && adesso() - fallita.at < MINUTO
    if (eta <= 15 * MINUTO) {
      if (!appenaFallita) rileggi(nomi).catch(() => {})
      return ultima.mappa
    }
    try {
      if (appenaFallita) throw fallita.err
      return (await rileggi(nomi)).mappa
    } catch (err) {
      if (eta <= 60 * MINUTO) return ultima.mappa
      throw err
    }
  }
}
