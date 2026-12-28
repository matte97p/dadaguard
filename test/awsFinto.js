// AWS finto per i test: tutti i client dell'SDK v3 ereditano `send` dalla stessa classe base, quindi
// sostituirla lì copre ogni servizio senza toccare il codice di produzione né la rete.
//
//   const aws = awsFinto({ HeadBucketCommand: {}, GetBucketPolicyStatusCommand: negato() })
//   …  aws.chiamate → i comandi partiti   …   aws.azioni → le azioni IAM che chiedono   …   aws.ripristina()
//
// Una risposta può essere una funzione: riceve l'input e il client, che sa in quale region sta chiedendo.
// Un comando senza risposta dichiarata viene NEGATO: un test che dimentica una chiamata vede un
// permesso mancante, non un silenzio.
import { ECSClient } from '@aws-sdk/client-ecs'
import { actionOf } from '../server/permissions.js'

const Base = Object.getPrototypeOf(ECSClient.prototype)

export const errore = (name, message = name) => Object.assign(new Error(message), { name })
export const negato = () => errore('AccessDeniedException', 'User is not authorized to perform this action')

export function awsFinto(risposte = {}) {
  const vero = Base.send
  const chiamate = []
  const azioni = new Set()
  Base.send = async function (comando) {
    const nome = comando.constructor.name
    chiamate.push(nome)
    azioni.add(actionOf(this.config.serviceId.toLowerCase().replaceAll(' ', '-'), nome))
    const r = Object.hasOwn(risposte, nome) ? risposte[nome] : negato()
    const out = typeof r === 'function' ? await r(comando.input, this) : r
    if (out instanceof Error) throw out
    return out
  }
  return { chiamate, azioni, ripristina: () => (Base.send = vero) }
}
