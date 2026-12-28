// Il tipo di un servizio come lo legge una persona; senza traduzione resta la sigla.
export function tipoLabel(ty, t) {
  if (!ty) return null
  const k = `type.${ty}`
  const l = t(k)
  return l === k ? ty : l
}
