// Gli stati di TRANSIZIONE di un target dietro un load balancer: quelli in cui il bersaglio sta
// ENTRANDO o USCENDO, non quelli in cui è rotto. Vive in un modulo suo, senza nessun import, perché la
// stessa distinzione la usano il server (che conta i target e decide il colore) e il web (che disegna
// il tag di stato nella tabella delle copie): due elenchi scritti a mano divergono, e sono divergenti
// in silenzio — la card dice «in transizione» e la riga sotto dice «errore», per lo stesso target.
//
// L'elenco viene da `TargetHealthStateEnum` dell'SDK ELBv2, che ha SETTE stati:
//   draining | healthy | initial | unavailable | unhealthy | unhealthy.draining | unused
//
// In transizione sono questi due:
//   · `draining`  la copia vecchia sfilata a fine rilascio: finisce le richieste già aperte e sparisce
//                 dopo il `deregistration_delay` del target group (default 300s, massimo 3600). Allo
//                 scadere è AWS a chiuderla, anche con connessioni ancora aperte: un `draining` che
//                 dura per sempre non esiste, quindi non serve misurare da quanto tempo dura
//   · `initial`   la copia NUOVA, che deve ancora passare i primi health check: finisce sana o rotta
//
// ⚠️ `unhealthy.draining` NON è una transizione, anche se il nome lo fa pensare. Esce sugli NLB con un
// «unhealthy draining interval»: il target ha FALLITO gli health check, non riceve connessioni nuove e
// tiene solo quelle vecchie, per un tempo che può arrivare a 100 ore. Chi si sta sfilando ha invece lo
// stato `draining`, anche se era già rotto. Per prudenza vale il MOTIVO: `Target.DeregistrationInProgress`
// è un'uscita qualunque sia lo stato che lo accompagna.
//
// `unavailable` è un terzo caso: la salute non è misurata. O gli health check sono spenti
// (`Target.HealthCheckDisabled`, il default quando dietro c'è una Lambda), o AWS non riesce a dirla
// (`Elb.InternalError`). Non è né sano né rotto, e non si finge nessuna delle due cose.
//
// Restano `unhealthy`, che è un guasto, e `unused`, un target group scollegato: non passano aspettando.
export const TRANSIENT_TARGET_STATES = Object.freeze(['draining', 'initial'])

const SET = new Set(TRANSIENT_TARGET_STATES)

export function isTransientTargetState(state, reason = null) {
  return SET.has(state) || reason === 'Target.DeregistrationInProgress'
}

export function isUnmeasuredTargetState(state) {
  return state === 'unavailable'
}
