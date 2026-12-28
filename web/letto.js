// Un «tutto a posto» dato mentre una fonte non ha risposto vale solo per quello che si e' letto: resta
// ambra e lo dice. Un guasto gia' trovato invece resta il guasto che e'.
export function seTuttoLetto(verdetto, manca, t = (k) => k) {
  if (!manca || verdetto.livello !== 'ok') return verdetto
  return { livello: 'warn', forte: t('nonLetto.parte'), resto: t('nonLetto.parteResto') }
}
