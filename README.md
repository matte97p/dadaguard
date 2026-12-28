<p align="center">
  <img src="assets/logo.png" alt="Dadaguard" width="120">
</p>

<h1 align="center">Dadaguard</h1>

<p align="center">
  Il tuo <code>200&nbsp;OK</code> mente. Dadaguard diventa <b>giallo</b> quando un servizio è <b>su</b> ma non <b>coerente</b> —<br>
  versione, runtime, secret, Terraform. Watchdog DevOps · local-first · read-only · <b>no-LLM</b>.
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/matte97p/dadaguard?color=7c3aed" alt="release">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT">
  <a href="https://github.com/matte97p/dadaguard/pkgs/container/dadaguard"><img src="https://img.shields.io/badge/ghcr.io-dadaguard-2496ED?logo=docker&logoColor=white" alt="container image"></a>
  <a href="https://hub.docker.com/r/matte97/dadaguard"><img src="https://img.shields.io/docker/pulls/matte97/dadaguard?logo=docker&label=pulls&color=2496ED" alt="Docker pulls"></a>
  <a href="https://github.com/matte97p/dadaguard/stargazers"><img src="https://img.shields.io/github/stars/matte97p/dadaguard?style=social" alt="stars"></a>
</p>

<p align="center">
  <img src="assets/demo.gif" alt="Dadaguard in azione: l'elenco delle cose rotte, il pannello che dice cosa fare, e un servizio che risponde 200 ma non è coerente" width="700"><br>
  <sub>I primi 30 secondi · <a href="assets/demo.mp4">▶ tour completo (74s)</a> · girato con <a href="https://github.com/matte97p/demowright">demowright</a> da <a href="demowright.story.js">uno script che vive qui</a>: cambia la UI, si ri-registra</sub>
</p>

**Provalo in 10 secondi, senza AWS** — immagine pubblica, dati finti, zero config:
```bash
docker run -p 3001:3001 -e DADAGUARD_DEMO=1 ghcr.io/matte97p/dadaguard:latest
# → http://localhost:3001
```

Un uptime monitor ti dice se un endpoint risponde `200`. Dadaguard va oltre: la versione deployata è quella attesa? il runtime reale (task *running* vs *desired*) è a posto? i secret che il servizio usa esistono? lo stato combacia con Terraform? Un servizio "verde" altrove qui può diventare **giallo**.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/adesso-dark.jpeg">
    <img src="assets/adesso-light.jpeg" alt="Adesso: quante cose sono rotte, richieste, errori e tempo di risposta delle ultime 24 ore, l'elenco di quelle rotte e di quelle da guardare, e accanto la scheda di quella scelta, con cosa succede e cosa fare" width="820">
  </picture><br>
  <sub><b>Adesso</b> · l'andamento delle ultime 24 ore coi rilasci segnati sopra, poi quello che è rotto e quello da guardare. Ogni riga dice già cosa fare; accanto c'è <b>cosa succede</b>, <b>il bottone per cominciare</b> e <b>chi ne soffre</b>.</sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/deploys-dark.jpeg">
    <img src="assets/deploys-light.jpeg" alt="Vista Rilasci: il verdetto in una riga, poi un servizio per riga con com'è andato l'ultimo rilascio e i rilasci delle ultime 24 ore sulla linea del tempo" width="820">
  </picture><br>
  <sub>Vista <b>Rilasci</b> · in cima il verdetto, poi una riga per servizio, prima i falliti: <b>cosa è successo</b>, <b>chi l'ha lanciato</b> (anche fuori dalla CI) e i rilasci delle ultime 24 ore. Un clic apre il motivo, le fasi e i link. Gli account si scoprono da soli dai profili SSO di <code>~/.aws/config</code>.</sub>
</p>

## Segnali
- **Esecuzioni dei cron**: quali stanno girando **adesso** (col tempo che cresce), com'è finita ogni
  singola corsa, e i **log della singola esecuzione** invece dell'ultima ora del job. Cron su ECS RunTask
  (due sorgenti: API ECS per le run vive e l'exit code, log per lo storico) · cron Lambda (coppie
  `START`/`REPORT`) · opzionale un orchestratore **Prefect**, per i job lunghi che girano fuori da AWS
  Ogni cron si chiama col **percorso del suo codice**, dal tag AWS `Codice` della task definition o della
  funzione (`<repo>/<percorso>`, o un indirizzo intero per il codice di altri), con il link al sorgente:
  `DADAGUARD_GITHUB_ORG` è l'organizzazione dei `<repo>/<percorso>`, `DADAGUARD_GITHUB_REF` il ramo
  (default `main`). Senza tag resta il nome dello schedule; per i cron Lambda serve `lambda:ListTags`.
  La vista **Nel tempo** dice com'è andata negli ultimi 7 o 30 giorni (corse riuscite, fallite, saltate,
  durata di solito per cron) senza leggere righe di log: metriche di Lambda e stream dei job ECS
  (`GET /api/runs/storico`, `logs:DescribeLogStreams`)
- **Liveness** + latenza
- **Versione** deployata vs attesa
- **Runtime** AWS reale: ECS · ASG · Lambda (con dead-man switch per le cron) · RDS/Aurora · ALB · EC2
- **Secret** presenti (SSM / Doppler) — solo per **nome**, mai i valori
- **Drift** vs Terraform: leggero (state ↔ AWS) e completo (`terragrunt plan`, on-demand)
- **Risorse non gestite** da Terraform
- **Sprechi** (EIP / NAT / EBS orfani) + **Costi** per servizio (AWS Cost Explorer)
- **Quanto si usa** (accanto a Spesa): quanto della capacità pagata si usa davvero, chi è al limite e chi è più
  grande del necessario; quello che si recupera sta in **Da fare**, dalla voce più redditizia. Calcolo (ECS su Fargate, tutti i servizi, non solo quelli
  monitorati) e database (RDS): taglia giusta dal p95 di CPU e memoria, minimo dell'autoscaling troppo
  alto, ambienti non di produzione accesi di notte, worker che possono andare su Spot, classe del
  database una taglia sotto. Le due settimane di CPU, memoria e copie accese stanno nella scheda di ogni risorsa.
  Prezzi dal listino (`pricing:GetProducts`), Spot dalla spesa vera. Opzionale, dentro Postgres: righe
  morte, indici mai usati, lock (`DADAGUARD_PG_URLS` con `account/id=postgresql://…`, utente con
  `pg_read_all_stats`, `DADAGUARD_PG_CA` per verificare il certificato; anche Postgres fuori da RDS)
- **Budget** e **anomalie di costo**: consumo *e* proiezione a fine periodo (un budget al 65% con la proiezione al 123% è il momento in cui c'è ancora tempo per intervenire)
- **Tempi dei rilasci**: la vista **Nel tempo** di Rilasci è una dashboard sugli ultimi 7, 30 o 90 giorni, servizio per
  servizio: dove va il tempo (CI, attese, build, deploy), dal push a in produzione con la fascia fino al p90,
  rilasci riusciti e falliti, e una riga per servizio con la sua curva con ripristino dopo un fallimento,
  attesa fra staging e produzione e i servizi **più lenti del solito**. Lo storico si rilegge da CodeBuild e
  dai run di GitHub Actions (la GitHub App del quadro, con un tetto di letture per giro); niente database.
  Le stesse misure in `/metrics`, con una dashboard Grafana pronta in `deploy/grafana/`
- **Deploy fatti a mano**: riavvii forzati e hotfix lanciati fuori dalla CI, con chi ha premuto — azioni che non producono nessuna build e che nessuna vista mostrava
- **WAF** (Cloudflare): richieste **fermate** per zona e per regola — traffico che non arriva ai servizi, quindi assente da ogni log applicativo
- **Topologia** che risponde a due domande, «se questo si ferma chi ne soffre?» e «questo è rotto da cosa dipende?»: le relazioni le **deduce da AWS** (configurazioni, event source, indirizzi dei load balancer con la porta, permessi IAM, security group). Si guarda un servizio alla volta, con chi lo usa a sinistra e cosa usa a destra; niente da dichiarare a mano

## Principi
- **No LLM** — deterministico: niente costi, latenza o non-determinismo.
- **Read-only sull'infra** — non crea/modifica/distrugge nulla; l'infrastruttura si cambia **solo** via Terraform.
- **No persistent result storage** — niente database o storico durevole; cache temporanee in memoria (stato, discovery, Terraform) con TTL limitati. La config (`services.yaml`) viene riletta quando lo stato è ricalcolato, non per ogni risposta servita dalla cache.

## Interfaccia
Cinque posti, ognuno con una domanda sola. In cima una frase colorata dice subito se preoccuparsi.

| Posto | La domanda | Cosa c'è dentro |
|---|---|---|
| **Adesso** | Cosa c'è da sistemare? | Due elenchi: **rotto adesso** e **da guardare**, una riga per cosa: dove, cosa succede, cosa fare. Accanto c'è la scheda di quella scelta (sul telefono si apre con un tocco): il bottone che porta nel posto giusto, l'ultimo errore, chi ne soffre, cosa è cambiato prima. In cima, richieste, errori e tempo di risposta dei servizi web nelle ultime 24 ore: passando su un picco si leggono l'ora, chi ha fatto gli errori e il rilascio di quel momento |
| **Mappa** | Cosa ho, e chi dipende da chi? | Le dipendenze lette da AWS, le reti, l'elenco dei servizi |
| **Tempo** | Cosa è successo, e quando? | Un elenco solo di rilasci e cron, prima quello che è fallito: com'è andata, i segni sulla linea del tempo (24 ore, 7 o 30 giorni) e, con un clic, il motivo, il comando e i log. **Rilasci** e **Cron** sono lo stesso elenco ristretto, con la vista «Nel tempo» |
| **Soldi** | Quanto costa, e cosa si recupera? | **Da fare**: una coda sola, dalla voce più grande. **Spesa**: un mese alla volta, giorno per giorno, e dove sono andati i soldi (per servizio, livello, componente o ambiente). **Quanto si usa**: servizi e database, prima chi è al limite. **Limiti**: budget, quote AWS e piano gratuito in un elenco solo, dal più vicino |
| **Accessi** | Quali porte sono aperte? | **Da chiudere**: cosa è esposto a internet, chiavi vecchie, login andate male e traffico fermato, prima quello di oggi. **Chi è entrato**: persone, database e macchine dall'audit di Teleport. **Chi può entrare**: per persona, per risorsa o per permesso. **Mac del team**: prima chi sta male, col comando da copiare |

In alto si sceglie l'ambiente, nelle pagine che si dividono per ambiente. Tutti vedono tutto, a meno che la configurazione non riservi **Soldi** e **Accessi** a
qualcuno: [come si fa](deploy/CLOUDFLARE_ZERO_TRUST.md#6-chi-vede-soldi-e-accessi-facoltativo). `⌘K` salta a un servizio o a una pagina. Tema chiaro e scuro (segue il sistema finché non lo scegli), italiano e inglese,
anche dal telefono. Gli indirizzi delle pagine non sono cambiati: i link già mandati funzionano.

**Sul telefono** si vede prima quello che è rotto, due righe per cosa. Un tocco apre cosa succede e cosa fare; il resto
(da guardare, grafici, log) è chiuso e si apre quando serve. L'ambiente si sceglie dalla tendina in alto.

**Come app sul telefono.** Su iPhone apri la dashboard in Safari, tocca Condividi e poi «Aggiungi alla schermata Home»:
si apre a schermo intero, con la sua icona. Serve HTTPS. L'app ha una sessione sua, quindi il login si rifà la prima
volta. Se davanti c'è un proxy con login e al posto dell'icona compare una foto della pagina, lascia passare senza
accesso `/apple-touch-icon.png`, `/icon-*.png` e `/manifest.webmanifest`: contengono solo il logo e il nome.

Quello che non si riesce a leggere si vede: la fascia diventa ambra e dice cosa manca, non resta verde.

Livello, owner, comando e link li calcola il server (`server/meta/`), dai dati che AWS già restituisce:
nessuna mappa scritta a mano per nome di risorsa.

## Uso locale
```bash
npm install
npm run dev                              # → http://localhost:5173
```
Auth AWS in locale: profilo SSO/CLI o credenziali di default dell'ambiente. **`services.yaml` è opzionale**: senza, Dadaguard **auto-scopre** i servizi che girano nell'account (read-only). Copialo (`cp services.example.yaml services.yaml`) solo per *fissare* watchlist, versioni attese, account multipli e Terraform.

**Provalo senza AWS** — dati finti, zero credenziali:
```bash
DADAGUARD_DEMO=1 npm run dev
```

### Metadati facoltativi: tag e PostHog
Chi possiede un servizio, dove se ne parla e qual è il suo obiettivo si leggono dai **tag AWS** della
risorsa (Resource Groups Tagging API, una chiamata per chiave e per account). Tag assente = campo vuoto,
mai un servizio rosso:

| Tag | Esempio | Dove si vede |
|---|---|---|
| `dadaguard:team` | `pagamenti` | colonna «di chi» e pagina del servizio |
| `dadaguard:slack` | `#pagamenti-allarmi` | pannello, «Di chi è» |
| `dadaguard:runbook` | `https://wiki.example.com/runbook` | pannello, «Di chi è» |
| `dadaguard:slo` | `0.999` | disponibilità contro obiettivo e budget di errore |
| `dadaguard:posthog` | `shop-checkout-api` | link «Log in PostHog» in «Apri altrove» (vedi sotto) |
| `dadaguard:severity` | `warn` | «Adesso»: un allarme CloudWatch che misura un arretrato, non un guasto, passa da «Rotto» a «Da guardare». Solo `warn` ha effetto, senza tag l'allarme resta rosso |
| `dadaguard:standby` | `failover del worker pagamenti` | «Da fare» in Soldi: un'istanza EC2 o un database fermi apposta escono dagli sprechi e restano elencati come riserva, col motivo |
| `dadaguard:notify` (o `notify`) | `off` | allarmi su Slack: un allarme CloudWatch col tag non viene scritto, nemmeno se ha il tag `team`. Per gli allarmi che servono a CloudWatch o a un riepilogo, quando un altro messaggio dice già la stessa cosa. Se Dadaguard ne aveva già scritto il 🚨 prima del tag, il ✅ del rientro lo scrive lo stesso, anche dopo un riavvio: all'avvio rilegge dai canali i 🚨 delle ultime 6 ore non ancora chiusi (permesso `channels:history` del bot) |
| `dadaguard:close` (o `close`) | `manual` | allarmi su Slack: per un allarme che conta eventi (corse fallite, file persi), che torna OK da solo appena passa una finestra senza eventi nuovi anche se il lavoro perso non l'ha rifatto nessuno. Al rientro, invece del ✅, nel thread del 🚨 esce un ⏳ «quiet again, not closed»; il ✅ arriva quando una persona mette una reazione ✅ sul 🚨 o risponde nel thread con ✅ (controllo ogni 2 minuti, serve il bot). Se scatta di nuovo mentre aspetta, il 🚨 nuovo va nello stesso thread |

Con un progetto PostHog i servizi che portano il tag `dadaguard:posthog` guadagnano il link ai **log**
di PostHog in «Apri altrove», già filtrato su quel servizio e sull'ultima ora. Il valore del tag è il
`service.name` con cui il servizio scrive i log, che di rado coincide col nome della risorsa AWS: per
questo non si deduce. Senza tag, nessun link a PostHog. Il link agli errori non c'è di proposito: le
eccezioni di PostHog arrivano dal browser e non portano il servizio, quindi un filtro per servizio non
troverebbe niente. In `services.yaml`:

```yaml
posthog:
  host: https://eu.posthog.com
  projectId: 12345
```

Permessi di sola lettura in più rispetto a prima: `tag:GetResources` (tag) e
`cloudwatch:DescribeAlarmHistory` (storico della disponibilità). Senza, quei campi restano vuoti e la
pagina lo dice; niente si rompe.

### Filtrare i cron per tag
L'elenco dei cron (`/cron`) accetta `?tag=<chiave>:<valore>` e mostra solo le corse dei job che portano
quel tag AWS, per esempio `/cron?tag=team:payments`. Più `tag` nello stesso indirizzo valgono insieme
(`?tag=team:payments&tag=tier:batch`). Chiave e valore si separano all'**ultimo** `:`, quindi una chiave
con lo spazio dei nomi funziona (`?tag=acme:team:payments`); maiuscole e spazi ai bordi non contano. Si
combina con `?problems=1`, ed è il link giusto per un riepilogo che riguarda un solo gruppo di cron.

Il tag si legge dove Dadaguard lo legge già per il Codice: la task definition di un cron ECS, i tag della
funzione di un cron Lambda. Nessun permesso in più.

Per avere un **menu** per chiave nella pagina, elenca le chiavi in `DADAGUARD_FILTER_TAGS` (separate da
virgola, per esempio `DADAGUARD_FILTER_TAGS=team,owner`): ogni menu offre i valori visti nei cron. Senza
la variabile non c'è nessun menu, ma il parametro dell'indirizzo funziona lo stesso. Al browser arrivano
solo i valori delle chiavi scelte, mai gli altri tag dei job.

In modalità local-first `services.yaml` è anche **editabile dalla dashboard** (aggiungere/togliere servizi dalla watchlist riscrive il file). In cloud la config è read-only e arriva da SSM.

## Deploy
**Self-host in un comando** — gira ovunque (VM, NAS, mini-PC, PaaS), UI in italiano e inglese:
```bash
cp services.example.yaml services.yaml   # cosa monitorare + account
cp .env.example .env                      # accesso AWS read-only (profilo o chiavi)
docker compose up -d                      # → http://localhost:3001
```
In alternativa al build locale c'è l'**immagine pubblicata**: togli il commento `image:` nel compose, o `docker run -p 3001:3001 -v $PWD/services.yaml:/app/services.yaml -v $HOME/.aws:/root/.aws:ro ghcr.io/matte97p/dadaguard:latest`.

Accesso AWS, a scelta: profili `~/.aws` (montati) + `AWS_PROFILE`, chiavi in `.env`, o il ruolo dell'istanza se giri dentro AWS (EC2/ECS). Cross-account: gli account in `services.yaml` usano `roleArn` (AssumeRole). Read-only by design: zero scritture sull'infra.

Ogni account monitorato concede a Dadaguard un ruolo IAM di sola lettura: [esempio Terraform](deploy/dadaguard-readonly-role.example.tf) o la stessa [policy in JSON](deploy/dadaguard-readonly-policy.json) se non usi Terraform (niente `kms:Decrypt`: i valori dei secret restano inaccessibili). Vuoi dare meno permessi? [`docs/permissions.md`](docs/permissions.md) dice a cosa serve ognuno, cosa si perde senza, e ha una policy per ogni gruppo di funzioni.

> **«Chi ha deployato»** — opzionale, nessun permesso extra. La colonna si popola se la tua pipeline di deploy esporta la variabile CodeBuild `DEPLOYER` (letta da `BatchGetBuilds`) oppure tagga la revision della task-def ECS con `deployedBy` (es. l'autore del commit); senza, resta vuota.

### Hosting su AWS Fargate (avanzato, opzionale)
Fargate dietro **Cloudflare Access** (Zero Trust, zero porte pubbliche), con la config iniettata da SSM: vedi [`deploy/README.md`](deploy/README.md). È una delle ricette di hosting possibili — per la maggior parte dei casi `docker compose` basta.

## CLI & metriche
Oltre alla dashboard, due interfacce per il flusso DevOps (read-only, on-demand):
```bash
npm run check                 # esegue tutti i check; exit ≠0 se un servizio è giù
npm run -s check -- --json       # output machine-readable
npm run check -- --fail-on degraded   # soglia più severa (gating di pipeline)
npm run check -- --fail-on unknown    # la più severa: fallisce anche se un check non è verificabile
```
- **`dadaguard scan`** (`npm run -s dadaguard -- scan`): gli stessi controlli da un comando solo, che funziona anche dall'immagine Docker. Dice cosa non è riuscito a leggere, e con `--out` salva tutto in un file per chi non ha credenziali: [guida](docs/cli.md).
- **`dadaguard inspect <servizio>`**: un servizio solo, con i motivi di ogni controllo, da cosa dipende e chi dipende da lui: [guida](docs/cli.md#inspect).
- **`dadaguard report --from scan.json`**: la scansione salvata in testo, Markdown o JSON, con l'impatto di un piano Terraform (`--plan`), senza credenziali AWS: [guida](docs/cli.md#report).
- **GitHub Action**: lo stesso report sulla PR che cambia Terraform, nel riepilogo del job e in un commento che si aggiorna. Solo su repo privati: [guida](docs/github-action.md).
- **Terraform plan JSON** (`npm run plan:json -- plan.json`) — analisi locale e senza valori di un `terraform show -json`: [guida](docs/terraform-plan-json.md).
- **Impatto di un piano Terraform** (`npm run plan:impact -- plan.json`) — quali servizi tocca il piano e chi ne dipende, con la provenienza di ogni dipendenza; anche offline e senza credenziali: [guida](docs/terraform-plan-impact.md).
- **`/metrics`** — formato Prometheus (severità per servizio/check + latenza + running/desired): aggancialo a Grafana/Alertmanager per dashboard, alert e storico, senza che Dadaguard diventi un servizio stateful.
- **`/healthz`** — liveness dell'app (non chiama AWS).
- **`/readyz`** — readiness: 200 quando le cache care (stato e cron) sono piene, o dopo `DADAGUARD_READY_MAX_MS` (default 240 s) comunque. Usalo come health check del container, così un rilascio a rotazione tiene il task vecchio finché il nuovo non è pronto.
- **Dashboard Grafana dei tempi dei rilasci**: `deploy/grafana/dadaguard-tempi.json`: importala (o mettila
  nel provisioning) su un Prometheus che legge `/metrics`. Variabili per account e servizio; lo storico è quello
  di Prometheus, quindi parte da quando lo scrape è acceso. Le serie: `dadaguard_deploy_duration_seconds`
  (`segment` = ci, attesa, coda, build, deploy, totale, lead; `quantile` = 0.5, 0.9), `_failure_ratio`,
  `_last_7d`, `_recovery_seconds`, `_staging_to_prod_seconds`, `_slow`.

## Notifiche Slack (il watchdog che ti chiama)
Una dashboard è una cosa che devi ricordarti di aprire. Con un webhook configurato, Dadaguard guarda la
flotta da sé e scrive su Slack **quando qualcosa attraversa il confine problema/non-problema** —
`🔴` quando un servizio va giù o si degrada, `🟢` quando rientra. Nient'altro: `up → idle` non è un
guasto, e `→ stato sconosciuto` è un problema del controllo, non del servizio.

```bash
DADAGUARD_SLACK_WEBHOOK=https://hooks.slack.com/services/...   # senza questo (o DADAGUARD_WATCH_CANALE) il watcher non parte
DADAGUARD_SLACK_WEBHOOK_CRON=https://hooks.slack.com/...       # opzionale: solo «cron mai partito»
DADAGUARD_WATCH_CANALE=C0123456789       # opzionale: al posto del webhook, scritto dal bot; solo così al rientro la riga diventa ✅
DADAGUARD_WATCH_CANALE_CRON=C0123456789  # opzionale: lo stesso per «cron mai partito»
DADAGUARD_STAGING_CANALE=C0123456789   # opzionale: tutto ciò che è di un account di staging, scritto dal bot in quel canale
DADAGUARD_NOTIFY_CRON_FAILED=1 # opzionale: notifica anche i cron CADUTI (di norma taciuti)
DADAGUARD_WATCH_INTERVAL=300   # secondi tra i giri (default 300; ogni giro costa chiamate AWS)
DADAGUARD_WATCH_CONFIRM=2      # letture consecutive perché una transizione conti (anti-sfarfallio)
DADAGUARD_STATE_FILE=.dadaguard-state.json   # dove ricorda l'ultimo stato annunciato
DADAGUARD_PUBLIC_URL=https://dadaguard.example   # link in fondo al messaggio
DADAGUARD_LANG=en              # lingua dei messaggi (default en; `it` per l'italiano)
```

**Due destinazioni, perché non tutto va detto da Dadaguard.** Se i tuoi cron avvisano già da sé quando
crashano (da noi lo fa `il pacchetto cron condiviso`, col messaggio di errore vero), ridirlo è duplicare — e due canali
che dicono la stessa cosa insegnano a ignorarli entrambi. Quindi:

| Cosa | Dove | Perché |
|---|---|---|
| Cron **mai partito** | `WEBHOOK_CRON` (o il principale, se non lo imposti) | schedule non applicato, target sbagliato, IAM, concorrenza a zero: il job non esiste nel momento in cui dovrebbe parlare, quindi **nessuno** può dirlo dall'interno |
| Cron **caduto** | nessuno | lo scrive il job stesso, con più dettaglio. `NOTIFY_CRON_FAILED=1` per riaccenderlo |
| Allarme CloudWatch con un topic SNS fra le `AlarmActions` | nessuno | lo dice già il suo notifier (allarme → SNS → Lambda → Slack), nel momento in cui scatta e quando rientra. Resta sulla card, con la nota «già notificato su Slack». Quelli senza azione SNS vanno nel `WEBHOOK` |
| Tutto il resto | `WEBHOOK` | task ECS a 0/N, endpoint che non risponde, secret mancante, drift, backup vecchio, certificato in scadenza, bucket pubblico, Bedrock 5xx, worker Cloudflare: oggi non hanno voce da nessuna parte |

Il **rientro** torna dove l'allarme è stato aperto: un rosso che nessuno chiude lascia un canale pieno
di allarmi di cui non sai quali sono ancora aperti.

Tre comportamenti scelti di proposito, perché sono ciò che rende una notifica sopportabile:
- **Al primo giro non annuncia niente**, prende solo nota. Su Fargate il filesystem del task è
  effimero: senza questa regola ogni rilascio rovescerebbe in chat lo stato del mondo.
- **Debounce** (`WATCH_CONFIRM`): un throttle CloudWatch di trenta secondi non sveglia nessuno.
- **Un messaggio per transizione, non per stato**: se resta rosso tre giorni, resta un messaggio.
- **Il canale non si tagga**, in nessun ambiente e per nessuna gravità: niente `<!channel>` né
  `<!here>`. Una sveglia che suona spesso è una sveglia che si smette di guardare, e sveglia dieci
  persone per un guasto che ne riguarda una. Il rosso si vede dal pallino, che è la prima cosa della
  riga; chi vuole essere avvisato imposta le notifiche di questo canale nel **proprio** Slack, dove
  la sveglia se la sceglie invece di subirla.

Se Slack è irraggiungibile lo stato **non** viene salvato: al giro dopo la transizione si riprova,
invece di perdersi perché il webhook era giù per dieci secondi.

## Test
```bash
npm test          # tutto, senza rete e senza credenziali AWS
```
Oltre ai test di logica ci sono i **test di contratto** (`test/contract.test.js`): rigiocano risposte
AWS **vere**, registrate una volta con `scripts/record-aws-fixtures.mjs` e sanificate. Servono perché i
bug interessanti non stanno nella logica ma nell'incontro con AWS — una pagina vuota che arriva con un
`nextToken`, un cron che dichiara un fuso, un tag immagine di 40 cifre. Se AWS cambia una di quelle
forme, quei test cadono: è il loro scopo. Per aggiornarli si ri-registra e si guarda cosa è cambiato.

## Architettura
- `server/` — Express. `GET /api/status` rilegge `services.yaml` ed esegue i check in parallelo (`server/checks/`). Aggiungere un segnale = un file in `checks/` + una riga in `server/status.js`.
- `web/` (React + Vite): la shell e i componenti condivisi stanno in `web/ui/` (token di colore in `web/app.css`, il carattere Atkinson Hyperlegible incluso nel bundle). La home si scarica da sola, il resto si carica quando si apre (`web/pigra.jsx`): Ant Design resta per filtri, log e pochi pannelli, avvolti da `components/conAntd.jsx`. `test/apertura.test.js` fallisce se torna nella prima schermata.
- In cloud Express serve anche il frontend buildato (`dist/`) sulla stessa porta.

## Licenza
[MIT](LICENSE) © 2026 Matteo Perino


---

<sub>🌐 Built by **Matteo Perino** — [matteoperino.dev](https://matteoperino.dev)</sub>
