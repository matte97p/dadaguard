import { DADA } from './dadaTracciato.js'

// Il cane da guardia. I quattro toni sono variabili CSS (`--dada-0..3`, in ui.css): nella fascia del
// verdetto prendono la tinta dello stato, nel menu restano quelli del logo. `taglio` ritaglia il
// ritratto: «sguardo» e' la striscia della fascia, orecchie e occhi; «muso» tiene orecchie, occhi e naso, che e' quello che si riconosce anche a 36px.
const RIQUADRO = { intero: '0 0 500 500', muso: '60 0 400 400', sguardo: '56 92 388 192' }

export default function Dada({ taglio = 'intero', className = '', titolo }) {
  return (
    <svg className={`ui-dada ${className}`.trim()} viewBox={RIQUADRO[taglio] ?? RIQUADRO.intero} preserveAspectRatio="xMidYMin slice" role={titolo ? 'img' : undefined} aria-label={titolo} aria-hidden={titolo ? undefined : true}>
      <rect width="500" height="500" fill="var(--dada-0)" />
      {DADA.map((d, i) => (
        <path key={i} d={d} fill={`var(--dada-${i + 1})`} fillRule="evenodd" />
      ))}
    </svg>
  )
}
