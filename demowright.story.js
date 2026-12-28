// Il video demo di Dadaguard: uno SCRIPT, non un file .mp4 che invecchia in un cassetto.
//
// Perché sta qui: un video girato a mano racconta la UI del giorno in cui l'hai girato, e da lì in poi
// mente. Questo si ri-registra con un comando: `demowright` pilota il browser sui dati della MODALITÀ
// DEMO (zero AWS, zero credenziali) e cuce caption, cursore e zoom dentro i frame. Riscritto il
// 28/12/2026 per i cinque posti: l'elenco delle cose rotte e il pannello che dice cosa fare, poi Mappa, Tempo,
// Soldi e Accessi, switch Sviluppo/DevOps e palette ⌘K.
//
// Registrare (server demo su :3001, poi un comando per lingua):
//   npm run build && DADAGUARD_DEMO=1 PORT=3001 node server/index.js
//   npx @matte97p/demowright run demowright.config.js    -o assets/demo.mp4      # EN, landscape
//   npx @matte97p/demowright run demowright.config.it.js -o output/demo-it.mp4   # IT, +verticale
// Con due formati i nomi li decide demowright: `output/demo-it.landscape.mp4` e `.vertical.mp4`.
// L'inglese va in `assets/` perché è l'asset del README; l'italiano in `output/`, che è gitignorato:
// serve per i social e si rigenera, e tre mp4 da 10 MB per rilascio resterebbero in cronologia git
// per sempre.
//
// La GIF del README è un ESTRATTO dei primi 30 secondi (l'aggancio, «Adesso», e `web` su ma non
// coerente), non il tour intero: a 90s peserebbe oltre 10 MB. Si rifà così, con l'ffmpeg che
// demowright si porta dietro (`node_modules/ffmpeg-static/ffmpeg`), e sta sotto i 6 MB:
//   ffmpeg -ss 0 -t 30 -i assets/demo.mp4 -vf "fps=8,scale=700:-1:flags=lanczos,split[a][b];\
//     [a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5" -y assets/demo.gif
//
// Due lingue perché la UI segue il locale del browser: il README parla a chi arriva da GitHub
// (inglese), il verticale serve per LinkedIn (italiano). Stessa storia, stessi selettori, una fonte.
//
// ⚠️ I selettori di `zoom`/`highlight`/`click` si risolvono con `document.querySelector` DENTRO la
// pagina: solo CSS. Niente testo (è tradotto) e niente `nth-child` (cambia al primo riordino): ci si
// aggancia alle ancore `data-posto` (i cinque posti), `data-nav` (le viste del posto aperto), `data-ruolo` e
// `data-view` (`cerca`, `cose`), `data-gruppo` (rotto, da guardare), `data-signal`/`data-service` (righe),
// `data-tab` (schede), `data-build` e `data-cron`, più le classi dei componenti di `web/ui/`
// (`.ui-verdetto`, `.ui-drawer`, `.ui-fix`, `.ui-cmd`, `.ui-pal`), che sono il design system e non
// cambiano a ogni pagina. Un selettore mancante non ferma `zoom`/`highlight` ma ferma `wait`/`click`: se il
// video si rompe, si rompe su una navigazione, non su un'inquadratura vuota.

// Il posto in alto (Adesso, Mappa, Tempo, Soldi, Accessi) e, dentro il posto aperto, la sua vista: i
// bottoni delle viste esistono solo quando si e' gia' nel posto.
const posto = (key) => `[data-posto="${key}"]`
const nav = (route) => `.ui-viste [data-nav="${route}"]`

// Camera più svelta dei default (750ms per lo zoom, 600 per il ritorno): in un tour ci sono molte
// inquadrature, e un terzo di secondo a testa fa secondi di movimento che non dicono niente. Uno step
// che porta la sua `duration` la tiene: il default riempie solo dove non è scritto.
const camera = (s) =>
  s.type === 'zoom' ? { duration: 520, ...s } : s.type === 'zoomReset' ? { duration: 420, ...s } : s

// Gira prima degli script della pagina, a ogni caricamento. Due cose:
//  · ruolo e tema fissi: il video parte da «Sviluppo» in chiaro qualunque cosa ricordi il browser;
//  · gli appunti: nel Chromium headless `navigator.clipboard.writeText` viene rifiutato (manca il
//    permesso), e il bottone direbbe «Selezionalo a mano» proprio nell'inquadratura che mostra che il
//    comando si copia. Qui si finge riuscito: il video non ha appunti da riempire.
const init = `
  try {
    if (!sessionStorage.getItem('dw-init')) {
      localStorage.setItem('dadaguard-ruolo', 'dev')
      localStorage.setItem('opsdash-dark', '0')
      sessionStorage.setItem('dw-init', '1')
    }
  } catch {}
  try { if (navigator.clipboard) navigator.clipboard.writeText = () => Promise.resolve() } catch {}
`

export function story(lang = 'en') {
  const en = lang !== 'it'
  const say = (inEnglish, inItaliano) => (en ? inEnglish : inItaliano)

  return {
    name: en ? 'dadaguard' : 'dadaguard-it',
    // Indirizzo sovrascrivibile: registrare non deve costringere a spegnere il server di sviluppo, che
    // di solito occupa proprio la 3001 (`DADAGUARD_DEMO_URL=http://localhost:3097`).
    url: process.env.DADAGUARD_DEMO_URL || 'http://localhost:3001',
    // La UI di Dadaguard si traduce dal locale del context: qui si decide la lingua del prodotto,
    // non solo quella delle caption.
    locale: en ? 'en-US' : 'it-IT',
    // 1366×768 e non 1280×720: a 1280 la barra in alto (cinque ambienti, Sviluppo/DevOps, ⌘K, la
    // freschezza dei dati) va a capo su due righe, e il video mostrerebbe un layout che a chi la usa
    // su un portatile non capita. demowright riscala a 1280×720 (stesso 16:9, fattore 0,94): il testo
    // resta leggibile anche nella GIF del README.
    viewport: { width: 1366, height: 768 },
    // Il marchio della UI è grafite, che sul fondo scuro della card finale sparirebbe: l'accento del
    // video (anello, clic, sottotitolo finale) è il blu «info» della UI, che non vuol dire uno stato.
    theme: { accent: '#2563c9' },
    init,
    steps: [
      // ── Adesso: la domanda che viene prima di tutte ──────────────────────────────────────────
      { type: 'wait', selector: '[data-view="cose"] [data-signal]' },
      {
        type: 'caption',
        text: say('A 200 OK only tells you the endpoint answers.', 'Un 200 OK ti dice solo che l’endpoint risponde.'),
        duration: 2600,
      },
      {
        type: 'caption',
        text: say(
          'Dadaguard asks the harder question: is it up AND coherent?',
          'Dadaguard fa la domanda difficile: è su E coerente?',
        ),
        duration: 3000,
      },
      { type: 'highlight', selector: '[data-gruppo="crit"]', pad: 4 },
      {
        type: 'caption',
        text: say('Now: first what is broken, in plain words.', 'Adesso: prima quello che è rotto, in parole semplici.'),
        duration: 3200,
      },
      { type: 'highlightHide' },
      { type: 'click', selector: '[data-gruppo="crit"] [data-signal="service"]' },
      { type: 'wait', selector: '.ui-drawer .ui-fix' },
      {
        type: 'caption',
        text: say('Click a row: what is happening, what to do, who suffers.', 'Clicchi una riga: cosa succede, cosa fare, chi ne soffre.'),
        duration: 3200,
      },
      { type: 'click', selector: '.ui-drawer .ui-cmd button' },
      {
        type: 'caption',
        text: say('Start from a read-only command, ready to copy.', 'Si parte da un comando di sola lettura, pronto da copiare.'),
        duration: 2600,
      },
      { type: 'key', key: 'Escape' },

      // ── Sviluppo / DevOps: la stessa flotta, due mestieri ────────────────────────────────────
      { type: 'click', selector: '[data-ruolo="ops"]' },
      {
        type: 'caption',
        text: say('Switch to DevOps: infrastructure, spend and access join in.', 'Passa a DevOps: entrano infrastruttura, spesa e accessi.'),
        duration: 2800,
      },
      { type: 'scroll', selector: '[data-view="cose"] [data-service="web"]', duration: 600 },
      { type: 'highlight', selector: '[data-view="cose"] [data-service="web"]', pad: 4 },
      {
        type: 'caption',
        text: say('Take web. It answers 200, so an uptime monitor calls it green.', 'Prendi web. Risponde 200, quindi per un uptime monitor è verde.'),
        duration: 2800,
      },
      { type: 'highlightHide' },
      { type: 'click', selector: '[data-view="cose"] [data-service="web"]' },
      { type: 'wait', selector: '.ui-drawer .cs' },
      // «Cosa succede», in cima al pannello: una riga per controllo che non va, versione e Terraform.
      { type: 'highlight', selector: '.ui-drawer .cs', pad: 4 },
      {
        type: 'caption',
        text: say(
          'But it runs v1.9.0 where v2.0.0 was expected, and AWS no longer matches Terraform.',
          'Ma gira v1.9.0 dove era atteso v2.0.0, e AWS non combacia più con Terraform.',
        ),
        duration: 3600,
      },
      { type: 'highlightHide' },
      { type: 'key', key: 'Escape' },

      // ── Mappa: chi ne soffre ─────────────────────────────────────────────────────────────────
      { type: 'click', selector: posto('mappa') },
      { type: 'wait', selector: '.react-flow__node' },
      {
        type: 'caption',
        text: say('Map: who depends on whom, read from AWS. Nothing to draw by hand.', 'Mappa: chi dipende da chi, letto da AWS. Niente da disegnare a mano.'),
        duration: 3200,
      },

      // ── Tempo: tutto quello che si è mosso, sulla stessa scala ───────────────────────────────
      { type: 'click', selector: posto('tempo') },
      { type: 'wait', selector: '[data-cron]' },
      {
        type: 'caption',
        text: say('Time: every release and every cron on one line of 24 hours.', 'Tempo: ogni rilascio e ogni cron sulla stessa riga di 24 ore.'),
        duration: 3200,
      },
      { type: 'click', selector: nav('/deploy') },
      { type: 'wait', selector: '[data-build="billing-worker"]' },
      { type: 'scroll', selector: '[data-build="billing-worker"]', duration: 800 },
      { type: 'highlight', selector: '[data-build="billing-worker"]', pad: 4 },
      {
        type: 'caption',
        text: say(
          'A restart forced outside the CI, and refused. It made no build, so no other view would say it.',
          'Un riavvio forzato fuori dalla CI, e respinto. Non ha prodotto build: nessun’altra vista lo direbbe.',
        ),
        duration: 4000,
      },
      { type: 'highlightHide' },
      { type: 'scroll', y: 0, duration: 400 },
      { type: 'click', selector: nav('/cron') },
      // La storia racconta l'elenco delle corse: lo sceglie, nel caso l'ultima vista fosse l'andamento.
      { type: 'click', selector: '[data-tab="elenco"]' },
      { type: 'wait', selector: '[data-cron="catalog-crawler"]' },
      { type: 'highlight', selector: '[data-cron="catalog-crawler"]', pad: 4 },
      {
        type: 'caption',
        text: say(
          'One block per run: green ended fine, red did not. Open a cron to read the logs of one single run.',
          'Un blocco per corsa: verde è finita bene, rosso no. Apri un cron e leggi i log di quella corsa.',
        ),
        duration: 3800,
      },
      { type: 'highlightHide' },

      // ── Soldi: cosa si può smettere di pagare ────────────────────────────────────────────────
      { type: 'click', selector: posto('soldi') },
      { type: 'wait', selector: '.cd-voce' },
      { type: 'zoom', selector: '.ui-verdetto h1', scale: 1.3 },
      {
        type: 'caption',
        text: say('Money: what you can stop paying, starting from the biggest.', 'Soldi: cosa puoi smettere di pagare, dalla voce più grande.'),
        duration: 3000,
      },
      { type: 'zoomReset' },

      // ── Accessi: quali porte sono aperte ─────────────────────────────────────────────────────
      { type: 'click', selector: posto('accessi') },
      { type: 'wait', selector: '.cd-voce' },
      {
        type: 'caption',
        text: say('Access: which doors are open, and which one to close today.', 'Accessi: quali porte sono aperte, e quale si chiude oggi.'),
        duration: 3000,
      },

      // ── ⌘K: un campo solo per saltare ovunque ────────────────────────────────────────────────
      { type: 'click', selector: '[data-view="cerca"]' },
      { type: 'wait', selector: '.ui-pal input' },
      { type: 'type', selector: '.ui-pal input', text: 'notif', perChar: 110 },
      {
        type: 'caption',
        text: say('⌘K jumps to any service or page.', '⌘K salta a qualunque servizio o pagina.'),
        duration: 2200,
      },
      { type: 'key', key: 'Enter' },
      { type: 'wait', selector: '.ui-drawer .ui-fix' },
      { type: 'highlight', selector: '.ui-drawer .ui-fix', pad: 4 },
      {
        type: 'caption',
        text: say(
          'notifier: a secret it needs does not exist. Dadaguard reads names, never values.',
          'notifier: manca un secret che gli serve. Dadaguard legge i nomi, mai i valori.',
        ),
        duration: 3600,
      },
      { type: 'highlightHide' },

      {
        type: 'endcard',
        title: 'Dadaguard',
        subtitle: say(
          'coherence watchdog for AWS · read-only · no LLM · github.com/matte97p/dadaguard',
          'watchdog di coerenza per AWS · sola lettura · no LLM · github.com/matte97p/dadaguard',
        ),
        duration: 3000,
      },
    ].map(camera),
  }
}
