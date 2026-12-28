import { RightOutlined } from '@ant-design/icons'
import Pill from './Pill.jsx'
import Sparkline from './Sparkline.jsx'
import IconaTipo from './IconaTipo.jsx'

// Una riga di «Da sistemare»: stato, cosa, perche', di chi e', andamento, e l'invito ad aprirla.
// E' un bottone solo se porta da qualche parte: una riga che sembra cliccabile e non fa niente
// insegna a non cliccare le altre.
// `stretta`: quattro colonne invece di sei, per quando accanto alla lista c'e' un'altra colonna. Di chi
// e' passa sotto al nome, e l'invito ad aprire e' la freccia.
// `rest` porta le ancore `data-*` (le usa il video demo, demowright.story.js): niente altro passa di qui.
export default function RigaProblema({ livello, etichetta, icona, nome, sotto, cosa, suggerimento, owner, serie, quando, azione, onApri, stretta = false, ...rest }) {
  const Tag = onApri ? 'button' : 'div'
  return (
    <Tag type={onApri ? 'button' : undefined} className={`ui-row ui-row-problema ${onApri ? 'ui-row-btn' : ''}`} onClick={onApri} {...rest}>
      <Pill livello={livello}>{etichetta}</Pill>
      <span className="ui-nm">
        {icona && <IconaTipo tipo={icona} />}
        <span className="ui-name">
          {nome}
          {(sotto || (stretta && owner)) && <small>{[sotto, stretta && owner].filter(Boolean).join(' · ')}</small>}
        </span>
      </span>
      <span className="ui-what">
        {cosa}
        {suggerimento && <span className="ui-hint">{suggerimento}</span>}
      </span>
      {!stretta && <span className="ui-who">{owner && <b>{owner}</b>}</span>}
      {/* Con uno storico, l'andamento E quando: l'andamento da solo toglieva l'informazione «da quando». */}
      {serie?.length > 1 ? (
        <span className="ui-sk ui-sk-con">
          <Sparkline valori={serie} livello={livello} />
          <small className="ui-when">{quando}</small>
        </span>
      ) : (
        <span className="ui-sk ui-when">{quando}</span>
      )}
      <span className="ui-go">{stretta ? azione && <RightOutlined className="ui-riga-freccia" title={azione} /> : azione}</span>
    </Tag>
  )
}
