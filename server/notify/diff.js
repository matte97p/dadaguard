// Cosa è CAMBIATO da un giro all'altro. È la parte che fa la differenza tra una dashboard (che devi
// ricordarti di guardare) e un watchdog (che ti chiama), e sta qui da sola perché è l'unico pezzo
// dove i bug si nascondono: tutto puro, tutto testabile, zero rete.
//
// Tre regole, imparate dalle cose che rendono insopportabile una notifica:
//  1. NON tutto è un evento. `up → idle` (un modello Bedrock che nessuno chiama per un'ora) non è un
//     guasto; `→ unknown` di solito è un permesso o un throttle, cioè un problema del controllo, non
//     del servizio. Si notifica solo l'attraversamento del confine problema/non-problema.
//  2. Una transizione conta solo se REGGE (debounce): un throttle CloudWatch di trenta secondi non
//     deve svegliare nessuno. Serve che lo stato nuovo si presenti N letture di fila.
//  3. Un messaggio per TRANSIZIONE, non per stato: se resta rosso tre giorni, resta un messaggio.
//  4. Dentro al rosso ci sono due gravità, e il salto fra le due È una notizia (regola 5, sotto).

// Classi di stato: il confine che conta è problema / non-problema. `unknown` è a parte — non sappiamo,
// e "non sappiamo" non è una notizia da mandare a nessuno (ma non cancella nemmeno un rosso noto).
export function stateClass(overall) {
  if (overall === 'down' || overall === 'degraded') return 'problem'
  if (overall === 'unknown' || overall == null) return 'unknown'
  return 'quiet' // up, idle, disabled
}

// Regola 5: dentro la classe "problema" ci sono DUE gravità, e passare dall'una all'altra è una
// notizia quanto entrarci. `degraded` = da guardare, `down` = conclamato.
//  · peggiora (degraded → down) = un allarme vero, con la stessa sirena di un rosso nuovo, e vale
//    anche come conferma di un allarme entrato provvisorio (sotto): quello che tace all'ingresso
//    suona qui, appena la finestra lunga gli dà ragione;
//  · migliora (down → degraded) = «sembra rientrato, non è confermato»: si annuncia, ma SENZA sirena
//    (in slack.js `kind === 'alert'` decide il pallino rosso). È il segnale intermedio che mancava:
//    prima o eri rosso o eri verde, e un rientro parziale non aveva modo di dirsi.
// Il verde definitivo resta l'unica cosa che chiude l'allarme: qui non si esce mai dal rosso.
const GRAVITA = { degraded: 1, down: 2 }

// L'ultimo stato che SAPEVAMO, per i servizi oggi in `unknown`. Un «non lo so» in mezzo non deve far
// dimenticare cosa c'era prima: senza questa memoria `up → unknown → down` non avvisava nessuno, e
// `down → unknown → up` lasciava aperto un allarme rientrato.
// Al primo avvistamento la memoria non c'è: se almeno un altro check ha letto qualcosa, quel qualcosa
// è per forza tranquillo (un problema avrebbe vinto su `unknown`), e si parte da lì. Se nessun check ha
// letto niente resta `null`, e da «non lo so» non si può dire cosa è cambiato.
function vistoSotto(overall, checks) {
  if (overall !== 'unknown') return null
  return Object.values(checks ?? {}).some((c) => !c?.notificatoAltrove && stateClass(c?.status) === 'quiet') ? 'up' : null
}

// La chiave di un servizio nello stato del watcher. È l'identità della RISORSA quando il payload la
// porta (`resourceId` = account|tipo|cluster/arn/asg…, vedi server/status.js), non il nome: due
// risorse omonime nello stesso account (un servizio ECS e il suo ALB, o la stessa ECS in due cluster)
// finivano nella stessa voce dello snapshot, e `snapshot()` scrive per chiave, quindi sopravviveva
// solo l'ultima letta. Conseguenza in un watchdog: la ECS che va giù mentre l'ALB resta su non veniva
// confrontata con niente, e il guasto non si annunciava. Il nome resta il ripiego per i servizi
// dichiarati a mano, che non hanno identificatori di risorsa.
const accountKey = (s) => s?.account?.key ?? '—'
export const serviceKey = (s) => `${accountKey(s)}/${s?.resourceId ?? s?.name}`

// La chiave di PRIMA (account + nome), che è quella scritta nello stato su disco dei giri passati.
// Serve solo a non perdere la memoria degli allarmi già aperti quando la forma della chiave cambia:
// vedi `diffStates`.
const legacyKey = (s) => `${accountKey(s)}/${s?.name}`

// Fotografia da salvare: per ogni servizio lo stato osservato ora + il candidato in attesa di conferma.
// `confirmed` è l'ultimo stato ANNUNCIATO (o osservato al primo giro): il confronto si fa su quello,
// altrimenti un rosso che sfarfalla genererebbe una notifica a ogni oscillazione.
//
// Il semaforo che conta qui e' quello PER SLACK (`perNotifica`, vedi `overallPerNotifica` in
// status.js) quando il servizio lo porta: un check gia' detto da altri (gli allarmi CloudWatch che
// hanno un loro notifier via SNS) colora la card ma non apre un allarme di Dadaguard. `overallReale`
// tiene il semaforo della card, e serve solo a non chiudere per finta un allarme gia' aperto: vedi
// `diffStates`.
export function snapshot(services = []) {
  const out = {}
  for (const s of services) {
    const perSlack = s.perNotifica ?? s
    const cause = perSlack.cause ?? null
    out[serviceKey(s)] = {
      overall: perSlack.overall ?? 'unknown',
      cause,
      visto: vistoSotto(perSlack.overall ?? 'unknown', s.checks),
      overallReale: s.perNotifica ? (s.overall ?? 'unknown') : null,
      // `alert` prima di `summary`: la card e la chat non vogliono la stessa frase. Il summary è
      // scritto per stare accanto alle metriche e al pannello dei task ("6/7 target sani", "no ·
      // memoria 512MB"); in chat non c'è niente accanto, quindi serve il soggetto, la conseguenza e
      // la soglia. I provider che hanno qualcosa in più da dire mettono `alert`, gli altri no.
      detail: s.checks?.[cause]?.alert ?? s.checks?.[cause]?.summary ?? s.checks?.[cause]?.reason ?? null,
      // Quale SEGNALE ha degradato il servizio, quando non è quello del suo tipo: un servizio ECS può
      // essere rosso per i target dietro al load balancer, non per i container.
      causeType: s.checks?.[cause]?.causeType ?? null,
      account: s.account?.label ?? null,
      name: s.name,
      // La chiave vecchia della stessa riga: non finisce nello stato salvato (`next` copia campo per
      // campo), la legge solo la migrazione dentro `diffStates`.
      legacy: legacyKey(s),
      type: s.type ?? null,
      // Il repository dell'immagine (servizi e cron ECS): dice di quale SQUADRA è la risorsa, e quindi
      // in quale canale va l'allarme (vedi route.js).
      repo: s.checks?.version?.build?.repo ?? null,
      // Il tag `dadaguard:slack` della risorsa: sceglie il canale dedicato fra quelli della squadra
      // (DADAGUARD_ALLARMI_CANALI, vedi watch.js).
      slack: s.slack ?? null,
      // esito strutturato del dead-man: 'missed' (mai partita) | 'failed' (partita e caduta) | 'ok'
      outcome: s.checks?.runtime?.outcome ?? null,
      // Il check dichiara il proprio sforamento PROVVISORIO: l'ha visto solo la finestra corta, e
      // quella lunga (l'unica che può dire «è finita») non l'ha ancora confermato. Non cambia lo
      // stato né il routing: diventa una nota in coda alla riga (vedi `slackMessage` in slack.js),
      // perché chi legge un allarme deve sapere che potrebbe richiudersi da solo.
      provisional: s.checks?.[cause]?.provisional === true,
    }
  }
  return out
}

// Il dettaglio di transizioni e snapshot preso da un altro snapshot dello stesso mondo (un giro in
// un'altra lingua, vedi `nellaLinguaDeiMessaggi` in watch.js). Si prende solo dove l'altro vede la
// stessa risorsa con la stessa causa e ha un dettaglio; altrove resta quello di partenza. Puro.
export function conDettagliDa(transitions = [], ora = {}, altro = {}) {
  const da = (key, cause) => {
    const x = altro[key]
    return x && x.cause === cause && x.detail ? x.detail : null
  }
  return {
    transitions: transitions.map((tr) => ({ ...tr, detail: da(tr.key, tr.cause) ?? tr.detail })),
    ora: Object.fromEntries(Object.entries(ora).map(([key, o]) => [key, { ...o, detail: da(key, o.cause) ?? o.detail }])),
  }
}

// prev: { [key]: { confirmed, pending: {overall, count} , ...meta } } — lo stato su disco
// now:  snapshot() del giro corrente
// Ritorna { transitions, next }: cosa annunciare e lo stato da salvare.
export function diffStates(prev, now, { confirmations = 2 } = {}) {
  const prevMap = prev?.services ?? {}
  const firstRun = !prev || Object.keys(prevMap).length === 0
  const transitions = []
  const next = {}

  // Migrazione della forma della chiave, una volta sola. Lo stato su disco è indicizzato con la
  // chiave vecchia (account + nome): senza questo, al primo giro dopo il rilascio ogni servizio
  // sarebbe "nuovo", perderebbe `alerted` e `route`, e il rientro di un allarme aperto ADESSO
  // resterebbe muto (verrebbe scartato come rientro orfano, vedi sotto). Si eredita la voce vecchia
  // solo se non è la chiave corrente di nessun altro e se non se l'è già presa un omonimo: fra due
  // risorse che prima collassavano in una sola voce, quella memoria è di una e non si duplica.
  const chiaviCorrenti = new Set(Object.keys(now))
  const ereditate = new Set()
  const ereditaVecchia = (key, obs) => {
    const vecchia = obs.legacy
    if (!vecchia || vecchia === key) return undefined
    if (chiaviCorrenti.has(vecchia) || ereditate.has(vecchia)) return undefined
    const before = prevMap[vecchia]
    if (!before) return undefined
    ereditate.add(vecchia)
    return before
  }

  for (const [key, obs] of Object.entries(now)) {
    const before = prevMap[key] ?? ereditaVecchia(key, obs)
    // Servizio nuovo (o primo giro in assoluto): si prende nota, non si annuncia. Dopo un riavvio
    // il notificatore non deve rovesciare in chat lo stato del mondo — solo i cambi che vede lui.
    if (!before) {
      // `alerted: false` è esplicito di proposito: è la memoria di "per questa chiave non abbiamo mai
      // annunciato niente", e serve a non mandare un rientro per un allarme che nessuno ha visto.
      next[key] = { confirmed: obs.overall, cause: obs.cause, since: obs.at ?? null, pending: null, alerted: false, ...(obs.visto ? { noto: obs.visto } : {}) }
      continue
    }
    const confirmed = before.confirmed ?? 'unknown'
    // Da dove si parte per dire cosa è cambiato: lo stato confermato o, se è `unknown`, l'ultimo noto.
    const noto = confirmed === 'unknown' ? (before.noto ?? null) : confirmed
    // Un allarme che ABBIAMO aperto per gli allarmi CloudWatch resta aperto finche' suonano davvero,
    // anche se nel frattempo sono diventati «gia' detti da altri». Senza, al primo giro dopo il rilascio
    // di quella regola un allarme aperto e ancora attivo sparirebbe dal semaforo per Slack e partirebbe
    // un «tornato OK» falso; e lo stesso succederebbe quando l'allarme che non aveva notifier rientra e
    // ne resta acceso solo uno che ce l'ha. Si guarda quindi il semaforo della card: il rientro arriva
    // quando gli allarmi tacciono tutti, e chiude il messaggio che avevamo mandato noi.
    const tieniAperto = before.alerted && before.cause === 'alarms' && obs.overallReale != null
    const osservato = tieniAperto ? obs.overallReale : obs.overall
    if (osservato === confirmed) {
      const memoria = confirmed === 'unknown' ? (noto ?? obs.visto) : null
      next[key] = { ...before, confirmed, pending: null, ...(memoria ? { noto: memoria } : {}) } // tornato quello noto: candidato annullato
      continue
    }
    // stato diverso da quello confermato: conta le letture consecutive
    const count = before.pending?.overall === osservato ? (before.pending.count ?? 1) + 1 : 1
    if (count < confirmations) {
      next[key] = { ...before, confirmed, pending: { overall: osservato, count } }
      continue
    }
    // confermato: aggiorna lo stato noto e valuta se è una notizia
    // `route` (dove è stato aperto l'allarme) si conserva: serve a mandare il rientro nello stesso posto
    // `alerted` va conservato come `route`: un cambio di gravità dentro la stessa classe non chiude
    // l'allarme, e se perdessimo il flag il rientro vero verrebbe poi soppresso come orfano.
    const siPerde = osservato === 'unknown' && noto != null
    next[key] = {
      confirmed: osservato,
      // Entrando in `unknown` la causa dell'allarme aperto resta la sua: serve a `tieniAperto`.
      cause: siPerde ? (before.cause ?? null) : obs.cause,
      ...(siPerde ? { noto } : {}),
      pending: null,
      ...(before.route ? { route: before.route } : {}),
      ...(before.alerted ? { alerted: true } : {}),
      // Il messaggio che ha aperto l'allarme (`{ canale, ts }`, solo se l'ha scritto il bot): al rientro
      // la sua riga diventa ✅, quindi si conserva come `route`.
      ...(before.msg ? { msg: before.msg } : {}),
    }
    const partenza = noto ?? confirmed
    const from = stateClass(partenza)
    const to = stateClass(osservato)
    const attraversa = from !== to && from !== 'unknown' && to !== 'unknown'
    // Regola 4: un rientro si annuncia SOLO se l'allarme è stato davvero mandato. Una chiave mai
    // annunciata (servizio nuovo nato già rotto, vedi sopra, o allarme taciuto dal routing) altrimenti
    // produce un verde "tornato OK" che non corrisponde a nessun rosso — e il lettore va a cercare un
    // allarme che non c'è mai stato. Visto dal vivo sui modelli Bedrock, che sono autoscoperti e
    // compaiono nella watchlist appena qualcuno li chiama.
    const rientroOrfano = to !== 'problem' && !before.alerted
    // Cambio di gravità restando nel rosso (regola 5). Il miglioramento segue la stessa regola del
    // rientro: se l'allarme non è mai stato mandato, non si annuncia nemmeno il suo alleggerimento.
    const dentro = from === 'problem' && to === 'problem' && GRAVITA[osservato] !== GRAVITA[partenza]
    const peggiora = dentro && GRAVITA[osservato] > GRAVITA[partenza]
    const migliora = dentro && !peggiora && before.alerted
    if ((attraversa && !rientroOrfano) || peggiora || migliora) {
      transitions.push({
        kind: attraversa ? (to === 'problem' ? 'alert' : 'recovery') : peggiora ? 'alert' : 'improvement',
        key,
        name: obs.name,
        account: obs.account,
        from: partenza,
        to: osservato,
        cause: obs.cause,
        detail: obs.detail,
        type: obs.type,
        causeType: obs.causeType,
        outcome: obs.outcome,
        repo: obs.repo ?? null,
        slack: obs.slack ?? null,
        provisional: obs.provisional === true,
      })
    }
  }
  // I servizi spariti (rimossi dalla watchlist, o non più scoperti) escono dallo stato senza rumore:
  // "non lo vedo più" non è un guasto da annunciare.
  return { transitions: firstRun ? [] : transitions, next: { services: next } }
}
