// UNA richiesta di credenziali per account, non una per client.
//
// I provider dell'SDK non ricordano niente: `fromIni` e `fromTemporaryCredentials` chiedono credenziali nuove ogni
// volta che li si chiama, e ogni client li chiama almeno una volta. Il ricordo sta DENTRO il client, e qui i client
// si creano di continuo (uno per check × servizio). Condividere il provider quindi non bastava: con cento servizi
// partivano cento `AssumeRole`, o cento richieste al portale SSO, che risponde 429 molto prima delle API che
// stavamo leggendo. E una lettura che fallisce per le credenziali sembra un limite del servizio che si leggeva.
//
// Qui si ricordano le credenziali. Chi le chiede mentre arrivano aspetta la stessa richiesta.

// Cinque minuti prima della scadenza si rinnovano: è lo stesso margine dell'SDK, che sotto quella soglia le
// richiederebbe comunque a ogni chiamata.
const MARGINE_MS = 5 * 60_000
// Le chiavi fisse in un profilo non hanno una scadenza. Si rileggono lo stesso, perché qualcuno può cambiarle.
const SENZA_SCADENZA_MS = 5 * 60_000

export function ricordaCredenziali(provider, { adesso = Date.now } = {}) {
  let credenziali = null
  let finoA = 0
  let inVolo = null
  const chiedi = async (opzioni) => {
    const nuove = await provider(opzioni)
    const ora = adesso()
    const durata = nuove.expiration ? new Date(nuove.expiration).getTime() - ora : null
    // Con una durata più corta del margine si usano per metà del tempo: altrimenti nascerebbero già scadute, e si
    // tornerebbe a una richiesta per client.
    finoA = ora + (durata == null ? SENZA_SCADENZA_MS : durata - Math.min(MARGINE_MS, durata / 2))
    credenziali = nuove
    return nuove
  }
  // Un errore non si ricorda: dopo un `aws sso login` la richiesta seguente deve riuscire.
  return async (opzioni) => {
    if (credenziali && adesso() < finoA) return credenziali
    inVolo ??= chiedi(opzioni).finally(() => { inVolo = null })
    return inVolo
  }
}
