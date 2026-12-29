# Changelog

All notable changes to Dadaguard are documented here. Format based on
[Keep a Changelog](https://keepachangelog.com/), versioning follows [SemVer](https://semver.org/).

## [Unreleased]

### Added
- **Soldi e Accessi si aprono con un permesso AWS** (29/12/2026). In `permessi:` un'area può nominare un permission set di
  Identity Center (`aws: costs-readonly`): la vede chi ce l'ha, da solo o con un gruppo. Niente elenco di email da tenere
  a mano: tolto il permesso in AWS, si chiude anche qui. Chi non può legge quale permesso chiedere. Email e domini
  valgono ancora.
- **Chi vede Soldi e Accessi lo decide un permesso** (28/12/2026). La sezione `permessi:` del config elenca, per email o
  per dominio, chi può aprire le due aree. Il server controlla la firma del login di Cloudflare Access e rifiuta i dati
  con un 403; chi non può vede scritto perché, e la home dice quali aree mancano. Senza la sezione tutti vedono tutto.
  Sparisce l'interruttore «Sviluppo/DevOps»: nascondeva due voci di menu e partiva su «Sviluppo», quindi chi non lo
  toccava non sapeva che gli mancava qualcosa. Ora «Adesso» mostra a tutti le stesse cose, e ogni riga dice di chi è.
- **Dadaguard come app sul telefono** (28/12/2026). Da Safari, «Aggiungi alla schermata Home»: icona del cane, apertura a
  schermo intero, spazio giusto per notch e bordi, anche in orizzontale. Lo stesso vale per Android e per il computer.
  Sul telefono «Aggiorna» ora sta nel menu dell'ingranaggio, dove prima mancava. Se la dashboard è dietro un login e la
  sessione scade, un avviso lo dice e riporta all'accesso, invece di lasciare i dati fermi. Niente notifiche e niente
  uso senza rete.
- **I grafici della flotta nella home** (28/12/2026). In cima ad «Adesso» ci sono richieste, errori e tempo di risposta
  dei servizi web nelle ultime 24 ore, con lo stesso mirino e i rilasci segnati sopra. Passando su un picco si leggono
  l'ora, il servizio che ha fatto gli errori e il rilascio di quel momento. Un account non letto è scritto per nome, mai
  contato come zero. Usa la stessa lettura della vista «Andamento», con la stessa cache di 5 minuti; con la home aperta
  si paga quello che si pagava con quella vista aperta (il conto è in `server/andamentoServizi.js`).
- **Guida per scrivere un check** (28/12/2026). `docs/writing-a-check.md` ne aggiunge uno dall'inizio alla fine, con un
  esempio che i test eseguono davvero. `npm test` ora dice ogni posto dove manca un check nuovo. Ci sono anche i modelli
  per le issue e per le PR.
- **GitHub Action** (28/12/2026). Scrive il report di un piano Terraform nel riepilogo del job e, se richiesto, in un
  commento sulla PR che resta uno solo e si aggiorna. Legge una scansione salvata: niente credenziali AWS. Su un repo
  pubblico si rifiuta di scrivere, perché il report ha i nomi veri dell'infrastruttura.
- **I permessi AWS, uno per uno** (28/12/2026). `docs/permissions.md` dice a cosa serve ogni permesso, cosa si perde
  senza e chi lo usa nel codice. In `deploy/policies/` c'è una policy per ogni gruppo di funzioni: si parte da `core` e
  si aggiunge quello che serve. Un test confronta codice, documentazione, policy JSON ed esempio Terraform.
- **`dadaguard report --from scan.json`** (28/12/2026). Scrive una scansione salvata in testo, Markdown o JSON, e con
  `--plan` ci aggiunge l'impatto di un piano Terraform. Non chiama mai AWS: il job che commenta una PR non ha bisogno di
  credenziali. Con `--fail-on-plan destroy` esce con 1 se il piano distrugge un servizio monitorato.
- **`dadaguard inspect <servizio>`** (28/12/2026). Mostra un servizio solo: ogni controllo col suo motivo, da cosa
  dipende, chi dipende da lui e con quale prova, e cosa non si è riuscito a leggere. Con `--from` legge un file salvato
  da `scan`, senza chiamare AWS. Se il nome è di più servizi li elenca, invece di sceglierne uno.
- **`dadaguard scan`, il primo comando della nuova riga di comando** (28/12/2026). Fa gli stessi controlli della
  dashboard, dice cosa non è riuscito a elencare o a leggere, e con `--out` salva controlli e dipendenze in un file che
  si può leggere senza credenziali. Funziona anche dall'immagine Docker. `check` e gli altri comandi non cambiano.
- **`plan:impact` dice chi usa un database che nessuno monitora** (27/12/2026). Se il piano tocca un database, una
  cache, un dominio di ricerca o un load balancer fuori dai servizi monitorati, il report elenca chi ne ha
  l'indirizzo in una variabile. Prima diceva solo che la risorsa non era monitorata.
- **Lo stesso per una coda, uno stream, una tabella o un topic** (28/12/2026). Il report elenca chi parte da un loro
  messaggio e chi li nomina in una variabile. Un inventario esportato prima non ha questo dato: va riesportato.

### Changed
- **Un rilascio va online in meno tempo** (29/12/2026). Le prove girano insieme invece che in fila, l'immagine si
  costruisce mentre girano, e il deploy finisce quando risponde solo la versione nuova, senza aspettare che AWS smonti la
  rete di quella vecchia (`deploy/wait-rollout.sh`). All'avvio lo storico e i cron si leggono appena finito lo stato,
  non più a 90 secondi fissi. Le prove sono le stesse di prima.
- **La versione telefono è pensata per il telefono** (28/12/2026). Prima era quella del computer messa in colonna. Ora la
  testata è una riga sola, con l'ambiente in una tendina. «Adesso» mostra solo quello che è rotto, due righe per cosa:
  quello che è da guardare, la spesa e i grafici si aprono con un tocco. Nella pagina di un servizio si vede subito cosa
  succede e cosa fare; grafici, log, istanze e scheda stanno chiusi sotto. Servizi, Tempo, Rilasci e Cron tengono ordine
  e periodo dietro «Filtri». Sullo schermo largo non cambia niente.
- **«Chi ne soffre» e la Mappa non fanno più aspettare un minuto dopo un rilascio** (29/12/2026). La scheda di un guasto
  mostra subito le dipendenze sicure e aggiunge dopo quelle probabili; finché mancano non scrive «nessuno». All'avvio la
  Mappa si legge fra le prime. L'ultimo errore si cerca da solo, invece di leggerne cento per mostrarne uno.
- **Soldi, Limiti, «Quanto si usa» e Accessi si aprono subito** (28/12/2026). Rileggevano AWS mentre uno aspettava, fino a
  dieci secondi. Ora il server consegna il giro precedente con la sua età, ne fa partire uno nuovo, e la pagina si
  aggiorna da sola dopo pochi secondi. Un dato più vecchio di dieci minuti si vede ma non regge un verdetto: la pagina
  dice «sto rileggendo», mai «tutto in ordine». Se la rilettura fallisce si vede l'errore, non il dato di ieri. Chi
  avvisa su Slack continua a leggere dati freschi. Dopo un rilascio queste letture si preparano da sole.
- **Via la libreria grafica antd** (28/12/2026). Restava in tre pezzi vecchi: i filtri di Servizi, «Connessione agli
  account» e «Scopri servizi». Ora usano gli stessi componenti del resto. I filtri sono pillole tutte in vista, invece
  di sette tendine; «Solo problemi» sta con loro e conta nel numero sul bottone «Filtri». Il browser scarica circa
  500 KB in meno (non compressi) quando si aprono. Tolti anche i testi e gli stili che nessuna pagina usava più.
- **Le quattro viste di Accessi, rifatte** (28/12/2026). «Da chiudere», «Chi è entrato», «Chi può entrare» e «Mac del
  team» hanno la stessa forma delle altre pagine: un elenco, prima le cose da sistemare, e accanto la scheda con cosa
  succede e cosa fare. La vecchia pagina Sicurezza e il pannello del firewall stanno dentro «Da chiudere»; il link
  `/sicurezza` ci porta. «Chi può entrare» parte dalle persone e mette in cima chi può fare tutto. Al posto della tabella
  dei Mac, che sul telefono non si leggeva, c'è una riga per Mac con la cosa peggiore. La scelta dell'ambiente compare
  solo nelle pagine che la usano.
- **Soldi rifatto: quattro pagine, una domanda per ognuna** (28/12/2026). **Da fare** è l'unica coda, dalla voce più
  grande. **Spesa** guarda un mese alla volta: si sceglie il mese, si vede giorno per giorno e dove sono andati i soldi.
  Un acquisto pagato in un giorno solo resta fuori dal grafico, scritto sotto. **Quanto si usa** mette servizi e database
  in fila, prima chi è al limite, con due settimane di misure. **Limiti** unisce budget, quote AWS e piano gratuito, e un
  budget vicino per la previsione mostra quella. Gli indirizzi di prima aprono la pagina giusta; i filtri e le viste
  salvate di Efficienza non ci sono più.
- **Le statistiche interne di Postgres si vedono di nuovo** (28/12/2026). Tabelle con righe morte, indici mai usati e
  connessioni ferme su un blocco stanno nella scheda del database, dentro «Quanto si usa».
- **Tempo, Rilasci e Cron sono una pagina sola** (28/12/2026). I tre indirizzi (`/tempo`, `/deploy`, `/cron`) mostrano lo
  stesso elenco: prima quello che è fallito, poi il resto, una riga per servizio o cron con cosa è successo e i suoi
  segni sulla linea del tempo. Un clic apre un pannello con il motivo, il comando, le ultime volte e i log di quella
  corsa. La vista «Nel tempo» è la stessa per rilasci e cron, con una tabella che si ordina. I link di prima, compresi
  quelli già mandati su Slack, aprono la stessa cosa.
- **Servizi è una tabella sola** (28/12/2026). Prima c'erano un elenco e una vista «Andamento» con gli stessi servizi. Ora
  ogni riga ha stato, traffico con la sua curva, errori, tempo di risposta e ultimo rilascio, e si ordina per ognuno.
  Prima chi è rotto, poi chi è da guardare; ordine e periodo stanno nell'indirizzo.
- **La mappa risponde per un servizio alla volta** (28/12/2026). «Se il database si ferma, ne soffrono 5 servizi»: a
  sinistra chi lo usa, a destra cosa usa lui, e sotto chi ne soffre di rimbalzo e passando da chi. Prima era un disegno di
  tutta l'architettura da trascinare e ingrandire. La scelta sta nell'indirizzo, e la vista Rete è un elenco per
  sottorete. Una sottorete non è più detta «privata»: da quello che si legge non si può sapere.
- **I log arrivano subito, e con meno chiamate ad AWS** (28/12/2026). La lettura si allarga in base a quanto scrive il
  servizio, una richiesta alla volta: dove si scrive poco, un giorno costa circa cinque chiamate invece di quattordici.
  Prima le richieste in più superavano il limite di AWS e si aspettavano le riprove. La pagina mostra le righe recenti
  mentre cerca più indietro, e dice fin dove è arrivata. `/api/logs` risponde intera come prima; con `pezzi=1` risponde
  dopo circa un secondo con quello che ha letto, e `finoA` è il valore da passare in `prima` per continuare.
- **WAF, budget, spesa e grafici sono già pronti all'apertura** (28/12/2026). Si leggono all'avvio, e quando scadono si
  consegna il dato di prima con la sua età mentre arriva quello nuovo.
- **Ogni servizio ha la sua pagina, con tutto sulla stessa linea del tempo** (28/12/2026). Prima era un pannello laterale
  con delle schede. Ora richieste, errori, tempi, CPU, memoria e volume dei log stanno uno sotto l'altro, con i rilasci e
  le esecuzioni dei cron segnati sopra: si vede se gli errori sono cominciati dopo un rilascio. Trascinando sul grafico i
  log diventano quelli di quel momento. Si sceglie da un'ora a sette giorni, ogni numero ha il confronto col periodo
  prima, e l'indirizzo si può mandare a un collega. Se non ci sono log nel periodo, si vedono gli ultimi scritti.
- **I log si cercano per testo** (28/12/2026), con `q` anche su `/api/logs`. Nuovo `/api/servizio/metriche`.
- **«Cosa è cambiato» mostra solo le modifiche** (28/12/2026). Le letture e i ruoli presi in prestito non ci sono più, e
  le copie aggiunte o tolte dallo scaling non passano per rilasci. Se l'elenco non è completo, lo dice.
- **La dashboard si apre in un quarto di secondo** (28/12/2026). La prima schermata scarica solo se stessa: le altre
  pagine arrivano a pagina ferma, quindi il primo clic non aspetta, e filtri, log e mappa quando si aprono. Le risposte
  escono compresse, anche i JSON delle API. Sulla demo, a cache vuota: da 1,35 a 0,25 secondi con una rete da ufficio,
  da 2,4 a 0,9 con un telefono in 4G. Se esce una versione nuova a pagina aperta, la pagina si ricarica da sola.
- **Interfaccia ripensata: cinque posti invece di dodici pagine** (28/12/2026). Adesso, Mappa, Tempo, Soldi e Accessi: ogni
  posto risponde a una domanda, e le pagine di prima sono le sue viste. La home è un elenco: prima
  quello che è rotto, poi quello da guardare, e ogni riga dice già cosa fare. Accanto c'è la scheda di quella scelta: un
  bottone che porta nel posto giusto, l'ultimo errore dei log, chi ne soffre e cosa è cambiato prima. Indirizzi,
  parametri e API non cambiano (qualche campo in più), quindi i link già mandati funzionano.
- **Tre pagine nuove** (28/12/2026). `/tempo` mette rilasci e cron sulla stessa riga di 24 ore. `/soldi` mette in fila
  quello che si può smettere di pagare, dalla voce più grande. `/porte` unisce sicurezza, login e firewall in una coda
  divisa per urgenza.
- **Le letture AWS riusano le connessioni** (27/12/2026). Ogni lettura ne apriva una nuova, con DNS e TLS da capo.
  Su una flotta grande era buona parte dell'attesa, e quando la rete rallentava qualche connessione scadeva.

### Fixed
- **Un target rotto dietro un NLB non passa più per un rilascio** (29/12/2026). Con un «unhealthy draining interval» il
  target che fallisce i controlli di salute resta in `unhealthy.draining` anche per ore: Dadaguard lo contava fra quelli
  in transizione e taceva. Ora è un guasto, col motivo che dà AWS.
- **Un load balancer con i controlli di salute spenti non è più rosso** (29/12/2026). È il caso predefinito quando dietro
  c'è una Lambda: AWS non misura quei target, e Dadaguard scriveva «nessun target è sano». Ora la scheda è grigia e dice
  perché. Se accanto ci sono target misurati, il colore lo decidono loro.
- **Una quota AWS non letta non passa più per «nessuna quota vicina»** (29/12/2026). Se un servizio non risponde, in «Limiti»
  e «Soldi» compare quale, in che account e perché; gli altri restano in elenco. Se non risponde nessuno, è l'account intero a
  risultare non letto. La lettura si rifà presto, invece di restare a metà per un quarto d'ora. In `/api/quotas` si aggiunge
  `nonLette`.
- **I filtri ci sono sempre e fanno quello che dicono** (29/12/2026). La scelta dell'ambiente è in ogni pagina e resta dopo
  un ricaricamento; in «Chi è entrato» e «Mac del team», che non si dividono per ambiente, è ferma su «Tutti gli ambienti» e lo dice.
  In «Soldi» filtrava senza farsi vedere. «Chi può entrare» ora segue l'ambiente, e chi non si sa dove
  entra resta in elenco. Fra le tre viste di «Tempo» restano periodo, ordine e ricerca, e una ricerca fatta lì non
  accorcia più «Servizi». Le ricerche negli «Accessi» stanno nell'indirizzo. «Terraform» compare solo se il dato c'è: senza,
  svuotava la lista.
- **Più comodo col telefono** (29/12/2026). «Altri N» in «Adesso» si tocca senza mirare, e in «Tempo» la riga sotto il nome
  va a capo invece di finire coi puntini. Sotto il nome di un cron ora c'è quello che ha in «Adesso» e in «Servizi»: prima
  lo stesso cron sembrava due cose diverse. «Reaper» è diventato «job di pulizia», e in «Soldi» i consumi del Marketplace
  si leggono («input tokens»).
- **Un cron ancora in corso non risulta più fallito** (29/12/2026). Un job ECS più lungo del solito, che non aveva ancora
  scritto il suo segnale di riuscita, diventava rosso in «Adesso» e in «Cron» mentre girava. Ora Dadaguard chiede prima
  a ECS se il task è vivo: se lo è, dice «sta girando adesso». Un fallimento registrato resta un fallimento.
- **«Senza un secondo fattore» solo per chi ha una password** (29/12/2026). Gli utenti IAM con le sole chiavi, cioè le
  macchine, non entrano nella console e non possono avere un MFA: prima risultavano da sistemare lo stesso. Serve il
  permesso nuovo `iam:GetLoginProfile`; senza, il controllo risulta non letto. In «Da chiudere» il «Cosa fare» ora è
  quello di quel problema, non uno uguale per tutti.
- **In «Soldi» le spese insolite si distinguono** (29/12/2026). Ogni riga dice il tipo di consumo e i giorni: prima due
  anomalie dello stesso servizio sembravano la stessa. Quelle finite da più di una settimana stanno in fondo, sotto «Già
  rientrate», e non contano fra le voci fuori dal previsto. Il filtro degli account ora vale anche qui.
  In «Spesa» una voce nuova dice «in novembre non c'era» invece di «nuovo su novembre».
- **Il server non si ferma più per qualche secondo a ogni rilettura** (29/12/2026). Per sapere quando un cron doveva
  partire, Dadaguard provava un minuto alla volta, anche per settimane. Con molti cron teneva occupato il server, e chi
  apriva una pagina in quel momento aspettava. Ora va per ore e salta i giorni in cui il cron non può partire: stesse
  risposte, cambio dell'ora compreso.
- **Un cron fallito dice sempre da quando** (29/12/2026). In «Adesso» alcune righe dicevano «Il cron è fallito» senza il
  tempo, perché il server lo sapeva e non lo mandava.
- **Un servizio non è più «a posto» in una pagina e «da guardare» in un'altra** (29/12/2026). «Adesso» contava anche
  deploy falliti, cron saltati e richieste in errore, l'elenco dei Servizi solo i controlli. Ora elenco, conteggi, filtro
  «Solo problemi» e pagina del servizio usano lo stesso giudizio: il più grave fra i due.
- **I log coperti dalla scheda** (28/12/2026). Sotto i 1200 pixel la scheda «cosa succede» di un servizio restava ferma in
  alto mentre la pagina scorreva, sopra i log che si volevano leggere.
- **«Da chiudere» non è più verde se non ha potuto guardare** (28/12/2026). Con la sessione AWS scaduta o un permesso
  mancante i controlli di sicurezza fallivano in silenzio, e la pagina diceva «Nessuna porta aperta». Ora dice quali
  account non si sono letti e perché; `/api/security` li elenca in `unread`. Lo stesso vale per il portale AWS: una
  sessione scaduta non diventa più «nessuna persona».
- **«Chi può entrare» dice quando il portale AWS non risponde** (28/12/2026). Se la lettura di Identity Center falliva,
  una risorsa risultava senza nessuno che potesse arrivarci. Ora la scheda dice che la lettura non è riuscita e perché.
- **Il link di un accesso apre la voce giusta** (28/12/2026). «Da chiudere» guarda 24 ore ma apriva una pagina ferma a
  un'ora, dove la voce poteva non esserci.
- **La linea del tempo di «Tempo» è di nuovo leggibile** (28/12/2026). I segni finivano tutti a sinistra, uno sopra
  l'altro: i grafici della pagina di un servizio usavano gli stessi nomi di classe. Un test ora ferma due fogli di stile
  che definiscono la stessa classe.
- **Il traffico non è più contato due volte** (28/12/2026). Con un bilanciatore monitorato insieme ai servizi che gli
  stanno dietro, la home e la vista «Andamento» sommavano le stesse richieste e gli stessi errori due volte. Ora conta il
  bilanciatore, che vede anche i servizi non monitorati, e gli errori portano il nome del servizio che li ha fatti.
- **Un cron che sta ancora girando non è più segnato come fallito** (28/12/2026). Bastava una riga di errore nel log a
  metà corsa per accendere il rosso, anche su un lavoro che poi finiva bene. Ora si guarda se il task ECS è ancora vivo:
  se lo è, la pagina dice che sta girando e che l'esito si saprà alla fine. Un esito certo di ECS vince sempre.
- **I log recenti di un servizio non sono più sempre vuoti** (28/12/2026). Senza un intervallo scelto il server leggeva
  la finestra del 1970 e scriveva «nessun evento» su ogni servizio. Lo stesso valeva per le esecuzioni ancora in corso.
- **Un cron che si è ripreso da solo non è più rosso** (28/12/2026). Bastava una corsa fallita nelle ultime 24 ore, anche
  con migliaia di corse riuscite dopo. Ora la home lo segnala solo se dopo il fallimento non ha più girato bene.
- **Il numero accanto ad «Adesso» è lo stesso in ogni pagina** (28/12/2026). La home leggeva più fonti delle altre pagine,
  e il conteggio cambiava navigando.
- **La pagina Deploy conta i servizi da sistemare, non i tentativi** (28/12/2026). Un servizio fallito tre volte e poi
  ripartito non la tiene più rossa.
- **Una pagina che non riesce a leggere non è più verde** (28/12/2026). Col server in errore la pagina Cron diceva «tutti i
  cron sono a posto», e una flotta senza servizi «tutto a posto». Ora la fascia è ambra e dice cosa non si è letto,
  oppure che non c'è niente da controllare.
- **Un'offerta gratuita finita non è più rossa** (28/12/2026). Da lì in poi si paga, ma non si ferma niente: è ambra. Il rosso
  resta alle quote AWS, che bloccano davvero.
- **Un bucket non letto non è più un bucket pubblico** (28/12/2026). Se la lettura del Public Access Block era negata, la
  pagina Sicurezza segnalava il bucket come senza blocco, con gravità alta. Ora dice che non l'ha letto e perché.
- **L'header non nasconde più pagine che funzionano** (28/12/2026). Se l'organizzazione vieta alcune region,
  l'autodiagnosi dei permessi dava per negate anche letture permesse, perché non diceva ad AWS in quale region.
- **Gli esempi di ruolo IAM ora hanno tutti i permessi che servono** (28/12/2026). Ne mancavano 10 nell'esempio
  Terraform e 21 nella policy JSON, fra cui le regole dei load balancer, le build di CodeBuild, i budget e le anomalie
  di spesa: quelle parti restavano vuote. Tolti due permessi che nessuno usa. Chi ha copiato la policy la deve aggiornare.
- **Una Lambda non risulta più usata da chi non può chiamarla** (28/12/2026). Se condivideva il security group con
  un'app, chi poteva raggiungere l'app sembrava dipendere anche dalla Lambda. Ma a una Lambda nessuno si collega dalla
  rete: si invoca dall'API di AWS. Le frecce in partenza dalla Lambda restano.
- **Due fornitori con un dominio `.co.uk` non sono più lo stesso nodo** (28/12/2026). La topologia raggruppava gli
  indirizzi esterni sulle ultime due parole del nome: `acme.co.uk` e `other.co.uk` diventavano tutti e due `co.uk`, e
  due servizi sembravano dipendere dalla stessa cosa. Vale per ogni suffisso di paese in due pezzi (`com.au`, `gov.it`).
- **La topologia legge tutte le region di un account, e tutte le pagine di un elenco** (28/12/2026). Load balancer,
  security group e subnet si leggevano solo nella region del primo servizio trovato, e di listener, regole, target
  group, sorgenti evento e policy dei ruoli arrivava solo la prima pagina. In entrambi i casi mancavano delle frecce
  senza nessun avviso. Se una region o una pagina non si legge, ora lo si dice.
- **Un cron non letto non sparisce più in silenzio, e la pagina Rete non inventa «senza VPC»** (28/12/2026). Se
  AWS limitava le richieste o negava un permesso, uno schedule mancava dall'elenco senza che nessuno lo dicesse, e
  un servizio non letto finiva fra quelli fuori da ogni VPC. Ora la lettura si riprova, e se non riesce lo dicono la
  pagina, la discovery e il report di `plan:impact`. La pagina Rete colloca anche load balancer e task schedulati.
- **Una richiesta di credenziali per account, non una per lettura** (27/12/2026). Ogni client AWS chiedeva le sue:
  un `AssumeRole` a testa con un ruolo, una richiesta al portale SSO con un profilo. Con molti servizi il
  portale rispondeva 429, e una lettura falliva per un limite che non era del servizio letto. Ora le credenziali
  si ricordano fino a cinque minuti prima della scadenza.
- **Una lettura AWS non riuscita non si scambia più per «nessuna dipendenza»** (27/12/2026). Se AWS limitava le
  richieste, un servizio perdeva i suoi archi nella topologia e in `plan:impact` senza nessun avviso. Ora la
  lettura si riprova, e se non riesce lo dicono il report, l'inventario, il log e la pagina, con il motivo.
- **Una lettura AWS si riprova anche verso la fine di una flotta grande** (27/12/2026). Il minuto a disposizione
  partiva dalla prima riprova: chi falliva dopo non ne aveva nessuna. Ora conta il tempo speso a riprovare. Un
  problema di rete ha il suo motivo (`network`) e il suo nome (`ENOTFOUND`), dove prima si leggeva solo `Error`.
- **Un indirizzo email in una variabile non è più una dipendenza** (27/12/2026). `posta@example.com` creava una
  freccia verso `example.com`, come se il servizio ci si collegasse. Lo stesso facevano le origini ammesse
  (`CORS_ALLOWED_ORIGINS`), che dicono chi può chiamare il servizio e non chi chiama lui. Gli URL con le
  credenziali restano.
- **I cron su ECS compaiono fra chi soffre se un database o una cache si ferma** (27/12/2026). La topologia
  non leggeva nulla di ciò che usa un task schedulato, e un cron risultava senza dipendenze. Ora variabili e
  ruoli arrivano dalla task definition, security group e subnet dallo schedule. Vale anche per
  `plan:impact`. Nessun permesso nuovo.
- **Gli errori di un servizio che scrive log JSON si leggono nel thread dell'allarme** (24/12/2026). Una
  riga JSON finiva nel messaggio com'era, e la pulizia dei valori lunghi copriva proprio il messaggio e
  l'eccezione (`"exception":"…"`). Ora si legge come una riga di testo: livello, modulo, messaggio e la
  causa presa dallo stack, con file e riga sotto. Le righe JSON a livello INFO e DEBUG non contano.
- **Il thread di un allarme non dice più «nessun errore» quando l'errore c'è** (24/12/2026). Logs
  Insights può non trovare ancora le righe scritte meno di un minuto prima, e un allarme che scatta al
  primo errore legge proprio in quel minuto. Ora, se la prima lettura è vuota o fallisce, il 🚨 parte
  subito e un minuto dopo Dadaguard rilegge i log e corregge il thread e il messaggio (`chat.update`). Se
  l'allarme nel frattempo è rientrato si corregge solo il thread. Col webhook la lettura resta una.
- **Il log non perde più l'ora della riga** (22/12/2026). Un campo del contesto chiamato `ts` (il
  messaggio Slack di una modifica non riuscita) copriva l'ora della riga di log. Ora quel campo si
  chiama `messaggio`, e `ts`, `level` e `msg` del logger non si possono più coprire.

### Changed
- **All'avvio i vecchi 🚨 già rientrati diventano ✅** (22/12/2026). Il verde al rientro vale dai
  messaggi nuovi; quelli scritti prima restavano rossi. All'avvio, in background, Dadaguard rilegge
  gli ultimi 30 giorni dei canali degli allarmi e rende ✅ le righe del bot il cui allarme ha avuto un
  ✅ dopo (in testa al canale o come ultima parola nel thread). Una riga senza ✅ dopo resta rossa:
  l'allarme può essere ancora acceso. Va piano apposta (una chiamata a Slack ogni 1,3 secondi) e non
  ritarda gli allarmi; i messaggi mandati col webhook restano come sono.
- **Spesa: si vede quando i numeri stanno cambiando** (22/12/2026). Cambiando mese, categoria o
  valore, riepilogo, lente per servizio e lente per componente restavano sui dati del filtro di prima
  finché arrivavano i nuovi, senza nessun segnale. Ora i dati vecchi restano sbiaditi con la scritta
  «Aggiorno i dati per i filtri scelti…».
- **Al rientro il 🚨 di partenza diventa ✅** (22/12/2026). Prima il messaggio originale restava 🚨 e
  il rientro si leggeva solo nella risposta: scorrendo il canale non si capiva cosa era ancora aperto.
  Ora il bot modifica il proprio messaggio (`chat.update`, basta `chat:write`): negli allarmi
  CloudWatch al rientro e alla chiusura a mano (`close=manual`), nel watchdog la sola riga della
  risorsa rientrata, anche dentro un messaggio che ne porta più d'una. I messaggi mandati col webhook
  Slack non si possono modificare e restano come sono: per questo `DADAGUARD_WATCH_CANALE` e
  `DADAGUARD_WATCH_CANALE_CRON` fanno scrivere dal bot anche il canale principale del watchdog e quello
  dei cron mai partiti, al posto dei due webhook. Un 🚨 diventato ✅ con un allarme a valle ancora
  aperto nel suo thread si rilegge lo stesso dopo un riavvio.
- **Il ✅ di un allarme risponde sempre nel thread del suo 🚨** (21/12/2026). Prima ci finiva solo un
  allarme a catena; uno partito da solo chiudeva in testa al canale, lontano dal 🚨 e dai suoi log.
  Resta in testa al canale solo il rientro di un allarme di cui Dadaguard non conosce il 🚨 (scritto
  prima delle ultime 6 ore, o col solo webhook).

### Added
- **`DADAGUARD_COST_CATEGORIES_HIDDEN`** (22/12/2026): le Cost Category da togliere dal menu Categoria
  della pagina Spesa, separate da virgola. Serve per una category che esiste per un report o un budget
  ma che chi guarda la pagina non usa. La predefinita (`DADAGUARD_COST_CATEGORY`) resta sempre.
- **Costi: menu Categoria per leggere la spesa con qualunque Cost Category** (22/12/2026). Prima la
  pagina usava solo la category di `DADAGUARD_COST_CATEGORY`; ora il menu elenca tutte quelle che
  Cost Explorer conosce (`ce:GetCostCategories`, sei ore di cache) e filtro, lente per livello e
  andamento seguono quella scelta. Senza il permesso, o con una sola category, il menu non compare e
  la pagina resta com'era.
- **Tag `dadaguard:close=manual`: un allarme che conta eventi si chiude a mano** (21/12/2026). Un
  allarme sulle corse fallite torna OK da solo dopo una finestra senza corse rosse, e il ✅ sembrava
  dire che qualcuno aveva sistemato. Col tag, al rientro nel thread esce un ⏳ (quiet again, not
  closed) e l'allarme resta aperto; il ✅ lo scrive Dadaguard quando una persona mette una reazione ✅
  sul 🚨 o risponde nel thread con ✅. Anche dopo un riavvio: il ⏳ si rilegge dal canale.

### Fixed
- **Pagine lente dopo ogni rilascio: ora si precalcolano all'avvio** (18/12/2026). L'andamento dei cron,
  lo storico del guscio, la topologia, la rete, l'accesso SSO e lo storico dei deploy a 30 giorni si
  calcolavano solo alla prima richiesta, quindi il primo che li apriva dopo un rilascio aspettava il
  giro intero (decine di secondi, minuti per lo storico dei deploy). Ora una coda li scalda uno alla
  volta dopo l'avvio, e `/readyz` aspetta anche lo storico e l'andamento dei cron a 7 giorni, che
  chiede ogni apertura. Lo storico (`/api/history`) passa alla cache che a scadenza consegna il giro
  vecchio invece di far aspettare ogni cinque minuti; rete e accesso SSO, che non avevano cache, la
  prendono (dieci minuti). Nuova variabile `DADAGUARD_FUSO` (default `Europe/Rome`): il fuso con cui
  si scalda l'andamento dei cron.
- **Run annullato dalla coda di concorrenza: niente allarme** (17/12/2026). Un run tolto dal suo gruppo
  di concorrenza (`Canceling since a higher priority waiting request`), per esempio da una pull request
  partita subito dopo un merge, finiva nel canale come `deploy NOT started` sul servizio di quel
  repository. Ora, se tutti i job rossi del commit portano quell'annotazione, il commit non è rosso.
  Un annullamento a mano, o annotazioni non lette, restano rossi come prima.
- **Runner perso e rilancio automatico: niente allarme mentre la CI rilancia** (15/12/2026). Con
  `DADAGUARD_GITHUB_RILANCIO_RUNNER_PERSI=1`, un run perso al primo tentativo non scrive niente per 15
  minuti dalla sua fine: se il rilancio passa, nessun messaggio; se fallisce, `runner lost again`; se
  non parte, `runner lost, no re-run started: re-run the failed jobs by hand`. Un allarme già aperto
  non si chiude e si corregge col testo vero. Un rosso che arriva solo dall'evento della CI aspetta che
  GitHub lo confermi (al massimo 10 minuti), perché il runner perso lo dicono solo le annotazioni.
  `DADAGUARD_GITHUB_GATE` (`repo=job,job;altro=job`) dice per repository quali job cadono solo perché un
  job da cui dipendono ha perso il runner: non contano, come nel workflow che rilancia.
- **Runner perso: l'allarme non dice più «CI check failed»** (15/12/2026). Quando tutti i job rossi di
  un run hanno l'annotazione di GitHub «The self-hosted runner lost communication with the server» e
  nessuno ha un passo uscito con errore, la macchina della CI è sparita a metà (per esempio un'istanza
  spot ripresa) e il codice non c'entra. L'allarme dice `runner lost, not a test failure: re-run the
  failed jobs`; con `DADAGUARD_GITHUB_RILANCIO_RUNNER_PERSI=1`, per chi ha un workflow che rilancia da
  solo quei job al primo tentativo, `runner lost, CI is re-running`. Dal secondo tentativo dice
  `runner lost again, re-run the failed jobs by hand`. Le annotazioni si leggono una volta per job.

### Added
- **Messaggio diretto a chi ha il Mac senza memoria** (11/12/2026). Con `teleport.messaggiPersonali`
  il bot del quadro scrive in privato alla persona del Mac quando la VM di Docker chiude processi per
  memoria finita (almeno due nell'ultima ora) o quando lo swap supera la RAM da più di un giorno. Uno al
  giorno per persona e per regola, niente a chi non è nella mappa, niente al primo giro dopo un rilascio.
  Spento di default; mappa persona → Slack e testi stanno nella config privata.

### Changed
- **Righe Slack degli allarmi e degli accessi senza trattino lungo** (15/12/2026). Il titolo e il dettaglio di un messaggio ora sono
  separati da due punti (`WRITES: +2 INSERT on …`), e i campi da ` · `, come nel resto della riga. Il
  trattino lungo era l'unico carattere della riga che chi scrive un produttore nuovo non sa digitare, e
  i suoi sosia passavano inosservati. Le righe dei rilasci (`testoAllarme` in `quadro.js`) tengono il
  trattino: seguono lo standard del canale dei deploy, che non cambia. Anche i motivi AWS (rate limit,
  credenziali scadute) usano la virgola.
- **Efficienza: la pagina si legge a colpo d'occhio** (25/11/2026). Tre schede con nome-domanda («Da dove partire», «Sprechi e rischi», «Chi spende») e una riga che dice a cosa risponde ciascuna. «Da dove partire» mette prima i servizi al limite, poi le leve di risparmio, ognuna con cosa succede e cosa fare in parole semplici, con «Mostra altre» oltre le prime cinque. «Sprechi e rischi» è un elenco solo di servizi e database, con il filtro «Mostra solo quelli da guardare» acceso di default e un grafico per riga: CPU e memoria ora per ora sulle ultime due settimane, con la zona oltre l'80% evidenziata, le copie accese a gradini, l'asse dei giorni e un cursore che dice giorno, ora e valori di quel momento. Le opzioni (risorsa, prezzo, importi) stanno in una barra in cima, e «Ultimo mese» affianca il fatturato dell'ultimo mese chiuso letto da Spesa. Via le tabelle in gergo, la fila di tag per squadra e gli avvisi sui dati ripetuti: ne resta una riga.
- **Comandi dei repo sul Mac: l'avviso conta solo quelli passati scavalcando l'hook** (17/11/2026). I
  comandi bloccati sono l'hook che fa il suo lavoro: l'agente riprova nel container e perde un giro. Contarli
  insieme ai forzati faceva parlare il canale ogni giorno su quasi ogni Mac attivo, senza un danno. Ora la
  soglia (`comandiSulMac`, default 5) guarda solo i forzati, i bloccati restano nel messaggio e nella pagina
  Flotta, e il messaggio non dice più «di solito il container è spento», che era una frase fissa e non una
  misura.
- **Sprechi: un'istanza EC2 è «ferma» solo con poca CPU e poca rete, e le riserve si dichiarano con un tag**
  (17/11/2026). Con la sola CPU un proxy, un NAT su istanza o un bastion pieni di traffico risultavano fermi:
  adesso serve anche meno di 100 MB al giorno di rete (entrata più uscita), e la riga mostra la rete accanto
  alla CPU. Un'istanza o un database fermi apposta portano il tag `dadaguard:standby` col motivo: escono dagli
  sprechi e dal numero sulla scheda, e restano elencati in fondo come «riserva». A differenza di `wasteIgnore`,
  che va per id, il tag regge anche quando la risorsa viene ricreata.

### Fixed
- **Adesso: un allarme dichiarato «da guardare» col tag `dadaguard:severity=warn`** (04/12/2026). Un
  allarme CloudWatch che misura un arretrato, non un guasto, finiva in «Rotto» come tutti gli altri.
  Ora chi lo scrive lo dichiara col tag sull'allarme, letto con gli altri tag `dadaguard:*` senza
  chiamate in piu', e la riga passa in «Da guardare». Senza tag l'allarme resta rosso: molti allarmi
  non hanno azioni di proposito, perche' l'avviso lo porta Dadaguard, e non per questo sono minori.
- **Adesso: un job schedulato fa una riga sola in «Da sistemare»** (04/12/2026). Un job ECS o Lambda
  schedulato arrivava due volte: come risorsa («Cron lungo», l'esito dell'ultima esecuzione) e come cron
  (le corse fallite nelle 24 ore), e due righe rosse si leggevano come due guasti. Resta quella del cron,
  che ha l'andamento e porta alla sua vista. Lo stesso job si riconosce dall'account e dal nome che AWS
  restituisce già (lo schedule, o la famiglia della task definition che lo storico dei cron ora riporta),
  e la riga prende il livello più grave dei due.
- **Adesso: i lanci a mano di un job con lo schedule spento non sono un cron rotto** (04/12/2026). Una
  task definition schedulata con la regola EventBridge spenta, che un workflow lancia a mano come comando,
  finiva in «Rotto» con «fallito N volte nelle ultime 24 ore», come un cron che manca il suo giro. Ora lo
  stato della regola, che lo storico dei cron legge già, la porta in «Da guardare» con «lanci a mano,
  schedule spento» davanti al conteggio. Uno schedule acceso che fallisce resta rosso.
- **Quadro: la coda della CI e l'oggetto del commit come nella riga della CI** (01/12/2026). Un run che
  nessun runner prende era `🟠 CI not started`, con un'emoji e un fatto fuori dallo standard: ora è
  `🔴 deploy NOT started`, con la conseguenza per prima (`CI run queued since HH:MM, no runner has picked
  it up, nothing reached <ambiente>`). Dopo un riavvio la coda si riconosce dalla sua frase, perché il
  fatto è lo stesso dei check rossi; la forma di prima vale ancora. Il rosso di una build o di un apply
  falliti porta ora anche l'oggetto del commit, letto dai run di GitHub che il quadro scarica già:
  CodeBuild non lo sa, la CI lo scriveva e Dadaguard no. L'allarme dell'incidente GitHub e il ✅ della
  chiusura restano: dicono più della CI, non meno.
- **Quadro: build, riavvio e apply falliti escono con la stessa riga della CI** (01/12/2026). Lo stesso
  guasto arrivava in due forme: la CI scriveva `🔴 deploy FAILED` con la conseguenza per prima, Dadaguard
  `❌ build #N failed at HH:MM: <causa>`, con un'emoji e un fatto fuori dallo standard dei messaggi e
  senza dire se la produzione era cambiata. Ora l'allarme è `🔴 deploy FAILED`, `restart FAILED` o
  `apply FAILED` (con `in <FASE>` quando la causa non viene dal log), poi la conseguenza, la causa letta
  dal log, commit, build, `by` fra backtick, `status on Dadaguard` e `CloudWatch logs`. Canvas e List non
  cambiano, e la firma dell'allarme resta quella di prima: un allarme già aperto non si riapre. Manca
  ancora l'oggetto del commit, che CodeBuild non porta.
- **Allarmi: niente doppione nel canale principale quando Slack risponde lento** (30/11/2026). Se la
  chiamata del bot scadeva dopo che Slack aveva già pubblicato il messaggio, Dadaguard lo credeva perso e lo
  riscriveva col webhook principale: l'allarme di una squadra finiva anche nel canale generale, coi log solo
  lì. Ora una chiamata interrotta cerca il messaggio negli ultimi del canale: se c'è, ci mette sotto il
  thread coi log; se non c'è, l'evento resta nella coda e si riprova nello stesso canale. Il webhook resta
  il ripiego per gli errori veri del bot. Per cercare, il bot legge la cronologia del canale
  (`channels:history`, o `groups:history` se è privato).
- **Efficienza: CPU e memoria dei servizi ECS non risultano più vuote** (25/11/2026). Le metriche del namespace `AWS/ECS` non pubblicano percentili: chiedere `p95` tornava zero punti, e la pagina non poteva dire chi era al limite né proporre una taglia più piccola. Ora si legge il massimo di ogni ora e il p95 si calcola sulle ore, come già dichiarato nella nota della pagina. L'andamento orario di CPU, memoria e copie accese (`oraria`) arriva dal server per servizi e database.
- **Efficienza: tutti gli indici mai usati, non solo i 50 più grandi** (13/11/2026). La query si fermava a
  50, quindi conteggio e spazio totale erano quelli dei primi 50. Adesso li legge tutti fino a 2000 (un
  tetto di sicurezza); se lo raggiunge la pagina dice «almeno».

### Fixed
- **Efficienza: un indice «mai usato» lo è su tutti i nodi** (13/11/2026). Postgres conta le letture di un
  indice nodo per nodo, e Dadaguard leggeva solo il primario: un indice che serve alle query mandate alla
  replica risultava inutile. Per un database su EC2 dietro un load balancer, Dadaguard legge le porte del
  load balancer (writer e letture) e conta l'uso degli indici anche sulle altre; un indice resta nella lista
  solo con zero letture ovunque. Senza `elasticloadbalancing:DescribeListeners` (nuovo nella policy) la
  pagina dice che il conteggio è sul solo primario.

### Added
- **Efficienza: costo e copie di un Postgres su EC2** (13/11/2026). Per un database fuori da RDS si risale
  dal suo host (il nome del load balancer) ai target group, alle istanze registrate e ai loro volumi EBS:
  la riga mostra il costo a listino (istanze e dischi), i nodi e i GB di disco. Lo spazio sprecato dentro
  il database (indici mai usati, righe morte) diventa una leva in dollari, contata una volta per copia.
  Nessun permesso nuovo: le chiamate sono già nella policy read-only.

### Security
- **Nessuna dipendenza npm con meno di 7 giorni di vita** (13/11/2026). `.npmrc` con `min-release-age=7`:
  `npm install` e `npm update` scelgono solo versioni pubblicate da almeno una settimana, il tempo in cui
  di solito una versione malevola viene scoperta e ritirata. `npm ci` segue il lockfile come prima.

### Changed
- **Efficienza: Spot solo per i servizi replicati, con una copia on-demand** (13/11/2026). La leva Spot
  andava a ogni servizio senza load balancer, quindi anche a tunnel, agent e scheduler con un task solo,
  che un'interruzione spegne del tutto. Adesso serve almeno due copie (o un autoscaling che ne preveda
  due), e la proposta tiene un task on-demand (`base: 1`) e il resto su Spot; il risparmio conta solo le
  copie spostate.
- **Efficienza: Postgres anche fuori da RDS, e con TLS verificato** (13/11/2026). In `DADAGUARD_PG_URLS`
  l'id può avere davanti l'account (`produzione/mio-db=postgresql://…`): un database che non è un'istanza
  RDS, come un Postgres su EC2, compare nella scheda Database con le sole statistiche interne. Con
  `DADAGUARD_PG_CA` (il PEM della CA del server) la catena del certificato si verifica e la connessione
  in chiaro è impossibile; il nome dell'host no, perché spesso si passa da un load balancer interno.

### Fixed
- **Efficienza: i prezzi di listino arrivano davvero** (13/11/2026). L'SDK AWS restituisce i prodotti della
  Pricing API come JSON «pigro» (un oggetto che diventa testo solo quando lo si converte), non come
  stringa: trattati da oggetti non avevano nessun campo, e la pagina mostrava tutti i costi vuoti senza un
  errore. Adesso si convertono prima di leggerli. L'avviso su Container Insights dice su quanti servizi è
  spento invece di valere per tutto l'account.

### Added
- **Efficienza: quanto della spesa si usa davvero, e come recuperare il resto** (13/11/2026). Una pagina
  nuova accanto a Spesa, per chi tiene i conti dell'infrastruttura. In cima i soldi recuperabili al mese e
  le leve che li recuperano, la più redditizia prima, ognuna col suo rischio e con il modo di applicarla:
  la taglia giusta di un servizio ECS (il p95 di CPU e memoria sotto il 60%, solo combinazioni che Fargate
  accetta), il minimo dell'autoscaling più alto di quanto chiede il carico di notte, un ambiente non di
  produzione acceso nelle ore in cui nessuno lo usa (la settimana tipo lo mostra), un worker senza load
  balancer che può andare su Spot, un database una classe sotto. Sotto: capacità pagata contro usata
  giorno per giorno, costo per 1.000 richieste per servizio, spesa per squadra (dal tag `Component`, o
  `DADAGUARD_TEAM_TAG`) e per ambiente. Filtri (squadra, risorsa, periodo, listino o netto dai crediti,
  al mese o all'anno, rischio e modo delle leve, risparmio minimo), quattro lenti e viste salvate stanno
  nell'indirizzo, quindi una vista si manda con un link. Tutti i servizi Fargate e tutte le istanze RDS
  si scoprono da soli, senza configurazione. Permessi nuovi, tutti in lettura: `pricing:GetProducts`,
  `application-autoscaling:DescribeScalableTargets` e `DescribeScheduledActions`,
  `ec2:DescribeInstanceTypes`, `ce:GetSavingsPlansCoverage` (vedi `deploy/`). Il listino AWS non ha
  Fargate Spot: la sua tariffa si ricava dalla spesa vera in Cost Explorer, e senza uso di Spot la leva
  Spot non si propone. Opzionale, dentro Postgres: spazio per schema, righe morte, tabelle lette per
  intero, indici mai usati, connessioni e lock, dalle sole viste di statistica, con `DADAGUARD_PG_URLS`
  (`id=postgresql://…`) e un utente con `pg_read_all_stats`, in sessioni di sola lettura.

### Fixed
- **Gli allarmi che comandano lo scaling non arrivano più in chat, e il tag `dadaguard:team` vale anche
  sugli allarmi** (11/11/2026). Dadaguard taceva gli allarmi di autoscaling guardando solo il nome, che
  ha un prefisso fisso solo per il target tracking: un allarme a gradini col suo nome (coda vuota, togli
  un task) finiva nel canale come un incidente, acceso e rientrato a ogni giro. Adesso lo riconosce
  dall'azione `:scalingPolicy:`, come già faceva la pagina degli allarmi. E la squadra di un allarme si
  legge da `team` oppure da `dadaguard:team`, la chiave che i servizi portano già: chi copia i tag del
  servizio sui suoi allarmi li manda nel canale della squadra senza tradurli.
- **Un cron appena creato non suona prima del suo primo giro, su Lambda e su ECS** (10/11/2026). Fra
  l'apply e il primo orario dello schedule il cron non ha corse, e Dadaguard lo segnava GIÙ con «nessuna
  esecuzione (l'ultima attesa …)», anche se a quell'ora non esisteva ancora. Adesso, prima di dirlo
  saltato, guarda quando è nato il suo log group (`logs:DescribeLogGroups`, già nella policy): se è nato
  dopo il giro atteso, la riga è a riposo con «appena creato: il primo giro non è ancora arrivato». Vale
  per le cron Lambda e per i job ECS schedulati; se la data non si legge, il controllo resta quello di
  prima.

### Changed
- **Un segreto riscritto conta come rilascio di un job su ECS** (10/11/2026). Un job fallito per una
  credenziale scaduta si corregge riscrivendo il parametro SSM, senza una revision nuova della task
  definition, e la riga restava rossa fino al giro dopo. Adesso «rilasciato dopo il guasto» guarda anche la
  data di modifica dei parametri SSM che il job legge (`ssm:DescribeParameters`, già nella policy: solo i
  metadati, mai il valore). I segreti di Secrets Manager restano fuori.
- **Il watchdog scrive il dettaglio nella lingua dei messaggi, anche nei ticket Linear** (09/11/2026). Il
  dettaglio di un allarme arrivava dal giro condiviso con la dashboard, quindi in italiano anche con
  `DADAGUARD_LANG=en`. Adesso, solo nei giri con una transizione da scrivere, Dadaguard rilegge lo stato in
  quella lingua e ne prende il dettaglio, se la risorsa ha ancora la stessa causa (altrimenti, o se la
  lettura fallisce, resta quello del giro). I ticket Linear aperti e chiusi dal watchdog hanno tutti i
  testi nella stessa lingua.
- **Le List del quadro stanno nello schermo** (30/10/2026). Due colonne in meno: il link a Dadaguard è sul
  nome della risorsa e la versione (col link al commit) apre i Dettagli, come nel canvas. Lo schema di una
  List esistente l'API non lo cambia, e né il bot né una persona possono cancellarla: una List con le
  colonne ritirate Dadaguard la mette da parte (titolo con ` (old)`, tolta dai canali) e ne crea una nuova.
  La scheda nel canale si sposta a mano.

### Added
- **GitHub Actions fermo si vede nel canale** (04/11/2026). Un run della CI che nessun runner prende da
  più di `DADAGUARD_GITHUB_CODA_MIN` minuti (default 15) apre l'allarme 🟠 `CI not started` sulla risorsa,
  che si chiude appena un runner lo prende o diventa il rosso della CI se il run fallisce. Prima il quadro
  diceva «test avviati» per sempre, e la CI, che non girava, non scriveva niente. Con la GitHub App
  Dadaguard legge anche gli incidenti aperti di githubstatus.com sui componenti che toccano un rilascio
  (`DADAGUARD_GITHUB_STATUS_COMPONENTI`, default `Actions,Webhooks`): un allarme 🟠 `GitHub` nel primo
  ambiente, chiuso quando GitHub lo risolve, e la causa sull'allarme della coda. `DADAGUARD_GITHUB_STATUS=off`
  lo spegne.
- **Il quadro dei deploy si può tenere senza canvas** (30/10/2026). `DADAGUARD_QUADRO_CANVAS=0` lascia
  nel canale le sole Slack List: gli allarmi di build e check rossi restano, perché dipendono dai dati e
  non dal canvas. I canvas già nel canale non si toccano, si tolgono a mano. Default: accesi.
- **Gli allarmi CloudWatch li dice Dadaguard, coi log nel thread** (21/10/2026). Ogni account inoltra
  l'evento `CloudWatch Alarm State Change` su una coda che Dadaguard ascolta (`DADAGUARD_ALLARMI_CODA`,
  accesa da `deploy/enable-allarmi.sh`): il cambio di stato arriva nel canale in pochi secondi, in inglese
  di default (`DADAGUARD_ALLARMI_LANG`). Su un allarme acceso Dadaguard trova da solo il log group (dal
  metric filter della metrica, dal servizio a cui l'allarme appartiene, dalle dimensioni) e mette nel
  thread le righe d'errore della finestra valutata, raggruppate e ripulite, con le risposte 5xx per rotta
  e il link a Logs Insights. Il tag `team` dell'allarme decide il canale (data o principale), il tag
  `severity` l'emoji. Il primo OK di un allarme appena nato e l'OK dopo un allarme che non aveva mai visto
  dati si tacciono. Il ruolo di sola lettura chiede tre permessi in più: `cloudwatch:ListTagsForResource`,
  `logs:DescribeMetricFilters` e le query di Logs Insights.
- **«Solo da sistemare» nella home** (21/10/2026). Un interruttore accanto al verdetto toglie tutto
  quello che va bene (stato dei servizi, oggi, ambienti, cosa è cambiato) e lascia la lista dei
  problemi, una riga per problema; la scelta resta a chi guarda. «Da sistemare» prende anche i segnali
  delle viste Andamento: cron falliti o non partiti nelle ultime 24 ore, servizi web con errori 5xx
  sopra l'1% o con l'ultima ora molto più lenta del resto della giornata, servizi la cui spesa cresce di
  un terzo in una settimana (e di almeno 50 $). L'andamento di Deploy apre su 7 giorni invece di 30, e
  la cache si scalda su quella finestra: a cache fredda costa una frazione.
- **Com'è andata coi cron: la vista Andamento della pagina Cron** (20/10/2026). La stessa dashboard
  dell'andamento di Deploy sugli ultimi 7 o 30 giorni (`GET /api/runs/storico?giorni=`): la quota delle volte
  senza problemi, le tessere (corse, fallite, saltate, durata di solito e nei giorni lenti), le corse
  fascia per fascia (riuscite, fallite, saltate, esito non letto), quanto ci mette ogni cron sulla
  stessa scala e la tabella cron per cron dal peggiore, con «più lento del solito». Costa poco per
  costruzione: le Lambda dalle metriche (`GetMetricData`, sei metriche a funzione in una chiamata per
  account), i job ECS dagli stream (`DescribeLogStreams`, inizio e fine senza leggere una riga); dieci
  minuti di cache. Le corse saltate vengono dallo schedule (scatti attesi meno corse), solo per i cron
  accesi e solo dove l'espressione si espande; le corse ECS vecchie sono «esito non letto», mai
  riuscite. La pagina parte dall'elenco delle corse, come prima, e ricorda l'ultima vista; `?vista=andamento`
  apre l'andamento. Il ruolo read-only in JSON ora concede `logs:DescribeLogStreams` e
  `logs:DescribeLogGroups`.
- **Quanto ci mette un rilascio: la vista Andamento della pagina Deploy** (20/10/2026). Accanto
  all'elenco dei deploy, una dashboard in stile Grafana a tutta larghezza (il vecchio link `/tempi` ci porta) sugli
  ultimi 7, 30 o 90 giorni (`GET /api/deploys/storico?giorni=`): le tessere della finestra (CI,
  attese, build, deploy, quota di falliti, rilasci al giorno), dove va il tempo fascia per fascia, la
  durata dal push a in produzione (o della sola build) con la fascia fino al p90, i rilasci riusciti e
  falliti, un piccolo grafico per servizio sulla stessa scala, e la tabella per servizio con tempo di
  ripristino, attesa fra staging e produzione e «più lenta del solito». Filtri di finestra, servizio e
  ambiente; le serie le calcola la pagina (`shared/tempiSerie.js`), quindi un filtro non rifà il giro.
  La CI va dal primo run GitHub del push all'ultimo job finito prima che la build partisse: nei
  workflow che lanciano CodeBuild e ne aspettano la fine la durata del run conterrebbe il deploy, e
  un'approvazione su un environment protetto si leggerebbe come test lenti, quindi quel tratto è
  l'*attesa*, a parte. Lo storico si rilegge da CodeBuild (tutte le build della finestra, a pagine) e
  da GitHub con la GitHub App del quadro: richieste condizionali, job dei run finiti letti una volta
  sola, al massimo 150 job per giro (`DADAGUARD_TEMPI_JOB_PER_GIRO`) e mai sotto le 1.000 richieste
  rimaste nell'ora, che restano agli stati dei test del quadro. Senza App CI e attese restano vuote e
  la pagina lo dice. Le stesse misure in `/metrics` (`dadaguard_deploy_duration_seconds{segment,
  quantile}`, `_failure_ratio`, `_last_7d`, `_recovery_seconds`, `_staging_to_prod_seconds`, `_slow`)
  con una dashboard Grafana pronta in `deploy/grafana/dadaguard-tempi.json`. Nel demo uno storico
  finto di 90 giorni, deterministico.
- **Comandi e link alla console passano da Teleport, dove l'installazione ce l'ha** (19/10/2026).
  Con `teleport.webUrl` (o `teleport.proxy`) in config e, sull'account, `teleportApp` +
  `teleportRole`, il comando suggerito è `tsh aws --app … --aws-role …` invece di
  `aws … --profile …`, e ogni link alla console passa dal launcher di Teleport
  (`/web/launch/…?path=`), che la apre già sul ruolo giusto. Senza Teleport resta `--profile
  <cliProfile>`, e con `sso.startUrl` e `ssoRole` il link passa dal portale SSO invece di aprire
  l'account in cui si è entrati per ultimi. Vale per le card dei servizi, i deploy, i cron, gli
  sprechi, le quote, i budget e il free tier: una sola regola in `shared/accessoAws.js`, usata dal
  server e dalla pagina. Prima un login SSO scaduto bastava a non poter leggere cinque eventi di un
  servizio fermo.
- **Le corse dei cron in una Slack List, una per canale** (10/10/2026). Accanto a ogni canvas delle
  corse c'è la List «Lista corse cron <CHIAVE>», condivisa in sola lettura col suo canale: una riga per
  cron, con gli stessi cron del canvas (squadre, reaper dentro il loro job), e le colonne Cron (col
  link al cron su Dadaguard), Ambiente, Stato (❌ Fallito, ⚠️ Non partito, ⏳ In corso, ✅ Ok, ➖ Spento,
  le parole della pagina), Sezione (prodotto o infra, solo nella List di tutti), Ultima corsa (ora
  fissa e durata), Prossima, Dettagli (il perché) e Codice (il repository, col link al sorgente). Come
  le List del quadro: si scrivono solo le celle cambiate, i cron nuovi nascono al massimo 30 per giro,
  quelli spariti si tolgono, dopo un riavvio la List si ritrova e una cancellata a mano si ricrea. Il
  canvas si riduce al riepilogo: verdetto, «Da guardare» e il link alla List. Stessa lettura dei log
  per canvas e List. `DADAGUARD_CORSE_LISTE=0` le spegne e riporta le tabelle nel canvas. Nessun
  permesso Slack nuovo (`lists:read`, `lists:write` ci sono già).
- **Le corse dei cron in un canvas di Slack, uno per canale** (09/10/2026). Con
  `DADAGUARD_CORSE_CANALI='tutti=C0123,data=C0456'` Dadaguard tiene in ogni canale un canvas «Corse
  cron TUTTI» / «Corse cron DATA» con il verdetto della pagina Cron («1 cron fallito, 3 in corso»)
  calcolato sui soli cron di quel canale, un paragrafo «Da guardare» (falliti, non partiti, in corso,
  produzione prima di staging) e una tabella per account con stato, ultima corsa, prossima corsa e il
  link al cron su Dadaguard (`/cron?cron=<account>/<nome>`, che ora apre la pagina su quel cron).
  `tutti` ha ogni cron; una squadra ha i suoi secondo `DADAGUARD_QUADRO_SQUADRE`, la stessa definizione
  del quadro dei deploy; una squadra non definita si dice nel log e si salta. Tutti i cron e non i
  primi 40, letti una volta ogni 5 minuti per tutti i canali con due corse per cron, concorrenza 3 e la
  ricerca degli errori nella sola ultima corsa. Si riscrivono solo le celle cambiate, un canvas
  cancellato a mano si ricrea. Nessun permesso Slack nuovo; senza la variabile resta spento.
- **Il quadro dei deploy si aggiorna appena succede qualcosa, non al giro dopo** (08/10/2026). Il giro
  legge CodeBuild, ECS e GitHub da sé, e dura fra 25 secondi e 14 minuti: un 🧪 arrivava sul quadro
  minuti dopo la riga in canale. Ora il quadro ascolta una coda SQS (`DADAGUARD_QUADRO_CODA`, accesa
  con `deploy/enable-eventi.sh`) dove arrivano gli eventi di CodeBuild ed ECS e i messaggi della CI
  (test avviati, check rossi), e riscrive le righe in pochi secondi. Il giro è diviso in due: la
  LETTURA (AWS e GitHub, lenta) e la SCRITTURA (canvas, List, allarmi), e un evento chiede solo la
  seconda, che non aspetta la prima. Un evento anticipa il giro e non lo sostituisce: vale finché il
  giro non sa la stessa cosa, e al massimo mezz'ora (due ore per i test). I messaggi della CI si
  trattano come dati non fidati: entrano solo nomi, sha e link a GitHub con la forma giusta. È la
  sola scrittura su AWS del quadro: `DeleteMessage` sulla sua coda. Senza la variabile tutto resta
  com'era.

- **La Flotta dice cosa gira dentro a un'app pesante, e perché pesa** (08/10/2026). La riga di salute
  ora porta, per servizio, i MB, i processi e le categorie di processo (`app`: server, reload, test,
  worker, build, avvio…), e lo stato del lanciatore delle app (servizi accesi, copie in più, reload
  delle copie). Tutti e due facoltativi: un Mac che non li manda resta com'era, con `app_mb`. Nella
  matrice la colonna «App più pesante», sopra la soglia, dice quale processo tiene la memoria
  («backend 9,9 GB · uvicorn 9,2», le categorie nel titolo). Nel dettaglio una sezione nuova, «Cosa
  gira», sotto la memoria dei container: per ogni app una barra a pezzi, un colore fisso per gruppo
  di categorie con la legenda una volta sola, il totale e i processi, e sotto la riga del lanciatore.
  E il problema dell'app pesante nomina la causa probabile, con l'azione: una categoria sopra il 70%
  («pesa uvicorn: il server stesso cresce», riavvia l'app), i test sopra il 40% (lascia finire i
  test), il reload sopra un quarto dell'app o un giga (riavvia senza reload), due copie o più (spegni
  quelle che non usi, col comando di `teleport.devEnvComandi.spegniCopia` se c'è). Il blocco del
  lanciatore si riconosce dalla forma, non dal nome della chiave. La demo ha un backend dove pesa il
  server con due copie accese, e un Mac con una corsa di test.
- **Un canale a parte per la salute dei Mac** (07/10/2026). Con `teleport.canaleFlotta` (l'id del
  canale) gli avvisi sul dev-env (motore di Docker, immagine vecchia, VM sotto l'obiettivo, OOM,
  container, doctor, opt-out, comandi sul Mac, guasti, versione) li scrive il bot del quadro in quel
  canale, e il webhook degli accessi resta per scritture e sessioni SSH. Senza la chiave, o senza
  `DADAGUARD_SLACK_BOT_TOKEN`, tutto resta nel webhook. Se uno dei due invii fallisce si riprovano al
  giro dopo i soli suoi segnali, senza ripetere l'altro canale.

### Fixed
- **Un cron mensile non è più «non partito» ogni inizio mese** (02/11/2026). La pagina Cron e il canvas delle
  corse segnavano arancio ogni cron acceso senza corse nella finestra, anche quando nella finestra non ne
  era attesa nessuna (un mensile guardato su 24 ore). Ora conta l'ultimo scatto dello schedule: fuori dalla
  finestra la riga resta a posto, con «Nessuna corsa prevista in questa finestra» e la prossima partenza.
- **I log di un allarme si leggono in tutti i log group della metrica, e dicono dove si è fermato il
  codice** (30/10/2026). Una metrica nata da più metric filter (lo stesso segnale da un servizio e dal
  suo scheduler) faceva leggere solo il primo gruppo: il thread diceva «nessuna riga» mentre le righe
  stavano nell'altro. Ora la query li legge tutti, la testata nomina quello in cui le righe ci sono e il
  link li apre tutti. Sotto la prima riga c'è il frame più interno del codice del servizio, riletto
  dallo stack che il processo ha scritto in quell'istante (un traceback, o lo stack di un watchdog). Il
  link avvisa che serve l'accesso alla console AWS. Corretto anche un `ReferenceError` che lasciava
  senza log gli allarmi di un'istanza RDS.
- **Un allarme col tag `team` e senza azioni SNS si dice** (27/10/2026). La regola degli allarmi zittiti
  taceva anche quelli costruiti apposta senza azioni, che si affidano al tag `team` per arrivare al canale
  della squadra: non li diceva nessuno. Ora si tace solo un allarme con le notifiche spente
  (`ActionsEnabled` falso), oppure senza azioni e senza tag `team`.

### Changed
- **Il dettaglio di un Mac, sullo schermo largo, è una finestra al centro** (07/10/2026). Il pannello
  laterale su un monitor si leggeva male: una colonna stretta contro il bordo, i grafici schiacciati e
  metà schermo vuoto. Dai 861px in su il dettaglio della pagina Flotta si apre in una finestra
  centrata (fino a 960px di larghezza e all'85% dell'altezza, con lo scorrimento dentro e il fondo
  scurito): problemi e azioni a sinistra con la memoria dei container sotto, i quattro grafici a
  destra, e sotto avvii, immagini e uso del dev-env in tre colonne. Esc, il clic sul fondo e la
  crocetta la chiudono; il fuoco entra sul nome del Mac, resta dentro con Tab e torna sulla riga alla
  chiusura; `role="dialog"`, `aria-modal` e il nome del Mac come titolo. Sul telefono resta il pannello
  di prima. Il link `?mac=` è lo stesso, e trova il Mac anche col nome vecchio o con l'id. La finestra
  è un componente comune, `web/ui/Modale.jsx` (con `useSchermoLargo`), per le altre pagine che la
  vorranno; i loro pannelli non cambiano.
- **Flotta e Accessi diventano due cruscotti** (07/10/2026). Le pagine rifatte in mattinata si
  leggevano come testo e come un muro di scatole (card col bordo colorato, pillola, riquadro «Cosa
  fare» con dentro il riquadro del comando), e rosso e giallo erano ovunque. Ora in cima a tutte e
  due una fila di cinque numeri piatti, ognuno col suo andamento in piccolo e il colore solo sul
  numero cattivo. **Flotta**: Mac attivi, da sistemare, OOM nelle 24 ore, immagine in pari (%),
  memoria libera minima; sotto, la **matrice** della flotta, una riga per Mac e una colonna per cosa
  si guarda (immagine, VM sull'obiettivo, OOM, motore, salute, doctor, avvio, comandi sul Mac, app più
  pesante): grigio quando va bene, un pallino col valore quando no, un trattino tenue quando il dato
  non c'è. Prima i Mac da sistemare, ma tutti visibili; il clic apre il pannello (`?mac=`, come
  prima). Le azioni sono una riga sola sotto la matrice, e i comandi stanno nel pannello come gettone
  in riga con «Copia». Poi un grafico di 7 giorni: la memoria libera della VM peggiore e di quella
  tipica (la mediana), ora per ora, con le ore in cui la memoria ha ucciso un processo sullo stesso
  asse. Il pannello ha i problemi in elenco (pallino, frase, azione, comando), le quattro serie come
  piccoli multipli su un asse solo con il mirino condiviso, e la memoria dei container a barre.
  **Accessi**: login fallite, scritture in produzione, SSH aperte, accessi ai database negati,
  persone attive, ciascuno con l'andamento nella finestra scelta; un grafico a colonne degli eventi da
  guardare, per fascia; «da sistemare» a righe sottili (pallino, frase, chi e quando, link), e «tutto
  il resto» e «chi ha cosa» come righe leggere. Ogni grafico ha il mirino col mouse e con le frecce, e
  la tabella dei numeri sotto «Vedi i numeri». Restano i link di prima (`?mac=`, `?vista=`, le ancore
  dei messaggi Slack), le stringhe IT/EN e la tastiera. Colori dei grafici nuovi in `app.css`
  (`--chart-1..4`, `--chart-neutro`, `--chart-griglia`), in chiaro e in scuro, controllati col
  validatore della palette. Campi nuovi, tutti facoltativi: `/api/flotta` porta `andamento` (per ora
  il minimo della memoria libera e di chi, la mediana, gli OOM e i Mac accesi; per giorno gli stessi
  conti più l'immagine in pari, rigiocata sugli avvii) e `riepilogo` (i numeri in cima);
  `/api/teleport` porta `audit.andamento`, gli eventi binnati per fascia (fino a 36: 2 minuti su
  un'ora, un'ora su un giorno, 6 ore su 7 giorni) nella stessa cache dell'audit. Al tetto di
  Insights le fasce prima del primo evento letto sono `null`, non zero. La demo ha un accesso negato
  in più e gli eventi dell'audit nella finestra.
- **La pagina Accessi parla solo di accessi, e apre con una frase e un elenco** (07/10/2026). In cima
  una frase sola («4 cose da sistemare, di cui 3 urgenti», oppure «Tutto in ordine») e sotto UN
  elenco in ordine di urgenza, ognuna con chi, cosa, quando e il link dove si agisce in Teleport: le
  login fallite raggruppate per motivo (lo stesso motivo per più persone dice «è la configurazione, non
  una persona», e un ruolo che non esiste sul cluster è urgente anche per una persona sola), le
  sessioni SSH aperte (sul Mac di un altro è urgente, sul proprio no), le scritture su un database di
  produzione (rosse sui dati, gialle sulla sola struttura) e gli accessi ai database negati. Tutto il
  resto (persone in ordine, database letti, sessioni chiuse) sta chiuso sotto una riga, e la mappa «chi
  ha cosa» in fondo, chiusa, e si carica solo da aperta. Spariscono le due card di numeri, la riga «da
  guardare:», «guardato e a posto», le schede e la vista del dev-env. Restano la finestra (1h, 6h,
  1g, 7g) e la ricerca. I link di prima funzionano: `?vista=persone`, `chi`, `ssh` e `database` portano
  alla voce giusta dell'elenco, `mappa` e `team` aprono «chi ha cosa», `devEnv` rimanda alla Flotta.
  I messaggi del canale linkano `/accessi#scritture`, `/accessi#ssh` e, per gli avvisi sul dev-env,
  `/flotta?mac=<macchina>`.
- **Le Slack List del quadro sono una per area, non per ambiente** (06/10/2026). «Lista deploy
  PRODOTTO», «Lista deploy CRON» e una per squadra («Lista deploy DATA», …), cioè le stesse schede dei
  canvas, ciascuna con dentro produzione e staging. Due colonne nuove da filtrare, **Ambiente**
  (produzione, staging) e **Tipo** (servizio, cron ECS, Lambda, componente esterno, sito/statico,
  IaC), subito dopo Risorsa. Le celle di testo senza valore dicono `n/d` invece di restare vuote
  (Slack ci disegnava un'icona segnaposto), e la Versione di un componente esterno o di un tag che
  non è un commit si legge invece di sparire. Il link in fondo a ogni canvas porta alla List della
  sua area. Niente più segnalibro alla creazione. Le righe nuove hanno un tetto di 20 per giro in
  tutte le List insieme. Le List per ambiente di prima non si toccano e non si cancellano: vanno
  tolte a mano, e le schede delle List nuove aggiunte a mano al canale.

### Added
- **Pagina Flotta dev-env (`/flotta`)** (07/10/2026). I Mac di chi sviluppa hanno una pagina loro, nel
  menu DevOps: in cima «7 Mac · 4 da sistemare», poi una card per Mac con un problema, dal più grave,
  col perché a parole (processi uccisi per memoria e quali container, la VM sotto l'obiettivo come
  barra, l'immagine indietro di N giorni, il motore di Docker non supportato, la salute muta, il doctor
  KO coi controlli falliti, gli opt-out accesi, i comandi dei repo lanciati sul Mac, i tool mancanti,
  l'app che pesa troppo) e l'UNICA azione che lo risolve, col comando quando c'è (`colima stop &&
  colima start --memory 14`). I Mac in ordine stanno in una riga di nomi, che si apre. Ogni Mac ha un
  pannello (`?mac=` nell'URL) con l'andamento di 7 giorni (memoria libera della VM, processi uccisi,
  swap del Mac, carico dei container, un punto per ora col valore peggiore), la memoria per container,
  gli ultimi avvii con esito e passo, le immagini che si sono succedute, l'uso del dev-env e il
  comando `tsh ssh`, che non sta più su ogni riga. Le regole le compone il server
  (`/api/flotta`, `server/flotta.js`) e sono quelle del canale: i problemi che parlano su Slack arrivano
  da `segnali()` con le stesse soglie. Sette giorni di salute in una query Insights sola, binnati per
  ora lato server e in cache 2 minuti; l'heartbeat è la stessa lettura della pagina Accessi, e porta
  ora gli ultimi avvii per macchina. Ogni campo è facoltativo: un Mac col dev-env vecchio non mostra
  «nessun dato», dice una riga sola. Config nuova, facoltativa:
  `teleport.soglieDevEnv.appPesanteMb` (default 3072) e `teleport.devEnvComandi: { aggiorna, doctor,
  salute, dentro }`, i comandi del vostro dev-env da mettere sotto l'azione. La demo ha una flotta di
  sette Mac con sette giorni di salute.
- **Sette avvisi nuovi sul dev-env, e i campi nuovi della salute nella pagina Accessi** (07/10/2026).
  La riga di salute porta ora il motore di Docker, la memoria che la VM dovrebbe avere, gli opt-out
  accesi, l'ultimo doctor e quante volte Claude ha lanciato i comandi dei repo sul Mac invece che nel
  container. Ogni campo è facoltativo: uno che manca è «non lo so», mai zero. Su Slack, una chiave per
  macchina: **IMMAGINE DEL DEV-ENV VECCHIA** (la data di costruzione più di 7 giorni dietro la più
  nuova in giro: estende il segnale «versione attesa», che senza `immagineAttesa` in config taceva),
  **SALUTE DEL DEV-ENV MUTA** (l'agent del login che non manda più: nessuna riga da 24 ore mentre le
  altre macchine parlano, e un avvio del dev-env dopo l'ultima riga negli ultimi 3 giorni, che un Mac
  chiuso non fa; si arma solo per chi ha mandato almeno una riga nei 7 giorni), **MOTORE DI DOCKER NON
  SUPPORTATO** (dedotto anche dalle righe vecchie: «Docker Engine» è colima o OrbStack), **VM DEL
  DEV-ENV SOTTO L'OBIETTIVO** (almeno 2 GB), **OPT-OUT DEL DEV-ENV ACCESI** (con i nomi), **COMANDI DEI
  REPO SUL MAC** (almeno 10 in 24 ore, bloccati più forzati) e **DOCTOR DEL DEV-ENV KO** (con i
  controlli falliti, una volta per doctor). Motore, VM e opt-out parlano una volta alla settimana per
  macchina (gli opt-out anche quando l'elenco cambia), i comandi sul Mac una volta al giorno: il periodo
  parte il lunedì alle 07:00 UTC e regge a un rilascio, e un giro senza la salute non fa ripartire il
  conto. Config: `teleport.soglieDevEnv: { giorniIndietro, motoriAmmessi, vmSottoGb, comandiSulMac }`,
  facoltativa. Nella pagina la colonna «Salute (24 ore)» dice anche obiettivo della VM, motore,
  opt-out, KO del doctor e comandi sul Mac, senza cambiare forma.
- **La salute delle macchine del dev-env nella pagina Accessi, e due allarmi** (06/10/2026). Il
  dev-env manda ogni 15 minuti una riga sul suo log group (`…/dev-env/salute`): memoria e OOM della
  VM di Docker, container non sani, memoria per app, RAM e swap del Mac. La tabella delle macchine ha
  una colonna «Salute (24 ore)» sulla riga dell'host (VM in GB su RAM del Mac, processi uccisi per
  memoria, container non sani, le due app più pesanti, swap del Mac sopra gli 8 GB), e una macchina
  con un OOM o un container non sano sale in cima come una indietro. Due segnali nuovi su Slack:
  **MEMORIA FINITA NEL DEV-ENV** quando il contatore `oom_kill` della VM sale (si guarda la salita,
  non il valore, e un contatore che scende vuol dire VM ripartita), e **CONTAINER DEL DEV-ENV NON
  SANI** dopo due controlli di fila, detto una volta per serie. Config: `teleport.salute: { account,
  logGroup }`, facoltativa: senza, si ricava dal heartbeat quando il suo log group finisce in
  `/heartbeat`.
- **Le squadre del quadro anche per nome** (06/10/2026). In `DADAGUARD_QUADRO_SQUADRE` un elemento
  con `*` è un glob sul nome breve della risorsa (`data=Scraper,worker-*,sync-*`), per quello che un
  repository nostro non ce l'ha: componenti esterni con l'immagine di altri e Lambda fatte dall'IaC,
  che restavano nella scheda principale. Vale per servizi e cron ECS, componenti esterni e Lambda,
  cron comprese (la squadra vince su CRON). Gli elementi senza `*` restano repository, come prima, e
  il repository vince sul glob. Le Lambda della squadra hanno la loro riga nella sua scheda, e i giri
  della sintesi si rifanno per scheda. La List non cambia: ha già tutte le risorse dell'ambiente.
  Senza glob nella variabile non cambia niente; con, le schede che perdono o guadagnano righe si
  riscrivono intere una volta.

### Fixed
- **«Immagine del dev-env vecchia» una volta per Mac, non per nome** (13/10/2026). macOS rinomina il Mac
  quando cambia rete, e l'avviso contava i nomi: un Mac solo arrivava su Slack come
  `MacBook-Pro-di-Tizio`, `MacBook-di-Tizio` e `192`, tre righe per una persona. Ora i nomi si
  raggruppano come nella pagina Flotta (stesso `macchina_id`, o l'euristica per le righe senza), il
  Mac lo racconta la sua riga più recente e la chiave dell'avviso è il suo id.
- **Una lambda con concorrenza riservata non è più in ATTENZIONE per i throttle che il suo tetto
  produce** (09/10/2026). Lo scale-up dei runner GitHub su staging gira a concorrenza 1 apposta (due
  copie in parallelo contano i runner insieme e sforano il massimo): una raffica di CI ha dato 33
  throttle su 21 chiamate, zero errori, tutte le istanze create, e il canale ha avuto un allarme. Ora
  il ramo on-demand legge la concorrenza riservata (`GetFunction`, già nel ruolo read-only) e, se c'è,
  il throttle resta scritto nel riepilogo («33 in coda (concorrenza riservata 1, voluta)») senza
  cambiare lo stato, che decidono gli errori. Riservata a 0 (funzione spenta) o non leggibile: si
  allarma come prima. Il ramo cron non cambia. Corretta anche la regola stampata quando scatta il
  solo throttle: diceva quella degli errori («≥1% su almeno 20 chiamate») invece di `capacita`.
- **Una persona che scrive sui dati di produzione col suo login non accende più la sirena** (08/10/2026).
  La riga «SCRITTURE» dei dati usciva sempre con 🚨, anche per due `INSERT` fatti da una persona col
  suo login personale, cioè firmati e a log. Nel canale 🚨 vuol dire «un allarme è acceso, il servizio
  è ridotto»: la riga sembrava un'interruzione, e insegnava a ignorare il rosso. Ora la riga dei dati è
  ℹ️ quando tutti i login con cui si è scritto sono il nome di chi ha scritto (`dev_`, `adm_`, `data_`
  seguiti dall'utente), e resta 🚨 appena ce n'è uno che non lo è (`postgres`, un login condiviso, il
  login di un altro) o quando i login non si conoscono. Il riconoscimento è quello che il messaggio già
  usava per non ridire i login fra parentesi, spostato in `server/loginPersonali.js`, così colore e
  testo non possono divergere. La stessa riga che passa da ℹ️ a 🚨 rompe la calma e parla subito; il
  verso opposto aspetta come prima. Restano come prima la riga «STRUTTURA» (⚠️), la riga unica e rossa
  dei payload senza la divisione dati/struttura, il canale e la calma. I login l'audit li dà per
  database: un DDL fatto come `postgres` tiene rossa anche la riga dei dati.
- **Un allarme CloudWatch che ha già il suo notifier non arriva più due volte su Slack** (08/10/2026).
  `acme-production-alb-5xx` è scattato alle 14:52: il suo notifier (allarme → SNS → Lambda → Slack)
  l'ha detto alle 14:52 e richiuso alle 15:01, e alle 15:01 Dadaguard ha mandato il suo «1 allarme
  attivo», un doppione arrivato quando era già rientrato. Ora un allarme con un topic SNS fra le
  `AlarmActions` resta sulla card, gialla e con la nota «già notificato su Slack dal suo allarme», ma
  non apre un allarme di Dadaguard. Quelli senza azione SNS si annunciano come prima; con allarmi misti
  il messaggio nomina solo quelli che nessun altro dice. Un allarme già aperto da Dadaguard al momento
  del rilascio resta aperto finché suona e si chiude col suo rientro, senza «tornato OK» finti.
- **GitHub si legge una volta al minuto davvero** (08/10/2026). La lettura dei test era ogni 4 giri
  pensando a giri da 15 secondi, cioè ogni 4-6 minuti con i giri veri, e dopo un errore aspettava 40
  giri, quasi un'ora. Ora vale la prima che scade fra i giri e il tempo: un minuto, e due dopo un
  errore.
- **Lo stesso Mac compariva due o tre volte nella Flotta** (07/10/2026). macOS rinomina l'host quando
  cambia rete (`hostname -s` gli va dietro), e il dev-env, quando non legge l'utente Teleport, ripiega
  su quello di sistema: sui dati veri di una settimana un portatile aveva due nomi a un'ora di
  distanza, un altro tre nomi in sette giorni, e la stessa persona due utenti. Ora una riga è un MAC:
  - col campo nuovo `macchina_id` (un hash stabile per la vita del Mac, che il dev-env manda da oggi
    su heartbeat e salute) i nomi con lo stesso id sono un Mac solo, e due id diversi sono sempre due
    Mac;
  - per le righe vecchie, senza id, due nomi si uniscono solo se è la stessa persona (lo stesso utente,
    lo stesso nome nella mappa `people`, o l'utente di sistema che è l'inizio del login Teleport), i
    loro periodi non si sovrappongono (mezz'ora di tolleranza), non parlano tutti e due adesso, e il
    Mac da continuare è uno solo. Due Mac veri usati in parallelo restano due;
  - il nome mostrato è il più recente, gli altri stanno sotto il titolo del dettaglio («anche: …»);
  - la persona è quella dell'ultima riga con `utente_da = teleport` (campo nuovo anche lui), poi un
    utente che la mappa `people` conosce, poi il valore grezzo.
  Un Mac che non si vede da più di tre giorni va in un gruppo chiuso sotto la matrice, «Non visti da
  più di 3 giorni», e non conta più nei numeri in cima, nel grafico né in «da sistemare»: è così che
  spariscono quasi tutti i nomi vecchi. Campi nuovi di `/api/flotta`, tutti facoltativi: per Mac
  `chiave`, `id`, `alias`, `unitoPer`, `utenteDa`, `nonVisto`; in cima `nonViste` e
  `nonVistiDopoGiorni`. L'heartbeat e la salute portano `identita` per nome. Limite noto: i dati a
  monte sono ancora raggruppati per nome, quindi due Mac diversi con lo stesso nome restano una riga.
  La demo ha il Mac rinominato di tess e il Mac di riserva di rin, spento da cinque giorni.

- **Le righe del quadro sono le risorse, e non cambiano con lo stato** (05/10/2026). Un servizio ECS,
  un cron ECS, una Lambda e un componente esterno hanno sempre una riga loro. Le risorse con la stessa
  immagine e senza build proprie diventavano una riga sola col nome del repo, e un riavvio a mano di
  una di loro le separava di nuovo per sette giorni: righe diverse, cioè il canvas riscritto intero,
  che a canvas aperto si vede doppio (successo quel giorno su un orchestratore con sei servizi). Ora
  il raggruppamento sta nei Dettagli («stessa immagine di 6») e chi è rimasto su un'immagine più
  vecchia lo dice il suo stato (⚠️ indietro). Un riavvio senza un servizio dietro non fa una riga, e
  con le build o la discovery non lette una riga che manca resta dov'è, nel canvas e nella List,
  invece di sparire e tornare. I cron ECS ora compaiono tutti nella scheda CRON (o in quella della
  squadra). Il cambio di forma riscrive i canvas interi una volta.
- **Il canvas del quadro sta nella sua larghezza** (05/10/2026). La tabella ha tre colonne (Risorsa,
  Stato, Dettagli) e la versione apre i Dettagli, che sono al massimo due voci corte, le stesse della
  List: «rev 80 · 2/2 task» per un servizio, «build #68 · 4 min» per un sito statico, la build e il
  motivo per un fallimento. Via «target sani», «commit di …», «della CI», chi ha riavviato e il commit
  di staging (resta il link «N diversi da staging» in fondo). Con le prove sui dati di produzione la
  riga più lunga passa da 242 a 110 caratteri. Il cambio di colonne riscrive il canvas intero una volta.
- **Il quadro dei deploy: titoli senza emoji, List che si trova e si legge** (05/10/2026). Via i
  quadrati colorati da titoli di canvas e List e dalle sezioni («Produzione», «Staging»): le emoji
  restano sugli stati delle righe. Canvas e List esistenti si rinominano sul posto al primo giro (la
  sezione nuova riscrive il canvas intero una volta). Il fondo di ogni canvas porta il link alla List
  del suo ambiente, perché il segnalibro finiva in una cartella dove nessuno lo trovava. Etichette di
  stato corte (🧪 test, ❌ test KO, ⏳ in corso, 🚀 OK, ❌ fallito, 🚨 giù, ⚠️ indietro, ➖ fermo), che
  nella colonna stretta della List uscivano tagliate. Nelle List nuove Dettagli viene prima di
  Versione, i Dettagli sono le due cose che contano e Versione è un testo col link al commit, vuoto
  senza commit. Un tag che non è un commit (`latest`) non diventa più un link a `/commit/latest`.
  ⚠️ Le List già create tengono etichette e colonne di prima (l'API non le cambia): per averle nuove
  si cancellano a mano, e al giro dopo il quadro le ricrea.
- **Su Servizi tornano i filtri** (05/10/2026). Il nuovo design li aveva ridotti a una ricerca e tre
  chip, e senza il Tipo i modelli Bedrock non si trovavano più. Tornano le tendine Tipo, Stato,
  Account, Regione, cron/on-demand, Terraform e i preset, e i chip diventano i conteggi per stato
  cliccabili (Con problemi, Tutti, Giù, Attenzione…), che scrivono lo stesso filtro della tendina
  Stato invece di uno a parte. La ricerca guarda anche il tipo («bedrock» trova i modelli). Tutti i
  filtri stanno nell'URL (`?type=bedrock&status=down`), nei due versi; sul telefono le tendine si
  aprono da un bottone «Filtri» col numero di quelle scelte. «Azzera filtri» e i preset rapidi non
  toccano più l'ambiente scelto in alto, e un account scelto dalla tendina che non è un ambiente
  intero non lascia premuto «Tutti».
- **Il link «Log in PostHog» apre i log del servizio** (05/10/2026). Puntava a `/logs?service=<nome AWS>`,
  un parametro che PostHog ignora, quindi apriva i log di tutti; e il nome della risorsa AWS non è il
  `service.name` dei log. Ora il nome viene dal nuovo tag `dadaguard:posthog` e il link usa il formato
  del frontend di PostHog (`activeTab=viewer`, `serviceNames` e `dateRange` in JSON). Senza tag niente
  link. Tolto «Errori in PostHog»: le eccezioni non portano il servizio, un filtro per servizio non
  poteva funzionare.

### Changed
- **Il quadro dei deploy non si sdoppia più a canvas aperto, e ha una Slack List accanto** (05/10/2026).
  Il canvas si riscriveva intero a ogni cambio, e l'app di Slack che lo teneva aperto lo mostrava
  doppio, il vecchio sopra e il nuovo sotto. Ora la tabella ha TUTTE le risorse che si rilasciano, in
  ordine alfabetico e sempre nelle stesse righe, con le colonne Risorsa, Stato (🧪 ❌ ⏳ 🚀 ➖, più 🚨
  giù e ⚠️ immagine indietro), Versione e Dettagli, e un cambio riscrive solo le celle cambiate, per id
  (al massimo 10 per giro, il resto al giro dopo). Il canvas intero si riscrive solo quando cambiano le
  righe (una risorsa nuova o sparita). Accanto c'è una Slack List per ambiente con le stesse righe, in
  sola lettura e con un segnalibro nel canale, aggiornata con una chiamata per giro; dopo un riavvio
  si ritrova dal titolo fra i file del bot, senza crearne una nuova. Permessi nuovi dell'app
  (`canvases:read`, `files:read`, `lists:write`, `lists:read`, `bookmarks:write`): va reinstallata.
  `DADAGUARD_QUADRO_LISTE=0` per il solo canvas.
- **Lo stato dei test del quadro viene da GitHub Actions** (05/10/2026), non più dalle righe della CI
  nel canale dei rilasci, che verrà spento. Una GitHub App dell'organizzazione (Actions e Metadata in
  lettura; `DADAGUARD_GITHUB_APP_ID` e `DADAGUARD_GITHUB_APP_KEY`) legge una volta al minuto i run dei
  repository delle righe: in coda o in corso è 🧪 test avviati, fallito, annullato o scaduto è ❌ test
  falliti, verde non cambia la riga. Contano i `push` sui rami di rilascio (`DADAGUARD_GITHUB_RAMI`,
  default `produzione=main,staging=staging`) e l'ultimo commit di ognuno. Richieste condizionali con
  `ETag` (un 304 non consuma rate limit), token d'installazione tenuto e rinnovato, pausa fino al reset
  se il rate limit finisce. Senza credenziali il quadro funziona come prima e lo dice una volta nel
  log. Le credenziali si copiano con `deploy/enable-github-test.sh`. Tolto `channels:history`.
- **«Cosa è cambiato oggi» si legge** (05/10/2026). Una riga per evento dalla più recente, con l'ora,
  un'etichetta a parole (Rilasciato, Deploy fallito, Riavvio a mano, Guasto, In rilascio) e il dettaglio
  utile, compreso «12 min dopo il deploy c1a2b3d». Ora entrano anche i guasti, presi da `/api/history`;
  la striscia a puntini, dove i segni si sovrapponevano, non c'è più.
- **Niente più viola**: il marchio è la grafite dell'inchiostro, i neutri non hanno più la tinta viola,
  e il colore resta solo agli stati.

### Added
- **Il nuovo design** (05/10/2026). Tema chiaro e scuro a token, Instrument Sans e JetBrains Mono,
  marchio grafite (il viola di prima tingeva tutta la pagina) e rosso, arancio e verde solo per lo stato. La home **Adesso** è un semaforo con
  la disponibilità delle ultime 24 ore e l'elenco di cosa sistemare dal più grave; in alto ambiente,
  punto di vista **Sviluppo** o **DevOps** e la palette `⌘K`. Servizi, Deploy, Cron, Spesa, Limiti,
  Sicurezza, Accessi, Permessi e Topologia rifatte sugli stessi componenti (`web/ui/`). Ogni problema
  dice di chi è, cosa fare con un comando di sola lettura da copiare, e dove aprirlo altrove.
- **`GET /api/history`**: disponibilità a fasce di mezz'ora per ambiente, KPI di oggi contro ieri e la
  cronologia della giornata, con i guasti collegati al deploy che li ha preceduti. Dedotta da storia
  degli allarmi, eventi ECS e build; approssimata, e lo dice. Nuovo permesso
  `cloudwatch:DescribeAlarmHistory`.
- **Metadati dal server**: ogni servizio e ogni controllo di `/api/status` portano `livello`, `owner`
  (sviluppo o DevOps), `dettaglio` e `comando`; team, canale, runbook e SLO dai tag `dadaguard:*`
  (permesso `tag:GetResources`), budget di errore, link «altrove» (CloudWatch, GitHub, CodeBuild,
  PostHog con `posthog:` in `services.yaml`). I cron hanno la durata tipica. Rotte nuove
  `/api/meta/spesa-giornaliera` e `/api/meta/login-falliti`.
- **Il quadro dei deploy in Slack** (04/10/2026). Un canvas per ambiente, riscritto ogni minuto nel
  canale scelto (`DADAGUARD_QUADRO_CANALI`), al posto del registro in cui ogni build lascia due
  messaggi. In testa cosa è rotto o in corso, poi i rilasci delle ultime 24 ore (al massimo 12
  righe), poi il resto contato: la lunghezza dipende da quanto succede, non da quante risorse
  esistono. Cosa gira lo dice ECS, e CodeBuild aggiunge commit, autore, numero e durata della build;
  le Lambda rilasciate insieme e i servizi che girano la stessa immagine sono una riga sola, i
  componenti esterni (tag di versione) stanno a parte. Ogni riga porta a Dadaguard già filtrato sulla
  sua risorsa. Il canvas non notifica, quindi quando qualcosa si rompe il bot scrive anche un
  messaggio nel canale e lo chiude con ✅ quando torna a posto, e se il canvas non si aggiorna da 10
  minuti lo dice nel canale degli allarmi. Accanto alle schede degli ambienti ce n'è una dei cron
  (Lambda col nome da cron e immagini fatte di soli cron) e una per ogni squadra
  (`DADAGUARD_QUADRO_SQUADRE`, per repository: chi possiede cosa AWS non lo sa), ognuna con una sezione
  per ambiente. App Slack in `deploy/slack-app-manifest.yml`, accensione con
  `deploy/enable-quadro.sh`, anteprima senza mandare niente su `/api/quadro?format=markdown`.
- **La pagina Servizi si filtra per nome dall'indirizzo** (`?q=`, anche più nomi separati da
  virgola): è così che il quadro apre le risorse di una sua riga.

### Changed
- **Il quadro ha una tabella per ambiente e orari fissi** (05/10/2026). Le due tabelle «Adesso» e
  «Ultime 24 ore» Slack le dimensionava ognuna a modo suo, e il canvas sembrava in disordine: ora è una
  sola, prima quello da guardare e poi i rilasci, e senza righe non c'è tabella. I tempi sono orari
  («alle 08:10», «ieri alle 18:30») e non «X min fa», e non c'è più «aggiornato alle»: un canvas che
  cambiava ogni minuto veniva riscritto ogni minuto, e l'app di Slack, ricevendo una modifica a canvas
  aperto, mostrava la versione vecchia e la nuova una sotto l'altra. Ora si riscrive solo quando cambia
  qualcosa di vero.
- **Il quadro dei deploy si aggiorna ogni 15 secondi e legge solo API gratuite** (05/10/2026). Usava
  lo stato completo della dashboard, che legge metriche CloudWatch a pagamento: rifatto ogni 2 minuti
  costava circa 100 $ al mese (misurato in Cost Explorer, ~470 metriche a giro). Ora ha un lettore suo
  (`server/quadroStato.js`) che riusa la discovery e i soli controlli di versione e di runtime ECS:
  2,6 secondi a giro a cache calde. Il canvas si riscrive solo quando cambia, e un giro non parte se
  il precedente è ancora in corso.
- **La pagina Deploy mostra anche gli apply dell'infrastruttura** (progetti `*-iac-apply`, come
  servizio `IaC`), e il check di versione espone revisione ECS e dati delle Lambda come dati, non
  solo nel testo.
- **Il 4xx aspetta 20 chiamate e tre minuti prima di allarmare, e lo staging si tara da se'**
  (23/09/2026). Il profilo `chiamante` (i 4xx: richiesta malformata, token troppo lungo, quota)
  guadagna il campione minimo (>=20 chiamate) e la consecutivita' (errori per >=3 minuti di fila),
  che aveva gia' il 5xx. Il caso: 10 errori client su 108 invocazioni di un modello di STAGING
  (9,3%) hanno chiamato il canale. La coppia «>=5 e >=5%» sembra due guardie e su un denominatore
  piccolo ne e' una sola, perche' cinque richieste sbagliate sono una manciata, non un'ondata, e su
  una finestra da 15 minuti il denominatore e' piccolo per costruzione. Il campione adesso vale su
  OGNI ramo percentuale e non piu' solo dove la percentuale decide da sola: nei profili in «e» si
  dava per scontato che facesse la guardia il minimo assoluto, e non la fa. Un profilo con
  `campione: 0` (il throttling, i cron) non cambia comportamento. La regola stampata in chat dice
  adesso anche il campione («scatta a >=5 e >=5% su almeno 20 invocazioni»), perche' da quando il
  campione c'e' e' lui la risposta piu' frequente alla domanda «perche' stavolta non ha suonato?».
- **Le soglie si possono tarare per AMBIENTE, non solo per tipo di risorsa** (23/09/2026). Nuovo
  livello `soglie.perAccount.<account>.<tipo>` in `services.yaml`, che si fonde per SEGNALE su
  quelle per tipo: si scrive la riga che cambia e basta, e il giorno in cui cambia il default in
  `server/runtime/soglie.js` quell'ambiente non resta indietro. Serve dove lo stesso segnale vuol
  dire due cose diverse: un 4xx in produzione e' una richiesta di un cliente andata male, su staging
  e' quasi sempre il nostro codice a meta' di una modifica. Senza questo livello l'unico modo di
  zittire lo staging era alzare la soglia anche in produzione, cioe' spegnere il segnale dove conta.
- **Il 5xx dove il chiamante ritenta allarma al 25%, non al 10%** (23/09/2026). Il profilo
  `ritentati` (oggi: i 5xx di Bedrock, e chiunque altro abbia un SDK che ritenta da se') passa da
  `rate: 0.1` a `rate: 0.25`. Restano invariati il campione minimo (>=20 chiamate) e la
  consecutivita' (errori per >=3 minuti di fila), e resta fuori il minimo assoluto, che era la
  taratura sbagliata vera: non scala col traffico. La ragione della scelta e' la tipologia, non un
  singolo allarme: dove ogni tentativo conta come una invocazione a se', un quarto dei tentativi
  andati male e' il punto in cui il retry smette di coprire. ⚠️ Il prezzo e' misurato e va saputo,
  perche' e' l'unico che il backtest sui 30 giorni ha trovato: 10% e 25% tengono gli stessi 6 giorni
  veri, ma il 25% ARRIVA DOPO. Il 21/09/2026 alle 16:00 la finestra era al 15,3% e col 25% tace:
  l'allarme esce alle 17:00, a picco iniziato, con l'ora prima persa. Quei due numeri stanno adesso
  in un test (`ritentati: al 25% la prima ora tace`), cosi' chi un giorno rimette il 10% discute sui
  giorni veri e sull'anticipo invece che a memoria. Il messaggio in chat stampa la regola nuova
  («scatta a >=25% su almeno 20 invocazioni»), quindi non serve ricordarsela. Chi vuole tenere il
  10% su un servizio suo lo dichiara in `services.yaml` (`soglie: { serr: { rate: 0.1 } }`): le
  soglie del servizio vincono su quelle del profilo.

### Fixed
- **Un 4xx usciva in canale come «GIU'», che il contratto del check chiama giallo** (23/09/2026).
  Il contratto di Bedrock lo scrive da sempre: guasto e' il 5xx su entrambe le finestre, mentre
  throttling e 4xx sono al massimo degradato. Lo stato pero' si calcolava contando gli sforamenti
  senza guardare DI CHI fossero, quindi qualsiasi segnale presente sull'ora e sui 15 minuti usciva
  come allarme rosso. Contratto e codice dicevano due cose diverse, e a vincere era quello che
  nessuno poteva leggere. La distinzione non e' cosmetica: capacita' finita e richieste sbagliate si
  guardano in giornata, mentre «giu'» e' la piattaforma che non risponde e chiama qualcuno adesso, e
  un rosso che il contratto stesso chiama giallo insegna a ignorare i rossi. Adesso solo i segnali
  in `GRAVI` (oggi il 5xx) possono produrre `down`; tutto il resto che sfora resta `degraded`, sulle
  card e in chat.
- **L'allarme sulle scritture in produzione diceva una tabella che non esiste, e nominava chi non
  aveva scritto** (23/09/2026). Quattro difetti nella stessa riga, tutti visti sul canale in due
  giorni. (1) Il nome della tabella: il lettore di query riconosceva i soli identificatori nudi e si
  fermava al trattino, quindi `delete from "import-programmati"` usciva come «su import», una tabella
  che non esiste, sotto a un titolo rosso. Adesso un identificatore quotato esce intero, lo schema
  quotato a parte (`"public"."x-y"`) si ricompone, un quotato che dentro ha un nome nudo esce senza
  virgolette (sennò la stessa tabella si annuncia due volte) e quello che non è un nome non esce
  affatto: meglio «+1 DELETE» che un nome inventato, che manda a cercare la cosa sbagliata. (2) I
  nomi: `chi` era l'insieme di chi aveva scritto nella FINESTRA, quindi una scrittura di una persona
  sola veniva annunciata con due nomi, il secondo dei quali aveva scritto quindici ore prima. Adesso
  le scritture si contano per persona e per natura, e la riga nomina chi è cresciuto dall'ultimo
  messaggio; come effetto, la riga gialla delle DDL non nomina più chi ha toccato i soli dati.
  ⚠️ I login personali si riconoscono su TUTTI quelli della finestra e non sui soli nomi della riga,
  sennò il login di chi è fuori dal delta torna fra parentesi come login estraneo. (3) La finestra
  del watchdog passa da 24 ore a 3: non è la memoria del watchdog (il delta si misura contro
  l'ultimo messaggio mandato), e con 24 ore la lettura pescava circa 44.000 eventi contro un tetto
  di 10.000, cioè ogni giro leggeva un campione da un quarto e ogni messaggio doveva dichiararsi
  parziale. ⚠️ Prezzo dichiarato: un buco di oltre tre ore del watchdog non si recupera più.
  (4) La coda che lo dichiarava era in gergo: «lettura parziale: chi e cosa possono non esserci
  tutti» diventa «letti solo gli eventi più recenti, quindi nomi e numeri possono essere incompleti».
- **Falso «GIÙ» sui cron MENSILI, e intermittente** (22/09/2026). Un cron mensile di produzione
  risultava giu' con «nessuna esecuzione (l'ultima attesa 19g fa)» mentre l'esecuzione c'era stata,
  era riuscita e aveva mandato la sua mail. La granularita' ammessa del `Period` di `GetMetricData`
  dipende da quanto indietro parte la finestra (multiplo di 60 fino a 15 giorni, di 300 fra 15 e 63,
  di 3600 oltre), e `metricValues` ne calcolava sempre e solo un multiplo di 60: su un dead man's
  switch mensile la finestra vale 18-31 giorni, cioe' la banda dei 300, e quattro volte su cinque il
  `Period` non era valido. ⚠️ Una richiesta che viola quella regola NON fallisce: CloudWatch risponde
  200 con `Values: []`, e il dead man's switch legge il vuoto come «zero invocazioni». Misurato sulla
  stessa finestra e sulla stessa metrica: `Period` 66660 restituisce zero punti, 66600 ne restituisce
  due. Era anche intermittente, ed e' la parte che rendeva impossibile la diagnosi dal messaggio:
  `period` cresce di 60s ogni 24 minuti al passare di `now`, quindi lo stesso cron lampeggiava fra
  GIU' e SU senza che nessuno l'avesse toccato, e chi guardava mezz'ora dopo lo trovava sano. Adesso
  la granularita' la sceglie `periodFor`, che arrotonda per ECCESSO (per difetto il bucket puo'
  scendere sotto la granularita' minima) con i margini a 14 e 62 giorni invece di 15 e 63: una
  granularita' piu' grossa del necessario CloudWatch la accetta sempre, quindi si sbaglia dalla parte
  che non perde punti. Sotto i 14 giorni non cambia niente. Prove in `test/cw.test.js`, che percorrono
  minuto per minuto tutte le finestre fino a 95 giorni: `period` cambia ogni 24 minuti di finestra,
  quindi un campione rado salterebbe proprio i valori che sforano.

### Changed
- **Le soglie degli allarmi sono per TIPOLOGIA di segnale, non per servizio** (22/09/2026). Ogni
  provider aveva la sua regola scritta in casa: Bedrock una coppia minimo+percentuale, le lambda un
  `errors > 0`, API Gateway un `e5 > 0`, SES due percentuali cablate. Quattro grafie per la stessa
  domanda («quando un errore diventa un guasto?»), quindi quattro tarature indipendenti e nessun
  posto dove leggere la regola di tutto. Adesso stanno in `server/runtime/soglie.js`, e la tipologia
  la decidono due domande sul segnale, non il servizio che lo emette: chi SUBISCE l'errore (un
  chiamante che ritenta da se', o l'utente finale?) e quanto e' grande il DENOMINATORE (migliaia di
  chiamate l'ora, o le tre esecuzioni di un cron?). Sei profili: `ritentati`, `utente`, `esecuzioni`,
  `capacita`, `chiamante`, `reputazione`.
- **Il 5xx di Bedrock non ha piu' un minimo assoluto: decide la percentuale, al 10%** (22/09/2026).
  Un tetto in valore assoluto non scala col traffico, quindi su un servizio che cresce diventa una
  percentuale sempre piu' piccola senza che nessuno l'abbia deciso: su un modello da 2.300
  invocazioni l'ora, il `>=50` del 18/09 valeva il 2,2%, cioe' decideva sempre lui e il ramo
  percentuale non entrava mai in gioco. Backtest su 30 giorni di produzione: il ramo assoluto ha
  suonato DA SOLO 10 volte, e 7 erano ore ad alto traffico con l'1-3,5% di errori, cioe' proprio i
  casi che il retry aveva gia' assorbito. Il 10% tiene gli stessi 6 giorni veri del 25% e avvisa
  PRIMA: il 21/09 alle 16:00 col 15,3%, un'ora prima del picco al 38,9%. Il campione minimo (20) e la
  raffica (3 minuti di bucket attaccati) restano.
- **API Gateway: un 5xx solo non e' piu' un allarme, l'1% delle richieste si'** (22/09/2026). Su una
  API con migliaia di richieste al quarto d'ora, `e5 > 0` e' lo 0,0x%: la stessa asimmetria per cui
  su Bedrock un tetto assoluto decideva tutto. Profilo `utente`, dieci volte piu' severo di
  `ritentati` perche' un 5xx HTTP non lo ritenta nessuno: lo vede la persona davanti al browser.
  Sotto le 20 richieste la percentuale non decide da sola, ma «sono fallite tutte» allarma lo stesso,
  o una API poco chiamata potrebbe stare giu' in silenzio.
- **Le lambda restano a tolleranza zero, e stavolta con i numeri** (22/09/2026). Il backtest diceva
  il contrario di quello che sembrava: in 30 giorni la produzione ha avuto 4 lambda con errori e 11
  ore di allarme, e in 8 di quelle ore falliva il 100% delle esecuzioni. Su un cron il denominatore
  sono una o tre run, dove una percentuale non dice niente (1 errore su 1 run e' il 100%, 1 su 3 e'
  il 33%, e vogliono dire la stessa cosa), quindi profilo `esecuzioni`: `>=1`. Il throttling di un
  cron entra nello stesso profilo e non in `capacita`, perche' una run rifiutata per quota e' una run
  che non e' avvenuta. Le lambda ON-DEMAND passano invece a `utente`, come le API.
- **La regola stampata nell'allarme la compone chi decide** (22/09/2026). `testoRegola()` legge lo
  stesso profilo che ha fatto scattare l'allarme, con l'unita' di misura del chiamante (invocazioni,
  richieste, esecuzioni): le frasi ricopiate a mano (`lambda.regola`, `apigw.regola`) sono sparite,
  perche' una regola scritta due volte mente al primo cambio di taratura.
- **Le soglie si possono ancora tarare da config, e adesso anche aggiungere** (22/09/2026). Un minimo
  assoluto si puo' rimettere sopra a un profilo che non ce l'ha (`soglie: { bedrock: { serr: { min:
  10 } } }`), e allora si combina in `o` con la percentuale e la regola stampata lo dice. Una soglia
  messa a 0 vale SPENTA (`n >= 0` sarebbe sempre vero); spegnerle tutte e due lascia quelle del
  profilo, perche' cancellare la sorveglianza non deve essere un effetto collaterale.
- **Il 5xx di Bedrock suona solo se il retry non l'ha coperto** (18/09/2026). Quarto falso positivo:
  12 errori server su 300 invocazioni (il 4%) sono usciti come rosso di produzione dal solo ramo
  assoluto, mentre nessun utente se n'era accorto perche' il retry li aveva recuperati tutti. Le
  metriche non sanno se un tentativo e' stato ripreso (ogni tentativo conta come una invocazione a
  se'), quindi si alzano i due rami invece di limarli, `>=50` errori o `>=25%`, e si aggiunge la
  DURATA: gli errori devono coprire almeno 3 minuti di bucket ATTACCATI, contati sui timestamp e non
  sulle posizioni nell'array (CloudWatch omette i periodi senza dati, quindi tre valori vicini
  nell'array possono essere sparsi nell'ora). E' la cosa piu' vicina a «errori consecutivi» che le
  metriche permettano: un picco dentro un minuto solo non suona nemmeno se e' grosso. Se la serie
  non c'e', decide il conteggio da solo: tacere su un guasto vero e' peggio di un allarme in piu'.
- **La regola che ha fatto scattare l'allarme sopravvive al taglio del messaggio** (18/09/2026). In
  chat il dettaglio si taglia a 160 caratteri e si tiene l'ultimo pezzo separato da «·»: con la
  regola in mezzo, in canale e' arrivato «oltre soglia err. server (5xx)… · ancora sopra soglia
  negli ultimi 15m», cioe' la meta' che non dice a che soglia, e la domanda che ne e' seguita e'
  stata «non so bene su cosa sia costruito questo alert». Ora la regola va per ultima, quindi il
  messaggio in chat porta sempre «scatta a >=50 o >=25% su almeno 20 invocazioni, e con errori per
  almeno 3 minuti di fila».
- **Le emoji sono quelle del canale, non quelle dei rilasci** (18/09/2026). Dadaguard apriva le sue
  righe con 🔴 e 🟡, che su `#tech-devops-alert` non esistono: 🔴 e' del canale dei rilasci, dove vuol
  dire «deploy fallito», quindi sullo stesso schermo la stessa faccia diceva due cose diverse. Ora
  sono le quattro dello standard (`docs/runbooks/standard-messaggi-slack.md` in aws-management, §2):
  🚨 acceso, ⚠️ acceso ma da guardare, ✅ rientrato, ℹ️ ne' l'uno ne' l'altro. Si scrivono come emoji
  e non come shortcode (`:red_circle:`) perche' e' la forma che il lint dello standard riconosce.
- **Le soglie si dichiarano in config, non solo nel codice** (18/09/2026). Tararle e' una decisione
  di chi guarda il canale, non un rilascio: `soglie: { bedrock: { serr: { min: 50, rate: 0.25 },
  rafficaMinuti: 3 } }` in `services.yaml`, e in cloud la stessa config arriva da
  `DADAGUARD_CONFIG` (SSM), quindi cambiare una soglia e' modificare un parametro e riavviare. Tre
  livelli: i default del provider, il livello per TIPO di risorsa (l'unico posto dove tarare i
  modelli Bedrock, che sono autoscoperti e non hanno una riga loro) e le `aws.soglie` del singolo
  servizio, che vincono. Un valore che numero non e' tiene il default invece di spegnere la soglia.
- **Ogni check porta il suo contratto** (18/09/2026). Cosa misura, da dove legge, su che finestra,
  con quali soglie e cosa fare quando e' rosso: i cinque campi dello standard (§8.2), COMPOSTI dalle
  soglie vere invece che scritti a mano, cosi' non possono mentire il giorno in cui qualcuno cambia
  un numero. Viaggiano col risultato del check, anche quando il modello non e' stato chiamato.

### Fixed
- **Un oggetto creato nello schema temporaneo non e' piu' una DDL su produzione** (15/09/2026). Il
  filtro delle temporanee guardava la parola (`CREATE TEMP VIEW`), e la parola in `CREATE OR REPLACE
  FUNCTION pg_temp.count_estimate(...)` non c'e': quella funzione la manda TablePlus da se' per stimare
  i conteggi delle tabelle che apri, vive nella sessione e sparisce alla disconnessione. Il 15/09/2026
  il canale ne ha contate otto come DDL sul Postgres di produzione e ha messo il nome di chi non aveva
  cambiato niente accanto a quello di chi stava creando tabelle vere, cioe' il modo piu' veloce per far
  ignorare una riga rossa. Ora si riconosce anche lo SCHEMA temporaneo (`pg_temp`, `pg_temp_3`,
  `pg_toast_temp_*`), sia come oggetto di una DDL sia come bersaglio di una scrittura sui dati
  (`INSERT INTO pg_temp.appoggio`).

### Changed
- **La riga degli accessi dice QUALE database e QUALE oggetto** (15/09/2026). Il messaggio nominava il
  solo database logico (`postgres`), che e' il nome che hanno quasi tutti i cluster, quindi chi leggeva
  non sapeva di quale si stesse parlando; e sulle DDL diceva il verbo e il tipo di oggetto (`+2 CREATE
  FUNCTION`) ma non il nome, cioe' proprio la cosa che si va a cercare. Ora in testa c'e' il servizio
  (`<cluster>/postgres`, quando non e' gia' la stessa parola) e sotto al giallo escono i nomi degli
  oggetti toccati. ⚠️ Restano DUE insiemi separati: le tabelle per le scritture sui dati, i nomi degli
  oggetti per le DDL. Confonderli direbbe una cosa falsa, perche' un `ALTER INDEX x RENAME TO y` la
  tabella non la nomina affatto. Del testo della query continua a non uscire niente: passa un solo
  identificatore nudo, e le parole di servizio (`on`, `to`, `set`) sono escluse per nome, perche' «su
  on» sembra un nome vero e manda a cercare un oggetto che non esiste.
- **I segnali degli accessi vanno in `#tech-devops-alert`** (15/09/2026). Scritture su un database di
  produzione, DDL, sessioni SSH e dev-env fermo finivano in un canale diverso da quello dove la
  squadra guarda gia' gli alert di Teleport, quindi la stessa storia si leggeva in due posti. Il
  webhook e' quello che usano gia' `teleport-alerts` e `teleport-audit-alarms`, in SSM come
  come parametro SSM nell'account di sicurezza, copiato nel campo
  `teleport.slackWebhook` di `/dadaguard/services-yaml` (account `management`). ⚠️ Cambiare il
  parametro NON basta: `DADAGUARD_CONFIG` entra come secret all'avvio del task, quindi un container
  gia' su tiene la config vecchia finche' non lo si rifa'. E il riavvio non passa dallo strumento di
  deploy interno, che conosce solo `staging` e `production` e sull'ambiente di management esce con
  «Ambiente sconosciuto»: si usa `npm run config:push`, oppure `aws ecs update-service --cluster
  $DADAGUARD_CLUSTER --service dadaguard --force-new-deployment`.

### Fixed
- **`config:push` puntava a un cluster ECS che non esiste**: il default era `dadaguard`, mentre il
  servizio gira su un cluster con un altro nome, quindi il redeploy falliva dopo aver gia' scritto su
  SSM, cioe' nel modo peggiore: parametro nuovo, container con la config vecchia, e nessun errore che
  dica che le due cose non coincidono piu'. Ora `DADAGUARD_CLUSTER` e' **obbligatorio** e lo script si
  ferma prima di toccare SSM se manca: un default sbagliato e' peggio di un default assente, e il nome
  vero di un cluster non sta in un repo pubblico.

### Added
- **La pagina Accessi ora dice anche «chi ha cosa», non solo «chi non riesce a entrare».** Gli accessi
  di una persona vivono su due strade che non si parlano: i team GitHub, che nel connector decidono i
  ruoli Teleport con cui si arriva a database, log e cache, e i gruppi di Identity Center, che
  decidono i permission set del portale AWS. Rispondere a «cosa vede Tizio?» voleva dire aprire due
  console e incrociare due elenchi a mano, ed è il modo in cui un permesso resta addosso a chi ha
  cambiato mestiere. Due tabelle nuove (**Mappa**, una riga per persona, e **Team**, una riga per
  team) mettono le due strade sulla stessa riga.
  **Nessun token nuovo e nessun permesso nuovo**: i team li porta già l'audit del cluster (il campo
  `attributes` dell'evento `user.login` dice quali team GitHub il connector ha visto in quel momento),
  la corrispondenza team → ruoli arriva da un parametro SSM che scrive chi applica il connector, e i
  permission set sono la lettura di Identity Center che la pagina IAM fa già, rovesciata da «chi ha
  questo permesso» a «cosa ha questa persona».
  ⚠️ Le due directory chiamano la stessa persona con nomi diversi (`GiuliaVerdi88` su GitHub,
  `GiuliaVerdi` in Identity Center): l'accoppiamento è sul nome normalizzato, più le eccezioni in
  `teleport.persone` della config, e **quando non torna la riga resta scollegata invece di indovinare**
  — un aggancio sbagliato direbbe che una persona ha i permessi di un'altra. Stesso principio sui
  vuoti: chi non ha fatto login nella finestra compare lo stesso, marcato «solo portale», perché non
  è senza accessi, è senza login recenti; e una fonte che non risponde lo dice in pagina, invece di
  lasciare un vuoto che si legge come «questa persona non ha niente».
  Le due tabelle si caricano solo quando sono quelle aperte: sono tre chiamate AWS, e farle anche a
  chi sta guardando le login fallite sarebbe lavoro buttato.
- **Una prova di fumo che carica ogni pagina in un browser vero e fallisce se la console ha un errore.**
  Il 31/08/2026 una pagina è arrivata in produzione **bianca**, con un `ReferenceError` a ogni render:
  il bundler non lo vede, perché non è un errore di sintassi, e le 848 asserzioni nemmeno, perché
  nessuna RENDERIZZA un componente. Giravano tutte verdi su una pagina che esplodeva.
  `npm run smoke` avvia il server in modalità demo, apre le dieci pagine in Chrome headless e raccoglie
  tre cose: le eccezioni non gestite, i `console.error` (dove React scrive l'errore di render prima di
  rilanciarlo) e gli errori del browser (una richiesta fallita, un CSP che blocca). Più una misura del
  render: un `#root` vuoto è il sintomo anche quando l'eccezione non arriva in console.
  **Zero dipendenze nuove**: Node 22 porta un client WebSocket nativo, quindi si parla direttamente col
  protocollo di Chrome, che sui runner della CI è già installato. Un browser di prova da 300 MB nel
  lockfile per leggere la console sarebbe stato il rimedio peggiore del male.
  ⚠️ Provata al contrario, che è l'unico modo di sapere se una guardia serve: rimesso il guasto di
  stasera, la prova esce con 1 e stampa la riga esatta; rimessa la correzione, dieci pagine su dieci con
  la console pulita. E la prima stesura aspettava un tempo fisso e diceva «pagina vuota» su due pagine
  su dieci, che sono solo quelle che caricano più dati: ora aspetta che il render ci sia, con un tetto.

- **Gli accessi ora parlano, invece di aspettare che qualcuno apra la pagina.** Tre regole nel watchdog
  che c'è già, con una destinazione loro e uno stato suo: una **scrittura su un database di produzione**
  (con chi, quante e su quale servizio), una **sessione SSH aperta su una macchina che non è di chi è
  entrato**, e **la versione attesa dell'immagine che non ce l'ha nessuno**. Sono esattamente le tre
  cose che un metric filter sul log del cluster non può sapere: il verbo della query separato dal suo
  testo (che non teniamo da nessuna parte) e l'incrocio fra audit e heartbeat. Gli allarmi sul login
  invece esistono già come metric filter dal 29/08/2026 e non vanno rifatti.
  Provate sui dati veri degli ultimi sette giorni: **avrebbero mandato tre messaggi**, tutti su
  scritture verso database di produzione (4 statement di una persona il 31/08, 3 di due persone e 3 di
  una il 27/08), **zero** sull'SSH (due sessioni in sette giorni, entrambe di chi possiede la macchina)
  e zero sulle versioni, che senza la versione attesa in config non accusano nessuno. Le scritture su
  staging non parlano mai per scelta: sono il lavoro di tutti i giorni, e un canale che racconta il
  lavoro normale si spegne da sé nella testa di chi legge.
  Il messaggio segue la grammatica che quel canale legge già dai cron, e senza
  `teleport.slackWebhook` in config il giro non parte e **non chiama AWS**: chi non ha configurato la
  destinazione non paga due letture di CloudWatch ogni cinque minuti.
- **La composizione della risposta di `/api/teleport` è condivisa col watchdog** (`server/accessi.js`):
  stava dentro la route, e una regola che deve parlare su Slack ha bisogno esattamente di quei numeri.
  Riscriverli nel watchdog avrebbe voluto dire una seconda verità sugli stessi dati.

### Changed
- **Una scrittura che il database ha rifiutato non e' piu' una scrittura.** L'audit di Teleport registra
  la query quando la **inoltra**, prima della risposta: sui dati veri (27.293 eventi `db.session.query`
  in sette giorni, tutti col codice `TDB02I`) il campo `success` e' `true` in tutti quanti, e un evento
  per la query fallita non esiste. Quindi uno statement che Postgres rifiuta contava come una scrittura
  in produzione, ed e' cosi' che `dev_readonly` e' finito fra chi scrive: chi leggeva quella riga andava
  a cercare un permesso rotto, mentre non era successo niente. **L'esito non si puo' sapere da quel log**,
  quindi non si indovina: si deducono i due casi che sono fatti. Una scrittura mandata al `reader` non
  puo' essere andata a buon fine (e' una replica fisica: qualsiasi scrittura ci muore sopra con
  `cannot execute UPDATE in a read-only transaction`, ed e' il guasto della connessione salvata sulla
  porta sbagliata, visto il 27/08 e il 01/09/2026); e un utente di database **dichiarato** di sola
  lettura in `teleport.utentiSolaLettura` non scrive, per quanto ci provi. Dichiarato, non dedotto dal
  nome: un giorno qualcuno chiamera' `reporting` un utente che non scrive. Le rifiutate stanno fuori dal
  conto delle scritture e si leggono in coda alla riga (`· 4 rifiutate (dev_readonly non ha la
  scrittura)`), mai da sole: una scrittura che non e' avvenuta non merita un messaggio.
- **Gli avvisi sulle scritture in produzione parlano del DELTA, non della finestra, e uno che dura non
  si ripete a ogni giro.** Il 09/09/2026 lo stesso database ha prodotto sette messaggi in cinque ore, e
  la riga era sempre questa: «+1 scritture (9 CREATE FUNCTION, 7 GRANT, +9) su utenti da tizio, caio,
  sempronio (dev_caio su endpoint ignoto, dev_tizio su endpoint ignoto, dev_readonly su endpoint
  ignoto)». Quattro difetti in una riga sola, e chi l'ha letta ha chiesto cosa fossero quei messaggi,
  non cosa dicessero.
  · **Il numero e la parentesi rispondevano a due domande diverse**: `+1` è quello che è arrivato
  dall'ultimo messaggio, `9 CREATE FUNCTION, 7 GRANT` il totale delle 24 ore. Ora anche le azioni e le
  tabelle sono il delta, contate etichetta per etichetta contro quello che si sapeva quando si è
  parlato l'ultima volta.
  · **Il colore diceva il vero e il motivo diceva il falso**: il rosso lo accende una scrittura sui
  dati dei clienti, ma le azioni mostrate erano le due più numerose, cioè due DDL. La causa era una
  riga sola per database che teneva insieme due notizie, col colore deciso dal totale delle 24 ore:
  sullo stesso database il canale alternava rosso e giallo a seconda di cosa fosse ancora dentro alla
  finestra, e una scrittura sui dati **nuova** poteva finire sotto un titolo giallo che parlava di
  indici. Ora i segnali sono **due, con due chiavi**: la riga rossa dei dati dei clienti e quella
  gialla della struttura hanno ognuna il suo colore per sempre, il suo istante, il suo delta e la sua
  calma. Un `CREATE INDEX` non fa ripartire la riga rossa, e un `UPDATE` non aspetta che finisca la
  calma dei DDL: è una chiave che non ha mai parlato, quindi parla subito.
  · **Gli stessi nomi due volte, e tre volte la parola che dice di non sapere**: dove i login sono per
  persona (`dev_<utente github>`) la seconda metà della riga ripeteva la prima, e «endpoint ignoto»
  occupava tre volte lo spazio dell'unica cosa che valeva, cioè che qualcuno aveva scritto passando da
  `dev_readonly`. Ora l'endpoint si dice una volta sola (è una proprietà della porta, non della
  persona), i login che ripetono il nome di chi ha scritto spariscono, e un endpoint che non sappiamo
  non si scrive.
  · **La calma**: il giro gira ogni cinque minuti, quindi una sessione di migration di mezz'ora erano
  sei messaggi. Un segnale che continua ad arrivare adesso sta zitto `teleport.calmaMinuti` (30 di
  default, `0` per tornare a prima) e poi dice tutto in una volta. **Niente si perde**: il delta si
  misura dall'ultimo messaggio MANDATO, e lo stato di un segnale taciuto resta intero quello di prima.
  Una cosa non aspetta mai: **una persona che prima non scriveva**, perché «anche Tizio sta scrivendo in
  produzione» è la riga che fa alzare il telefono, e darla mezz'ora dopo vuol dire darla a cose finite.
  Misurato su cinque ore di migration come quelle del 09/09/2026: **59 messaggi contro 11**.
- **L'avviso sulle scritture in produzione dice COSA è stato scritto, e le temporanee non sono più una
  scrittura.** «1 statement di scrittura da Tizio» diceva che era successo qualcosa e nient'altro: per
  sapere se erano i dati dei clienti o un oggetto di lavoro bisognava aprire l'audit del cluster, ed è
  quello che è successo due volte in un giorno il 02/09/2026. Una era un `CREATE TEMP VIEW` fatto in
  sola lettura, cioè una view di appoggio dentro a una `SELECT`, che vive nella sessione e sparisce
  alla disconnessione: adesso non conta come scrittura, e quel messaggio non parte. L'altra erano
  quindici DDL che rifacevano una matview di reportistica dal writer, con zero righe di clienti
  toccate, e aveva la stessa riga che avrebbe avuto un `UPDATE` sui dati veri.
  Ora la riga porta quattro cose che il log diceva già: il **verbo** con l'oggetto (`UPDATE`,
  `CREATE VIEW`, `ALTER INDEX`, e con tante azioni le due che contano più quante restano), la
  **tabella** ma solo per le scritture sui dati (un `ALTER INDEX x RENAME TO y` non nomina la tabella,
  e metterci l'indice sarebbe scrivere una cosa falsa), l'**utente di database e l'endpoint**
  (`lettore su reader` non è `scrivente su writer`, ed è la prima domanda di chi legge), e il numero
  **arrivato dall'ultimo messaggio** invece del totale della finestra, che uno script lungo faceva
  ripetere a ogni giro. Due livelli invece di uno: i dati dei clienti chiamano in rosso, la struttura
  si legge in giallo, e finché erano la stessa riga la seconda insegnava a ignorare la prima.
  ⚠️ Della query continua a non uscire il **testo**, che è dove stanno i dati dei clienti: escono il
  verbo e la parola dell'oggetto solo se sta in un vocabolario chiuso, quindi una parola scritta da chi
  ha fatto la query non può passare per una che non è in elenco. Limite noto e detto: un `WITH … UPDATE`
  comincia per `with` e qui passa per una lettura, perché riconoscerlo vorrebbe dire leggere dentro
  alle parentesi. E se la divisione dati/struttura non c'è (payload di una versione precedente, cioè un
  rilascio a metà) il livello **non** scende: non sapere cosa è stato scritto non è sapere che era
  struttura.
- **«Indietro» adesso è un ordine, non una stima: l'avvio manda la DATA dell'immagine.** Il digest non
  ha un ordine, quindi fra `45486f79` e `36b245a8` non si sa quale sia il più nuovo, e confrontarli col
  più recente avviato faceva eleggere il riferimento dall'orologio di chi avvia. Una data si ordina:
  «indietro di 11 giorni» è vero da solo, anche quando nessuno ha l'immagine più nuova che esiste, e
  non serve più la versione attesa in config per poterlo dire (resta come forma più forte, se c'è).
  L'avvio la legge dal label OCI sull'host e dal file che l'immagine si porta dentro nel container.
  La pagina di conseguenza: la colonna dice «indietro di N giorni» invece di un'etichetta senza numero,
  l'avviso dice quante macchine sono indietro e di quanto invece di «N versioni in giro, e da qui non si
  può dire chi è indietro», e la soglia è **sette giorni** perché l'immagine si ricostruisce a ogni
  modifica del dev-env: due giorni di ritardo sono il caso normale di chi ha lavorato ieri.
- **Le frasi della riga di sintesi hanno la forma per UNO.** «1 macchine indietro» e «1 sessioni SSH
  aperte» erano la prima cosa che si notava in una riga che deve leggersi in un colpo d'occhio.

- **La pagina «Accessi» si guarda invece di leggersi.** Mostrava tutto insieme: nove numeri in fila con
  lo stesso peso, quattro tabelle una sotto l'altra, un tag con lo zero dentro in ogni cella e la data
  assoluta al secondo in ogni riga. Con sette persone e cinque macchine erano già due schermate dove
  niente spiccava, e le due domande per cui la pagina esiste («chi non riesce a entrare, e perché» e
  «chi è rimasto indietro con l'immagine») si rispondevano leggendo. Ora: una tabella per volta, scelta
  da un interruttore che porta il conteggio e un pallino colorato quando dentro c'è qualcosa da
  guardare (così niente resta nascosto); gli zeri sono testo muto e non tag, perché in una colonna dove
  quasi tutto è zero i tag diventano una texture e il 5 non si distingue più; le date sono «3m fa» col
  timestamp intero nel tooltip; e l'ordine di default mette in cima le righe con un problema, perché in
  un guasto si guarda la prima riga, non la settima. La colonna dell'immagine mostra il digest corto e
  marca «indietro» chi non ha quella dell'avvio più recente: prima erano cinque hash troncati identici
  nei primi caratteri, e capire chi fosse indietro voleva dire copiarli fuori e confrontarli a mano.
  Nuovi anche la finestra scegliibile (24h / 48h / 7g: il server accettava `?ore=` da sempre e la pagina
  chiedeva per sempre 24 ore, quindi «chi è entrato questa settimana» non era una domanda che si potesse
  fare), la ricerca per persona o macchina, il filtro «solo da guardare» e una riga verde quando non c'è
  niente da guardare, perché un riepilogo che tace lascia il dubbio che la pagina non abbia caricato.
  Corretti due difetti trovati per strada: il riquadro che spiega la config mancante usciva senza una
  parola dentro (prop sbagliata, `title` invece di `description`), e chi aveva otto login riuscite e due
  fallite risultava «2 fallite», cioè sembrava fuori mentre stava lavorando.
  La tabella scelta sta anche nell'URL (`/accessi?vista=devEnv`), così «guarda la riga di quella
  macchina» si manda come link invece che come istruzione, come già fa la pagina IAM con `?view=`.
  Il conteggio delle login fallite porta anche la DURATA della raffica («3 fallite in 12m»): tre in due
  minuti sono un guasto in corso, tre in un giorno sono tre giornate diverse, e il numero da solo le
  racconta identiche. I nomi di persona e di macchina sono link verso l'audit di Teleport quando la
  config dice come raggiungerlo (`auditUserUrl`, `auditNodeUrl`, con `{utente}` e `{macchina}` dentro,
  come già `sshCommand`): la pagina diceva che le sessioni si rivedono e poi offriva un bottone solo, in
  fondo. E sulla vista Dev-env l'interruttore della finestra non c'è: l'heartbeat è per definizione
  «l'ultima riga di ogni macchina» su sette giorni, quindi lì cambiare finestra non muoveva niente, e un
  comando che non risponde si legge come rotto.
- **Le regole della pagina «Accessi» adesso si provano.** Quali righe hanno un problema, in che ordine
  si mostrano, qual è l'immagine di riferimento e come si accorcia un digest stavano dentro il
  componente, dove si leggono e non si provano: sono le regole che decidono cosa una persona guarda per
  prima durante un guasto, cioè quelle che non devono cambiare per sbaglio al primo ritocco della
  tabella. Ora stanno in `web/accessi.js` con 18 asserzioni, come già `deployRows.js` e `nowSignals.js`.
  Due cose sono emerse solo scrivendo le prove: `immagineRiferimento` si appoggiava all'ordine con cui
  il server manda le macchine (una regola che dipende da chi la chiama si rompe in silenzio il giorno
  che quell'ordine cambia), e la ricerca guarda solo i campi che la vista dichiara, non tutta la riga,
  sennò cercando un nome si pescano campi che in tabella non si vedono.
- **«Indietro» può essere un fatto invece di una stima.** Il confronto si faceva con l'immagine
  dell'avvio più recente registrato, cioè «la più nuova che qualcuno ha visto»: se nessuno ha ancora
  aggiornato, il riferimento è la vecchia e la pagina dice che vanno tutti bene, che è esattamente il
  caso peggiore. Ora la config può dire la versione attesa (`teleport.heartbeat.immagineAttesa`) e allora
  la pagina sa anche rispondere «non ce l'ha nessuno: sono indietro tutti, non uno». Senza quel campo
  resta il ripiego, e la pagina scrive accanto alla tabella quale delle due regole sta usando: la stessa
  colonna che vuol dire due cose diverse senza dirlo è peggio di una colonna in meno.
- **In modalità demo la pagina «Accessi» ha i suoi dati.** Rispondeva «manca la sezione `teleport:`
  nella config», cioè una pagina vuota su una funzione che esiste: chi lancia l'immagine pubblica per
  valutare la UI non aveva modo di vederla. La flotta finta mostra tutti gli stati che la pagina sa
  segnalare (chi è chiuso fuori dal login e perché, una scrittura su un database di produzione, una
  sessione SSH ancora aperta, un'immagine rimasta indietro, una macchina con dei tool mancanti) e i
  volumi si scalano con la finestra scelta, perché un dataset che non cambia cambiando finestra fa
  sembrare rotto l'interruttore.
- **La vista «Rete» parla la stessa lingua della mappa.** Disegnava i servizi come riquadri con stili
  scritti a mano: senza icona, senza tipo e senza stato, quindi la stessa risorsa aveva due facce nella
  stessa pagina. Il payload della rete ora porta il TIPO di ogni risorsa oltre al nome, e la vista usa le
  card del secondo livello: icona per tipo, colore dai check, repliche, e il clic apre il dettaglio del
  servizio. Restano due lenti separate perché sono due domande diverse («chi chiama chi» e «dove sta»),
  ma il linguaggio visivo è uno. In modalità demo la rete c'è: prima quella scheda rispondeva «niente da
  mostrare», cioè una pagina vuota su una funzione che esiste.
- **Il video del README è ri-registrato, con la pagina Esecuzioni dentro.** Lo script è la fonte, e la
  scena mancava: il tour saltava la vista nata con questo lavoro. Aggiunta anche la ragione della
  Topologia («se questo si ferma, chi ne soffre?»), perché un video che mostra un disegno senza dire a
  cosa serve vende un disegno. L'indirizzo del server demo ora si sovrascrive con `DADAGUARD_DEMO_URL`,
  così registrare non costringe a spegnere il server di sviluppo che occupa la stessa porta.
- **Il guardiano dei nomi vede anche i nomi di persona nudi.** Vietava le email e i nomi interni, ma un
  handle da solo (`members: ['<nome>', '<nome>']` in una fixture, un `da <nome>` in una riga di changelog) gli
  passava davanti: un nome di persona dice chi lavora su quello stack quanto la sua email. Ora due regole
  in piu' in `test/vietati.js`, e i dati finti della demo, due test e due righe di changelog usano nomi
  inventati. L'attribuzione dell'autore nella licenza e nel README resta ammessa di proposito: quella e'
  una firma, non un dato.

### Performance
- **Le pagine non aspettano più lo stato della flotta.** Misurato sul servizio vero il 31/08/2026: un
  giro completo di `/api/status` costa fra 7,6 e 28,2 secondi (media oraria fra 12,6 e 16,1 su 113
  servizi per 8 famiglie di check, i due pesi sono `runtime` con 46 a 68 secondi di chiamate AWS sommate
  e `version` con 16 a 44). La cache dell'endpoint durava 30 secondi, ma chi la riempiva davvero era il
  watchdog delle notifiche, che gira ogni 300 e chiamava `getStatus` per conto suo senza passare da
  nessuna cache: la cache era quindi fresca 30 secondi su 300, il 10% del tempo, e chi apriva una pagina
  in un momento qualsiasi pagava il ricalcolo intero 9 volte su 10. Ed è il GUSCIO dell'app a chiedere
  `/api/status`, quindi era il costo di ogni pagina, non solo della Dashboard.
  Tre cambi, tutti nella stessa direzione: il dato vecchio si consegna subito e si rinfresca dietro le
  spalle (`server/util/swr.js`, 9 asserzioni); il giro del watchdog lo REGALA alla stessa cache, così
  ogni 300 secondi la UI ha un dato fresco senza che nessuno abbia aspettato; e la cache si scalda
  all'avvio, perché altrimenti il primo che apre dopo un rilascio paga il giro intero e un rilascio
  succede a ogni merge su main. Anche `/metrics` legge quella cache invece di ricalcolare per conto suo:
  era un secondo percorso identico, e uno scrape capitato a cache scaduta pagava lo stesso conto senza
  che nessuno se ne accorgesse, perché a scrapare è una macchina.
  Il TTL passa da 30 a 120 secondi e cambia significato: non è più «quanto aspetta chi apre la pagina»,
  che ora è zero, ma «quanto vecchio può essere il dato prima che parta un rinfresco». Servire un dato
  non appena calcolato è legittimo solo perché la pagina dice quando è stato calcolato (`generatedAt`,
  «ultimo fetch» sulla Dashboard): una cache che serve dati vecchi senza dirlo è un modo di mentire.
  Resta fuori il costo VERO del giro, che non è cambiato: lì il sospetto misurabile è il limite di
  CloudTrail (2 richieste al secondo per account) che tiene la concorrenza a 6, ed è la ragione per cui
  alzarla e' un lavoro da misurare e non un numero da cambiare.
- **I load balancer si leggono in una passata sola.** Erano due giri sulle stesse risorse: uno per gli
  archi dei target group e uno per gli indirizzi e gli ascoltatori, con una `DescribeLoadBalancers` per
  load balancer invece di una per account. Stessa uscita esatta (75 archi, 14 `lb`, 14 `route`, 9 load
  balancer classificati), 6,5s invece di 7,1s.

### Fixed
- **La prova di fumo non si blocca piu' aspettando un Chrome che non parte.** Il 09/09/2026 il deploy e'
  fallito due volte di fila con `la porta di DevTools non è arrivato in tempo`, verde al rilancio sullo
  stesso commit: la forma classica di una prova che nessuno guarda piu'. La causa era nostra e stava in
  una riga: Chrome veniva avviato con `stdio: 'pipe'` e **nessuno leggeva il suo output**, quindi al
  riempirsi del buffer della pipe (64 KB) il processo si fermava sulla `write` e non arrivava mai a
  scrivere `DevToolsActivePort`. Ora il suo output si legge sempre (e le ultime venti righe si tengono
  da parte, perche' sono la sola cosa che spiega un browser che non parte), l'attesa si accorge se il
  processo e' gia' uscito invece di consumare il tetto, il tetto passa da 15 a 60 secondi, e se il primo
  tentativo va male se ne fa **uno** solo con un profilo nuovo, stampando comunque il primo fallimento:
  un guasto che si ripara al secondo giro non deve diventare invisibile.
- **La pagina «Accessi» non renderizzava più, e il guasto è arrivato in produzione.**
  `ReferenceError: Cannot access 'se' before initialization` a ogni render: l'array `viste` viene
  valutato subito e leggeva `finestraDetta`, che era dichiarata sei righe più sotto, cioè nella zona
  morta temporale del `const`. Le dichiarazioni ora stanno sopra, con scritto accanto perché l'ordine
  conta.
  ⚠️ Né la build né i test lo hanno visto, e non è un caso: non è un errore di sintassi, quindi il
  bundler lo lascia passare, e in questo repo **nessuna prova renderizza un componente**. L'avevo preso
  a mano col browser sulle modifiche precedenti e non su queste due, che sono proprio quelle rotte.
- **Due numeri con lo stesso nome, uno di troppo.** Nella fila in cima c'erano «Sessioni SSH aperte»
  fra i segnali e «Sessioni SSH» fra i numeri di contesto: due etichette che differiscono per una parola
  si leggono come lo stesso numero contato due volte. Il totale se ne va: quante macchine hanno avuto
  sessioni lo dice già l'interruttore e quante ne ha avute ciascuna lo dice la sua tabella.
- **La riga di sintesi diceva un numero che non era di quel database.** Prendeva il TOTALE delle
  scritture della finestra e lo appaiava all'elenco dei soli database di produzione: con 4 scritture su
  un database di produzione e 2 su staging scriveva «6 scritture su <produzione>», falso due volte. Ora
  il numero è quello dei database nominati e le altre si dicono in coda («più 1 fuori produzione»).
- **«6 versioni in giro» stava fra le cose «guardate e a posto»**, due righe sopra un avviso che dice
  il contrario. Non è né a posto né da guardare: da lì non si sa, e lo dice l'avviso. Nella riga muta ci
  va solo quando in giro c'è una versione sola, che è davvero un a posto.
- **Sei righe con l'etichetta «diversa» dicevano solo «non lo sappiamo».** Che i digest siano diversi si
  vede dai digest, la ragione del confronto sta già accanto al titolo della tabella, e un'etichetta su
  ogni riga la fa sembrare un difetto di quella macchina. Via l'etichetta: resta «indietro», che compare
  solo quando è un fatto.
- **L'interruttore della finestra poteva dire «7g» sopra dei numeri di 24 ore** senza spiegare perché:
  il server rilegge sette giorni di log e non è istantaneo. Ora accanto al titolo della tabella si legge
  la finestra del DATO più «sto rileggendo la finestra scelta».
- **Il guardiano dei nomi lasciava passare un nome attaccato a un cognome, e ci sono passato io.** La
  regola cercava `\bnome\b`, e il confine di parola non combacia fra una minuscola e la maiuscola che
  segue: la forma `<nome><Cognome>` gli passava davanti. Cosi' l'handle di un collega e' finito in un
  CHANGELOG e in tre commenti di questo repo, che e' pubblico. Ora si vieta il PREFISSO, il repo e'
  ripulito e le fixture usano nomi inventati. Restano nella storia di git dei commit precedenti: la
  storia di un repo pubblico non si riscrive per un handle, ma va saputo.
- **La riga in cima dice cosa la pagina ha trovato.** Su una giornata normale i cinque numeri grandi
  sono tre zeri e due numeri, e per sapere cosa fossero le «6 scritture» bisognava aprire la tabella dei
  database, poi quella delle persone, e incrociarle a mano. Ora la pagina scrive «Da guardare: 6
  scritture su <database>, che e' di PRODUZIONE» e ogni voce porta alla sua tabella, con sotto la riga
  muta di quel che ha guardato senza trovare niente. Le versioni salgono fra le cose da guardare solo
  quando il confronto e' un fatto, cioe' con la versione attesa in config.
- **La pagina «Accessi» accusava quattro macchine su cinque di essere indietro, e non lo sapeva.**
  Trovato leggendo i dati veri il 31/08/2026, non guardando la pagina. Senza una versione attesa in
  config, «indietro» si calcolava contro l'immagine dell'avvio più RECENTE, cioè un riferimento eletto
  dall'orologio: alle 12:37 una macchina aveva avviato l'immagine pubblicata dopo, alle 12:42 un'altra
  quella pubblicata prima, quindi la seconda diventava il riferimento e la prima veniva marcata
  «indietro» pur avendo la più nuova. Ora l'accusa si fa solo con `teleport.heartbeat.immagineAttesa`
  in mano; col ripiego la colonna dice «diversa», in grigio, e l'avviso spiega che da lì non si può
  dire chi è indietro e cosa mettere in config per poterlo dire. Il numero grande «versioni immagine»
  si colora solo quando quel confronto è possibile: un arancione che non si traduce in un nome è un
  allarme che si impara a ignorare.
- **«sconosciuta» veniva contata come una versione dell'immagine.** È la parola con cui l'avvio dichiara
  di non aver potuto leggerla, e sui dati veri c'era su tre righe di una macchina: il conteggio diceva
  «cinque versioni in giro» su quattro versioni più una riga senza il dato, e quella macchina risultava
  «indietro». Ora una versione è tale solo se ha la forma di un digest (riconosciuta dalla forma e non
  dalla parola, che la scrive un altro script), la colonna mostra «non dichiarata» e quelle macchine si
  contano a parte. Le prove usavano fixture tipo `sha256:vecchia`, che non somigliano a un digest: è la
  ragione per cui passavano tutte mentre il codice sbagliava.
- **La stessa persona compariva con due nomi.** L'avvio manda l'utente Teleport quando c'è una sessione
  aperta e quello del sistema quando non c'è, quindi la stessa macchina mandava due nomi diversi per la
  stessa persona (l'utente del cluster e quello del portatile), e quale dei due finisse in tabella
  dipendeva da com'era andato l'ultimo avvio. Ora la riga
  porta tutti i nomi visti e la pagina mostra quello che Teleport conosce (l'unico con cui la riga si
  collega al resto della pagina), con gli altri nel tooltip.
- **Il motivo dell'ultima login fallita era «l'ultimo letto», non «l'ultimo nel tempo».** È la frase con
  cui si capisce cosa sta succedendo adesso, e `FilterLogEvents` ordina le righe per stream e non fra
  stream diversi: con due tentativi finiti in stream diversi, la pagina mostrava il motivo del più
  vecchio. Stesso inciampo delle sessioni SSH aperte, corretto qui prima che succedesse.
- **Una durata di tre ore si legge in ore, non in "234m 56s".** La striscia delle Esecuzioni scriveva la
  durata di una run con lo stesso formattatore della LATENZA, che si fermava ai minuti perche' nato per
  il p95 di lambda e ALB, dove 4m e' gia' un numero enorme: un cron vivo da tre ore e mezza si annunciava
  `in corso · 234m 56s`, cioe' un numero che chi legge deve dividere a mente. Ora sopra l'ora escono ore e
  minuti (`3h 55m`) e i secondi spariscono, che a quella scala sono rumore. Con lo stesso giro sono
  spariti quattro modi di stampare un tempo che non esiste: `1m 60s` e `60s` ai bordi dell'arrotondamento,
  `10.0s` con la coda a zero e `-12000ms` per una durata negativa (succede quando gli orologi di due
  macchine non concordano), che ora e' un `—`. La pagina Rilasci aveva una TERZA copia della stessa scala,
  ferma anche lei ai minuti: adesso usa quella condivisa, quindi una build lunga si legge come una run.
  Allineato anche `fmtCount` fra client e server, che era gia' divergente in silenzio: 1,79 milioni di
  invocazioni erano `1.8M` nel riepilogo della card e `1788k` nel tooltip del grafico, due numeri per lo
  stesso dato nella stessa pagina.
- **Un errore ATTESO nel log non fa piu' fallire un cron riuscito, e non c'e' niente da dichiarare.** Un
  cron su ECS veniva dato per fallito se nell'ultima run comparivano `Traceback`, `ERROR:` o `CRITICAL:`,
  ma il filtro di CloudWatch cerca quei termini DOVUNQUE nella riga: un job che ricarica i ruoli di un
  dump su un Postgres appena creato da `initdb` stampa `psql:<stdin>:36: ERROR:  role "postgres" already
  exists`, la conta fra le righe rifiutate e la ristampa dentro il riepilogo `Done:`. Risultato: due job
  RIUSCITI (un backup pubblicato, un ripristino di prova finito in 7m03s) segnati rossi, e un guasto
  inventato insegna a non guardare piu' il pannello quanto uno taciuto. Ora la riga si classifica da se':
  nel formato di `logging` il LIVELLO e' il primo campo (`ERROR:logger:messaggio`, `[ERROR]` su Lambda) e
  un traceback comincia con la sua intestazione, quindi conta solo cio' che sta all'INIZIO della riga e
  quello che una riga INFO cita piu' avanti non e' il suo esito. Dedotto e non dichiarato di proposito:
  una lista di eccezioni scritta a mano nasce incompleta al primo cron nuovo. I fallimenti veri restano
  rossi (`refresh-bi-mvs` stampa `ERROR:cron.refresh-bi-mvs:...` e `Traceback` a inizio riga), e le
  chiamate sul pattern di guasto ora chiedono una pagina vera invece di un evento solo, perche' con
  `limit: 1` si leggeva la riga innocua e si rispondeva su quella.
- **«1 sano su 2» si deduce dall'health check, invece di essere una riga per nome.** `expectedHealthy`
  copriva il writer del Postgres self-hosted, dichiarato a mano: ogni altro target group con la stessa
  forma nasceva giallo finche' qualcuno non si ricordava di aggiungere la sua riga, ed e' successo il
  28/08/2026 con `postgres-pub`, ATTENZIONE tutti i giorni a cluster sano. Ora, se l'health check di un
  target group e' un endpoint di RUOLO (`/primary`, `/replica`, `/leader`, `/read-write`… di Patroni),
  il pavimento di quel target group e' 1: l'informazione era gia' nella `DescribeTargetGroups` che
  leggevamo comunque, quindi zero chiamate in piu'. Si somma PER target group, non per load balancer: un
  LB con writer e reader ha 2 sani su 4 come stato normale, e un numero globale a 1 avrebbe dato per sano
  un cluster con meta' dei ruoli fuori. `expectedHealthy` resta come via di scampo dichiarata a mano per
  i casi che la discovery non puo' sapere, e zero target sani resta GIU' comunque.
- **Un allarme che si dichiara «non ancora confermato» non chiama più tutto il canale.** Il provider di
  Bedrock legge due finestre, l'ora e gli ultimi 15 minuti, e quando lo sforamento viene dalla sola
  finestra corta il messaggio lo scrive («sopra soglia solo negli ultimi 15m: non è ancora una finestra
  da 60m»), ma partiva con `<!channel>` come un guasto pieno: la riga contraddiceva la frase che portava.
  Ora il check può dichiarare provvisorio il proprio sforamento (`provisional`), il flag viaggia fino
  alla transizione e in chat toglie la menzione, lasciando messaggio, pallino giallo e dettaglio. Non si
  perde niente in copertura: sul 5xx uno sforo della sola finestra corta implica meno di 5 errori
  nell'ora (gli stessi errori stanno in entrambe le finestre, e 5 sfonderebbero il ramo assoluto), quindi
  se il guasto è vero la finestra lunga lo conferma entro un giro o due e la salita `degraded → down` è
  già un allarme con la sirena. Quello che sparisce è l'altro caso, quello che si richiude da solo: tre
  503 in un quarto d'ora scarico, che sull'ora non sono niente. Lo stato e l'instradamento non cambiano,
  cambia solo chi viene strappato dal lavoro.
- **Un solo 503 di Bedrock svegliava il canale, ed era il terzo falso positivo in cinque giorni.** Il 5xx
  è l'unico segnale che può allarmare col solo ramo percentuale (`or`), e quel ramo non aveva un campione
  minimo: sulla finestra da 15 minuti, che ha un denominatore quattro volte più piccolo di quella da
  un'ora, con `rate: 0.1` QUALSIASI errore singolo sfonda il 10% finché le invocazioni della finestra
  restano sotto le dieci, che con questo traffico è la norma. Il 23/08 su `eu.anthropic.claude-opus-5` in
  produzione: 1 errore server su 57 invocazioni nell'ora (1,75%, sotto soglia su entrambi i rami) ma su 8
  nei 15 minuti, cioè il 12,5%, quindi `degraded`, che in produzione vuol dire `<!channel>`. Le soglie
  alzate a inizio agosto (5 errori / 10%) guardavano l'ora e avevano lasciato scoperta proprio la finestra
  che decide da sola. Ora il ramo percentuale conta solo su almeno **20 invocazioni**: 1 su 20 è il 5% e
  tace, 2 su 20 sono il 10% e allarmano. Fuori dal pavimento restano il minimo assoluto (5 errori sono 5
  errori, anche su 6 invocazioni) e gli errori che superano le invocazioni contate, dove il campione non
  c'è ma il guasto sì. Il pavimento finisce anche nel messaggio in chat, insieme al resto della regola:
  una regola scritta a metà è come si finisce a discutere la taratura del ramo sbagliato.
- **Nessun deploy andava a buon fine da fine giugno, e i test erano verdi.** Lo stage di runtime del
  Dockerfile copiava `server` e `dist`, non `shared/`, nata il 29/06/2026 per tenere in un posto solo il
  codice che usano server e web. Il server la importa, quindi il container moriva all'avvio con
  `ERR_MODULE_NOT_FOUND`, ECS riavviava il task all'infinito, il workflow di deploy si arrendeva dopo
  undici minuti e in produzione restava il codice di prima: il rollback teneva su il servizio, ed è per
  questo che non se n'era accorto nessuno per sette settimane. Il web non lo vedeva perché vite quei
  file glieli impacchetta dentro `dist/`. Oltre alla riga mancante, adesso la CI **costruisce e avvia
  l'immagine a ogni PR** (prima l'immagine nasceva solo dopo il merge, che è esattamente il motivo per
  cui il guasto è vissuto così a lungo), un test elenca le cartelle importate dal server e pretende che
  siano copiate nel posto giusto, e `shared/` è entrata nella lista dei file che fanno scattare un
  rilascio pubblico: senza, un cambio solo lì non avrebbe pubblicato niente.
- **Un ATTENZIONE a ogni rilascio: i target che stavano USCENDO erano contati come guasti.** Il conteggio
  dei bersagli dietro un load balancer faceva `State === 'healthy'` per i sani e metteva tutto il resto
  fra i rotti, `draining` compreso: a fine deploy la copia vecchia resta registrata per tutto il
  `deregistration_delay` del target group (default 300s) mentre finisce le richieste già aperte, quindi
  ogni rilascio produceva un «2 target su 8 non sani (`Target.DeregistrationInProgress`)» che si
  richiudeva da solo un minuto dopo. Il debounce non poteva salvarlo: il draining dura più di due
  letture. Ora `draining` e `initial` (la copia NUOVA che deve ancora passare i primi health check)
  escono da entrambi i conteggi e vengono detti a parte («2/2 target sani · 1 in transizione»), mentre un
  guasto vero (`Target.FailedHealthChecks`, `Target.Timeout`) resta rosso identico. Gli stati di
  transizione sono TRE, non due: `unhealthy.draining` è la copia che ha già smesso di rispondere
  all'health check mentre drena, e senza di lui lo stesso falso allarme rientrava dalla porta di
  servizio. Vale anche per le card ECS, dove il flag «sto rilasciando» non bastava: il draining continua
  DOPO che ECS ha dichiarato il deploy finito. E il caso in cui i target escono TUTTI non diventa
  silenzio: lì il load balancer risponde 503 a chiunque, quindi resta giallo e la notifica parte se
  regge due letture (dieci minuti), mentre `expectedHealthy` continua a misurarsi sui target iscritti,
  non su quelli rimasti. Un allarme che suona per il funzionamento normale insegna a ignorare il canale.
- **Nel pannello della topologia metà dei servizi era grigia, cioè «stato non letto», mentre stavano su.**
  Due cause, entrambe di lettura sbagliata e nessuna in AWS (i servizi erano tutti `up`). Il pannello
  teneva una COPIA della lista fatta al momento del clic: se lo si apriva prima che arrivasse lo stato
  della flotta (decine di secondi), quei pallini restavano grigi per sempre anche dopo che i riquadri
  diventavano verdi. Ora tiene solo l'identità di ciò che è selezionato e ricompone le righe dai dati
  vivi. E la pagina riceveva la lista dei servizi FILTRATA dalla barra in alto, mentre i nodi della mappa
  arrivano dal grafo e ci sono sempre: un servizio escluso da un filtro restava disegnato senza stato,
  con la stessa faccia di uno che non guardiamo. Ora lo stato arriva dalla flotta intera, e se un filtro
  è attivo una riga lo dice, perché un'architettura con metà dei nodi via non è un'architettura.

### Added
- **La topologia ha uno scopo dichiarato, e lo risponde: «se questo si ferma, chi ne soffre?» e «questo
  è rotto, da cosa dipende?».** Un disegno che risponde solo a «com'è fatto» non serve: quello lo dice
  meglio un documento, che non va tenuto in sincrono con AWS. La home elenca cosa è rotto; qui si vede
  chi altro ne sta soffrendo e dove guardare, che è l'unica delle due cose che si legge da un grafo.
  In concreto: i box e le card diventano gialli quando un membro sano dipende, anche di rimbalzo, da
  qualcosa in difficoltà, e la riga dice da cosa (`2 a rischio: cache`); il pannello di una risorsa
  apre con le due risposte (`Se si ferma: 7 a valle`, `Dipende da: 3`) e da lì si salta al dettaglio del
  servizio, invece di ricopiare il nome nella pagina Servizi; sulle risorse condivise la card dice
  quanti la usano, e i box mettono in cima i più usati invece dell'ordine alfabetico, perché un Redis da
  cui dipendono cinque servizi e un bucket che nessuno cita non contano uguale.
  Due scelte che i test difendono, perché sono la differenza fra un indicatore e del rumore: i permessi
  IAM NON propagano il danno (`questo ruolo potrebbe scrivere su quel bucket` non è un uso, e contarlo
  renderebbe a rischio qualunque servizio con una policy larga), e `unknown` non è un guasto (i nodi
  arrivano dal grafo prima dello stato, e propagare «non l'ho ancora guardato» accenderebbe mezza mappa
  a ogni apertura). Il calcolo gira sulla flotta intera e non sull'ambiente mostrato: le dipendenze
  cross-account esistono, e sono proprio quelle che a mente non si ricostruiscono.

### Fixed
- **Il traffico interno non si vedeva: i servizi si chiamano per INDIRIZZO del load balancer.** Nelle
  configurazioni c'è `http://internal-…elb.amazonaws.com:8000`, e quel valore non uguaglia il nome del
  load balancer, quindi nessuna passata lo vedeva: la mappa mostrava otto servizi affiancati senza una
  freccia fra loro. Ora si leggono gli indirizzi dei load balancer (una `DescribeLoadBalancers` per
  account) e i loro ascoltatori, e la PORTA dice chi risponde: `:8000` è il Backend, `:8001` la chat.
  Senza la porta si collegherebbe chi chiama a tutti i servizi dietro quel load balancer, che è lo stesso
  fanout falso del nome del cluster. Sulla flotta vera arrivano **14 archi nuovi**, che sono il grafo
  delle chiamate interne. Se la porta non è mappata l'arco va al load balancer stesso, che è comunque
  vero e verificabile: meglio un arco più corto del vero che un arco inventato.
- **Le colonne erano un elenco scritto nel codice, non una lettura dei dati.** Ora il livello di un nodo
  è la sua distanza dal perimetro calcolata sugli archi, e un gruppo prende il livello del suo membro più
  a monte. Fra due nodi vince la direzione prevalente (sette frecce contro una non sono un pareggio) e
  due che si chiamano a vicenda sono PARI, quindi stanno nella stessa colonna con le due frecce fra loro
  invece di essere messi in fila scegliendo un verso a caso. Chi non ha archi va in fondo e non in testa:
  la prima colonna vuol dire «da qui entra il lavoro». Dentro un gruppo le risorse stanno in colonne per
  livello e i vicini agli estremi, così nessuna freccia verso un vicino attraversa la fila delle card
  facendo sembrare una catena fra servizi che non esiste.
- **I riquadri erano più piccoli di quello che ci scrivevi dentro.** Altezza fissa a 138: un gruppo con
  quattro nomi, la testa comune, il «+9» e due righe di riassunto finiva col testo scritto fuori dal
  bordo. Ora l'altezza la calcola il contenuto, in entrambi i versi.
- **Mentre i check erano in volo, la mappa dichiarava di non guardare niente.** I riquadri esistono già
  appena arrivano le relazioni, ma lo stato della flotta ci mette decine di secondi: con una frase sola per
  «non lo guardiamo» e «lo stiamo guardando adesso», all'apertura TUTTI i gruppi dicevano «stato non
  letto», che è falso e si legge come un difetto del disegno. Ora sono tre frasi distinte, e una riga in
  alto dice quale delle due attese è in corso (le relazioni o lo stato dei servizi). I sistemi fuori da AWS
  restano «stato non letto» anche dopo, perché il loro stato non lo leggeremo mai.
- **Le frecce non si capivano: giravano intorno alle card.** Le maniglie stavano solo a sinistra e a
  destra, quindi un arco fra due riquadri della STESSA colonna (due servizi che si chiamano a vicenda)
  doveva uscire a destra e rientrare a sinistra, disegnando rettangoli lunghi che passavano davanti alle
  altre card: sembravano collegamenti fra chi non c'entrava niente. Ora ogni riquadro ha le maniglie sui
  quattro lati e il lato lo scegliono le posizioni: destra verso sinistra se il bersaglio è più a destra,
  sotto verso sopra se è nella stessa colonna, sinistra verso destra se l'arco torna indietro (e allora si
  VEDE che va contro il verso di lettura). Due archi opposti fra gli stessi due nodi diventano **una
  freccia con la punta alle due estremità**: «si chiamano a vicenda» è un fatto solo, e disegnarlo come due
  linee sovrapposte non diceva niente. Gli archi tornano curvi: il tracciato ortogonale faceva confluire
  sei frecce in un unico tronco verticale, dove non si distingueva più quale andasse dove.
- **La scheda «Rete» buttava giù la pagina.** Restava un riferimento a una variabile cancellata col
  vecchio grafo, quindi aprire quella scheda dava schermo bianco (`ReferenceError`). Il build non lo
  vede: un identificativo non risolto passa per una globale.
- **Nel grafo non compariva NESSUN data store, per un separatore mancante.** I valori di configurazione
  si spezzavano su spazi, virgole e slash ma non sul PUNTO, quindi l'endpoint di un Redis o di un
  database era un token unico e non uguagliava mai il servizio che lo serve: la mappa mostrava solo
  l'idraulica di ingresso e taceva su dove finiscono i dati, che è la prima domanda che si fa a una
  topologia. Ora ogni etichetta di un hostname è un token (l'hostname intero resta, un endpoint RDS si
  riconosce anche così) e gli hostname di terze parti diventano nodi, raggruppati per dominio
  registrabile: sulla flotta vera **34 archi diventano 61**, di cui 21 verso 7 sistemi fuori da AWS e 6
  verso data store che prima non c'erano. Gli host `*.amazonaws.com` restano fuori, perché se non hanno
  fatto match vuol dire che quel servizio non lo stiamo guardando e chiamarlo esterno sarebbe una bugia;
  il dominio di primo livello sta in un elenco chiuso, sennò un id di modello (`eu.anthropic.claude-…`)
  passava per un sito. Di un sistema fuori da AWS non conosciamo lo stato, e il box lo dice («stato non
  letto») invece di dichiararlo sano. Costo invariato: sono regex su valori già letti, non chiamate in
  più (passata veloce 5,9s).
- **Una state machine non è un data store.** Step Functions stava nel gruppo «Dati», che risponde a
  «dove stanno i dati»: orchestra dei passi, non li conserva, e ora sta con ciò che gira da solo.
- **L'84% del grafo delle dipendenze era un artefatto, e si può contare.** Due righe: `identifiers()`
  metteva il NOME DEL CLUSTER fra gli identificativi di ogni servizio ECS, quindi qualunque valore che
  nominasse `<org>-production` (una env var, un ARN dentro una policy) faceva match con TUTTI i membri —
  fanout esattamente 9 in produzione (6 servizi + 3 task schedulati) e 6 in staging, cioè il numero dei
  membri, che è la firma di un identificativo condiviso e non di una dipendenza. E `matchByArn`
  risolveva l'ambiguità prendendo il primo candidato dell'elenco: siccome quell'elenco è ordinato allo
  stesso modo per ogni ARN, tutti gli ARN ambigui di un account finivano addosso allo stesso servizio,
  che nel disegno risultava il centro dell'architettura (grado in entrata 10 in produzione, 11 in
  staging) per un artefatto di ordinamento. Ora il cluster non identifica un membro e un ARN ambiguo non
  produce nessun arco: **104 archi diventano 34**, e quel servizio passa da 10 archi in entrata a 2. Un
  arco inventato è peggio di un arco mancante: il primo fa concludere il falso, il secondo si vede.

### Changed
- **Topologia: la mappa a livelli, al posto del grafo di tutto.** Il difetto non era il layout, era
  disegnare 38 risorse e 104 frecce insieme, per giunta in gran parte false. Ora vale la tesi del C4: un
  diagramma, un livello. Il primo livello sono i GRUPPI (Ingresso, Applicazioni, Dati, A orario, A
  evento, Modelli, Altre risorse) con dentro il conto dei membri e una riga di riassunto; le frecce fra
  gruppi sono fuse in una per coppia, col numero sopra. Un ambiente vero passa da **38 card e decine di
  frecce a 6 box e 3 frecce**. Le risorse si vedono entrando in un gruppo, e ai bordi restano gli stub
  dei vicini per non perdere il contesto. Il pannello a destra dice cosa si sa di ciò che hai scelto,
  incluse le relazioni dedotte CON la loro provenienza: una freccia piena è un puntatore vero (un target
  group registra quel servizio), una tratteggiata è un nome trovato in una configurazione o in una
  policy, e sono due cose diverse.
  Tre regole che i test difendono: nessun servizio può sparire (c'è un gruppo catch-all, e la partizione
  è verificata su tutti i tipi della modalità demo); il riassunto conta i PROBLEMI e non gli attivi (un
  modello mai invocato è a riposo, non rotto); la chiave di un nodo è una sola funzione condivisa fra
  server e web, perché due chiavi che divergono fondono o sdoppiano i nodi in silenzio.

### Changed
- **La topologia era illeggibile per costruzione, non per come era disegnata.** Sui dati veri erano 78
  nodi e 104 archi in una tela sola, con staging e produzione sovrapposti: due architetture identiche
  una sopra l'altra, più una corsia da 13 nodi in fila (3100px, e dopo l'inquadratura le etichette a sei
  pixel). Ora: **un ambiente per volta** (23 nodi in produzione, 30 in staging), le corsie **vanno a
  capo** ogni 6 così la tela resta un rettangolo da ~1450px invece di una striscia, e ogni livello
  dell'architettura ha la sua **fascia** con il nome (Ingresso, Applicazioni, Dati, Cron e strumenti).
  I nodi non sono più rettangoli con una stringa dentro ma **card**: icona per tipo di risorsa (l'occhio
  legge «un database, due lambda, un load balancer» prima di leggere un nome), accento a sinistra col
  colore dello stato, testa del nome compattata e coda in evidenza. Gli archi sono curve morbide, sottili
  e mute; **al clic su un nodo** si accendono i suoi e il resto si smorza, che è la risposta a «se questo
  va giù, chi ne soffre»: su cento archi tutti uguali non si leggeva.
  La costruzione del grafo è uscita dal `.jsx` in `web/topoGraph.js` con 8 test, perché ReactFlow non
  disegna i nodi fuori dal browser: la prova di rendering senza DOM vedeva una tela vuota e non poteva
  dire niente su corsie, vicini e collassi.

### Changed
- **Passata di interfaccia su tutta l'app, e la timeline delle esecuzioni.** Il difetto non era una
  pagina brutta: era che ogni pagina aveva deciso da sola: `marginBottom: 16` qui e `12` là, quattro
  grigi diversi per lo stesso bordo, «nessun dato» a tre altezze differenti, l'intestazione di tabella
  che in una vista era grigia e in un'altra bianca. Messe in fila, quelle micro-decisioni si leggono
  come «fatto da cinque persone in cinque momenti». Ora le decisioni stanno in due posti: i **token**
  (`web/theme.js`, che accorda i componenti antd (tabelle, menu, card, tag, drawer) quindi cambiano
  anche le pagine che non ho toccato) e uno **strato base** (`web/app.css`: scala di spaziature, cifre
  a larghezza fissa in tutta l'app, anello di messa a fuoco visibile col colore del marchio, barre di
  scorrimento discrete, larghezza massima del contenuto). Le neutre non sono più rgba scritti a mano:
  sono variabili che seguono il tema, così in scuro non sparisce più un bordo al 6%.
  In più: intestazione appiccicata in alto (dove stanno «Aggiorna» e lo stato di salute, cioè le due
  cose che si cercano quando sei in fondo a una lista), voce di navigazione selezionata piena invece di
  una barretta laterale che non si vedeva, `PageIntro`/`Section`/`Toolbar`/`EmptyState` condivisi al
  posto dei pannelli ridisegnati in ogni pagina, e i vuoti che dicono una frase invece di «nessun dato».
- **Esecuzioni: la timeline al posto della tabella.** Una riga per cron, dentro la riga le ultime corse
  come blocchi: la larghezza è la durata (in radice quadrata, sennò una corsa da 4 secondi accanto a una
  da sei ore è un filo invisibile), il colore è l'esito, quella in corso è rigata e si muove: l'unica
  cosa animata della pagina, così il movimento significa qualcosa. Si legge senza leggere: chi gira, chi
  stanotte ha impiegato il triplo, dove c'è un buco. La vista **lista** resta a un clic, perché per
  cercare una corsa precisa una tabella è meglio di un disegno. E i nomi dei cron mostrano la testa
  condivisa (`<org>-<ambiente>-cron-`) piccola e muta con la coda in evidenza: troncando da destra si
  perdeva esattamente la parte che distingue un cron dall'altro.

### Added
- **«Sta girando adesso?» e «quella di stanotte com'è finita?», che nessuna card sapeva dire.** Il
  watchdog risponde «il cron va» o «il cron è saltato»; su un job LUNGO (uno scraper che macina un'ora)
  quelle due domande restavano senza risposta, perché uno stato aggregato non distingue un cron fermo da
  uno a metà corsa, e «l'ultima esecuzione» non è una lista. La pagina **Esecuzioni** è una tabella di
  RUN, non di cron: in cima quelle in corso col tempo che cresce, sotto ogni singola corsa con durata ed
  esito, e i log si aprono **sulla singola esecuzione** (stream del suo task e intervallo inizio→fine)
  invece dell'ultima ora del job, dove la corsa di stanotte sta mescolata a quella di ieri. In fondo i
  cron che nella finestra **non hanno corso**, distinguendo «spento di proposito» da «non è partito»:
  è una risposta che una lista di esecuzioni, per definizione, non potrebbe dare.
  Tre cose che sembrano dettagli e sono il senso della vista: su ECS RunTask servono **due sorgenti** (le
  API ECS per le run vive e per l'exit code («uscito 137 · memoria esaurita») e i log per lo storico,
  perché ECS dimentica i task fermati dopo un'ora); su Lambda la lista delle invocazioni **non esiste
  come API** e si ricostruisce dalle coppie `START`/`REPORT`, con gli errori attribuiti all'invocazione
  aperta in quello stream (dentro uno stream le invocazioni sono seriali, quindi non è un'euristica); e
  una run finita con **exit code 0 ma dei traceback dentro** è marcata fallita, cioè il caso in cui la
  card era verde. Sorgente **orchestratore Prefect** opzionale (`PREFECT_API_URL`), per i job che girano
  fuori da AWS e che in nessuna API AWS comparirebbero. Nessun permesso IAM nuovo, e una sola chiamata
  per cron: la finestra da leggere è dimensionata sulla **cadenza** del cron, perché il tetto vero è la
  quota di CloudWatch Logs (~10 richieste/s per account: a ventisei chiamate insieme la stessa query
  passa da 600ms a 4,8s, e la pagina d'insieme da 27 secondi a 5).

### Added
- **Le due azioni che non lasciavano traccia da nessuna parte.** La pagina dei rilasci mostrava i riavvii
  forzati e gli hotfix; restavano invisibili le due cose più invasive che si fanno a mano su AWS, e
  CloudTrail le sapeva da sempre. Ora compaiono accanto alle altre: l'**apertura a mano di una porta su
  un security group** (il break-glass: serve quando Teleport o IAM sono giù, lascia drift rispetto a
  Terragrunt e va richiusa) con la sua **riga gemella di chiusura**, così le due insieme dicono se la
  porta è ancora aperta, e la **shell aperta dentro a un container** che gira, che vede tutti i segreti
  del servizio. Di entrambe si dice **chi**, e se è passata da Teleport (sessione registrata) o da una
  console con AdministratorAccess. Anche i tentativi **respinti** si vedono: un break-glass negato
  spiega perché qualcuno è rimasto fuori, e nasconderlo lascia la domanda aperta.

### Added
- **«La mia modifica è già in produzione?», in una riga.** La domanda si risponde oggi aprendo un compare
  su GitHub e confrontando due tag a mano, mentre i dati erano già dentro Dadaguard (le build CodeBuild
  per account). Ora `/api/rilasci` mette **staging e produzione affiancati per servizio**, con il commit
  di ognuno e il verdetto, e in fondo la **coda del non rilasciato**. Tre scelte che decidono se la lista
  si legge: quello che «gira» è l'ultimo deploy **riuscito** (una build fallita o in corso non ha cambiato
  la produzione); un servizio che vive in un ambiente **solo** non è «da rilasciare» ma «solo staging»,
  sennò `acme-admin` e le sonde sarebbero rumore permanente; e `?format=testo` risponde in testo piatto,
  perché dal terminale o da una skill rifare la tabella dal JSON significa riscrivere la stessa logica
  fuori da qui. Nessuna chiamata AWS in più: il giro CodeBuild è quello che `/api/deploys` faceva già,
  ora estratto in una funzione che i due endpoint condividono.

### Added
- **`expectedHealthy` sui load balancer: quando «1 sano su 2» è la normalità.** Un target group può avere
  per costruzione un solo target sano: è il caso del writer di un Postgres in replica, dove l'health check
  chiede «sei il primario?» e lo standby registrato risponde no, quindi resta `unhealthy` per sempre.
  Dadaguard lo chiamava ATTENZIONE a ogni giro: visto su un writer Postgres di staging il 13/08/2026,
  subito dopo il rientro dello standby. Con `aws: { type: alb, expectedHealthy: 1 }` quello diventa lo
  stato di regime, la card lo scrive («1/2 target sani (attesi 1)») e la notifica tace. Zero sani resta
  GIÙ comunque: la soglia si sposta, il rosso no. Un `expectedHealthy` più alto dei target registrati vale
  «tutti», così una config vecchia o un cluster ridimensionato non inventano un guasto.

  Sui load balancer **scoperti** dalla discovery, che non hanno un blocco `aws:` in cui scriverlo, la
  soglia si dichiara con la mappa `expectedHealthy:` in `services.yaml`, indicizzata per `<account>/<nome>`
  o per nome secco, come già si fa per `urls` e `health`. Senza quella mappa la modifica sarebbe stata
  irraggiungibile proprio nel caso per cui è nata: il writer di un Postgres è un load balancer scoperto.

### Changed
- **Il registro di «cosa è già uscito» sono i tag, non `package.json` su main.** L'auto patch-bump si
  scriveva il bump come commit `[skip ci]` su `main`; da quando `main` ha un ruleset che richiede il check
  `test`, quel push viene rifiutato — `GH013: Required status check "test" is expected` — e non può
  passare, perché un commit `[skip ci]` non farà mai girare nessun check. Visto dal vivo: il rilascio di
  `v0.4.101` è morto lì. Ora il bump vive **solo nel working tree della run**: entra nell'immagine (il
  Dockerfile copia `package.json`) e resta registrato dal tag `v<versione>` che la Release stacca in fondo,
  che è anche il riferimento con cui il giro dopo decide se ci sono file spediti cambiati. Conseguenza da
  sapere: su `main` `package.json` resta indietro rispetto all'ultima versione pubblicata, ed è normale —
  la verità è `git tag -l 'v*' | sort -V | tail -1`.

### Added
- **La suite gira sulle PR e blocca il deploy.** `deploy.yml` e `release.yml` partono entrambi da un push
  su `main`, cioè **dopo** il merge, e in parallelo: i test li lanciava solo chi scriveva la modifica,
  sulla sua macchina, una PR con la suite rossa risultava `CLEAN · MERGEABLE`, e il primo a scoprirlo era
  il deploy in produzione. Ora `test.yml` gira su ogni PR **e** come primo job dei due workflow di
  rilascio (`workflow_call` + `needs: test`), quindi un rosso non arriva né su ECS né sul registry
  pubblico. Fa anche `npm run build`, che CONTRIBUTING.md chiede da sempre e nessuno verificava: la suite
  è tutta lato server, quindi un errore in `web/*.jsx` passava verde e poi fermava il `docker build` su
  main. Resta fuori, di proposito, la *branch protection*: vive nelle impostazioni del repo, non nel
  codice, e va accesa a mano (`test` come required status check).

### Changed
- **Le notifiche dicono cosa è rotto, non quale modulo l'ha visto.** Due righe lette in canale il
  13/08/2026 — `acme-staging-alb-int [STAGING] ATTENZIONE · esecuzione — 6/7 target sani` e
  `webhook-dispatch [STAGING] ATTENZIONE · esecuzione — 28 chiamate · 10.7% errori · p95 751ms` —
  non permettevano di decidere niente: «esecuzione» è il nome del check `runtime`, lo stesso per
  ventidue tipi di risorsa, e il dettaglio era la frase scritta per la **card**, dove accanto ci sono
  le metriche e il pannello dei task. In chat non c'è niente accanto.

  Tre cose, tutte nello stesso posto:
  - **La causa nomina la risorsa**: `· target`, `· cron`, `· certificato`, `· coda`, `· CDN`. Tipo
    ignoto → si resta su «esecuzione». Una Lambda a schedule si riconosce da `outcome`, che esiste
    solo sui cron.
  - **`alert`, il dettaglio scritto per la chat.** Un check può esporlo accanto a `summary`: la card
    tiene la sua frase compatta, la notifica riceve soggetto, conseguenza e soglia. Chi non ce l'ha
    non cambia. Così `6/7 target sani` diventa `1 target su 7 non sano: i-0abc
    (Target.FailedHealthChecks)` — id e motivo arrivavano già dalla stessa `DescribeTargetHealth`, si
    buttavano — e `10.7% errori` diventa `3 errori su 28 chiamate (10.7%) in 60m · scatta a: un errore
    o un throttle qualsiasi`: valore assoluto, finestra (che il ramo cron scriveva e l'on-demand no) e
    **la regola**, come già faceva Bedrock. Stessa cura su SQS (la soglia `maxDepth`), SES (le soglie
    di reputazione AWS), API Gateway (la finestra di 15 minuti, mai detta), EC2 (**quale** dei due
    controlli AWS è fallito: l'host sotto o il sistema operativo dentro), drift (`no · memoria 512MB`
    era la risposta alla colonna «in sync?» della card) e OpenSearch/RDS (il colore del cluster e
    «1/2 istanze» ora dicono cosa perde chi li usa, e se è fuori il nodo di **scrittura**).
  - **Un tetto e una pulizia sola**: il `⚠` dentro al testo si toglie (l'icona di stato è già la prima
    cosa della riga) e il dettaglio si taglia a 160 caratteri — sommate, le spiegazioni allungano la
    riga fino a mandare a capo tre volte su mobile. Il taglio è **in mezzo**, non in fondo: la coda è
    dove stanno soglia e conseguenza, cioè l'unica frase che dice se il numero davanti è un problema.
    Tagliare in fondo avrebbe buttato via esattamente quello che questa modifica aggiunge.

### Fixed
- **Una distribuzione CloudFront spenta di proposito non è più un guasto — ma solo se lo dichiari.**
  `Enabled: false` dava `degraded` per sempre col testo `Deployed · disabilitata`, che si contraddice
  da sé. Ora, con `aws: { type: cloudfront, disabled: true }`, è `disabled` come le cron spente di
  proposito; **senza** quella riga resta un allarme, col testo che dice cosa è successo — perché da
  AWS «l'ho spenta io» e «l'ha spenta un apply per sbaglio» hanno la stessa faccia, e un CDN di
  produzione che si spegne è la cosa per cui esiste un watchdog. Stessa logica dello schedule
  EventBridge `DISABLED`, che le Lambda leggono dallo state Terraform: l'intento va dichiarato.
- **Stati AWS in italiano anche fuori da RDS ed EC2.** `ACTIVE`, `InProgress`, `UPDATING` uscivano
  grezzi da ALB, DynamoDB, EKS, Kinesis, CloudFront ed ElastiCache — una parola inglese in mezzo a una
  frase italiana, e in una notifica è l'unica parola che conta. Mappa unica (`awsState`), codice non
  mappato lasciato grezzo invece di perso.
- **«3 allarme/i attivo/i»** usa la forma plurale che esisteva già: `3 allarmi attivi`, `1 allarme
  attivo`. Ed `m.targets` era dichiarata due volte per lingua.
- **Navigazione riorganizzata, e una pagina nuova che risponde alla domanda che si fa per prima.**
  Le nove voci nell'header erano in ordine di arrivo e senza gerarchia — «Free Tier» pesava come
  «Dashboard» — e la barra era satura: le due viste nuove (WAF e budget) hanno dovuto entrare dentro
  pagine esistenti perché una decima voce non ci stava. Il problema non era lo spazio, era che non
  c'era un posto **dove** metterle.

  Ora c'è una **sidebar in quattro gruppi**, e i gruppi sono le domande che si fanno qui: *cosa gira ·
  cosa è uscito · quanto costa · chi può fare cosa*. Due fusioni, entrambe di viste che rispondevano
  alla stessa domanda in due posti:
  - **Spesa** = Costi + Sprechi. La spesa vera di Cost Explorer e la stima a listino di quello che
    stiamo buttando sono due misure della stessa cosa; come voci separate, chi cercava «quanto
    buttiamo» apriva Costi.
  - **Limiti** = Quote + Free Tier. Due muri diversi (le quote bloccano, il free tier fa pagare) con
    lo stesso significato operativo: quanto manca prima che qualcosa si rompa o inizi a costare. Come
    due voci separate non si guardava mai nessuna delle due.

  I percorsi di prima continuano a funzionare: `/costi`, `/sprechi`, `/quote` e `/freetier`
  reindirizzano alla scheda giusta, e la scheda sta nell'URL (un link a «Sprechi» porta sugli
  sprechi). Una riorganizzazione che rompe i segnalibri fa sembrare rotta l'applicazione.

  La flotta si è spostata su `/servizi` e la home è **«Adesso»**: raccoglie da tutte le fonti solo ciò
  che è cambiato nella finestra (24h/72h/7g) o che morde in questo momento — servizi giù, build
  fallite, hotfix fuori dalla CI, riavvii a mano, richieste fermate dal WAF, budget sforati, anomalie
  di costo — e ogni riga porta alla pagina che ne sa di più. Prima quella domanda attraversava quattro
  viste, da aprire a memoria.

  Cosa **non** compare, di proposito: i rilasci automatici riusciti. Un elenco che contiene anche la
  normalità non si legge — le tre righe che contano scorrerebbero via in mezzo a quelle verdi. E
  «niente da segnalare» è un esito scritto per intero, con quante cose sono state guardate: una pagina
  vuota si legge come rotta.

  Sotto: i colori di stato stanno in un file di token (`web/theme.js`) invece di essere ripetuti a mano
  in una dozzina di file. Il rischio non era la ripetizione, era che due pagine divergessero senza che
  nessuno se ne accorgesse — e allora lo stesso stato si legge di due colori diversi in due punti,
  cioè il colore smette di essere un segnale.

### Added
- **I deploy fatti A MANO si vedono, e si vede chi li ha fatti.** La pagina Deploy elencava le build
  dei progetti `*-deploy`: va bene per il rilascio normale, ma lasciava fuori per costruzione l'azione
  più intenzionale che esista — `ecs update-service --force-new-deployment` su un servizio incastrato.
  Quella non costruisce niente, quindi non c'era nessuna build da elencare, e la pagina restava muta:
  chi guardava concludeva che nessuno avesse toccato la produzione.

  Ora i riavvii forzati sono righe come le altre (`stessa immagine, nessuna build`, con chi l'ha
  forzato e da quale cluster), e ci sono anche quelli **respinti** — un riavvio negato per permessi
  spiega perché il servizio è ancora fermo, ed era invisibile due volte.

  Le build lanciate fuori dalla CI, poi, non sono più «manuale» come qualunque build partita da
  console: un **hotfix** ha la sua etichetta rossa e, nel dettaglio, la riga che dice cosa significa
  davvero — nessun test e nessun dependency-audit hanno visto quel codice. E **chi ha premuto** non è
  chi la pagina mostrava: `author` viene dalla variabile `DEPLOYER`, che è l'autore del *commit*; su
  un hotfix la persona che ha forzato il rilascio è un'altra, e adesso ci sono entrambe.

  Fonte: CloudTrail `LookupEvents` (event history, ~90 giorni, nessun trail da creare) — il permesso
  era già concesso al ruolo readonly. Un `UpdateService` che porta una `taskDefinition` **non** conta
  come riavvio: è il passo finale di una build, e contarlo avrebbe fatto sembrare doppi tutti i
  rilasci normali. I riavvii restano fuori dal tasso di successo e dal trend: un riavvio riuscito non
  dice niente sull'affidabilità dei rilasci, e sommarlo avrebbe fatto sembrare più sano proprio il
  servizio che si sta riavviando per tenerlo in piedi.

- **WAF Cloudflare: quanto traffico il firewall ha fermato, per zona e per regola** (pagina Sicurezza).
  È il buco più silenzioso che ci fosse: una richiesta bloccata dal WAF non compare in nessun log
  applicativo, non muove nessuna metrica ECS e non produce nessun errore da guardare — il servizio è
  verde e l'utente semplicemente non è mai arrivato.
  Le richieste **fermate** e quelle **osservate** (`log`) sono due totali separati, e non si sommano:
  mettere una regola in `log` non impedisce a un'altra di bloccare la stessa richiesta, e chi legge un
  totale unico conclude di aver disinnescato il problema mentre il traffico continua a cadere.
  Ogni regola dice **dove si aggiusta** (regola nostra in IaC · managed WAF di Cloudflare · rate limit:
  tre posti diversi) e i **percorsi** colpiti, che sono ciò che distingue un blocco giusto da uno
  sbagliato. L'ordine è per richieste fermate, non per volume: una regola con un milione di `log` non è
  un problema, una che ferma dodici richieste su `/checkout` lo è.

- **Budget AWS e anomalie di costo** (pagina Costi, in cima). La pagina diceva quanto stai spendendo,
  non se quella cifra è dentro a quello che avevi deciso: quel numero viveva nei budget AWS, che
  avvisano su Slack e poi non compaiono da nessuna parte.
  Di ogni budget si mostrano **consumo e proiezione**, che sono due domande diverse — «sono già
  fuori?» e «ci finirò fuori?». Un budget al 65% con la proiezione al 123% è il momento in cui c'è
  ancora tempo per intervenire, ed è invisibile se mostri solo la prima cifra: per questo lo
  sforamento *previsto* pesa come quello già avvenuto.
  Le **anomalie** sono l'altra metà: gli scostamenti che AWS rileva rispetto al proprio modello di
  spesa (un cron che gira cento volte invece di una si vede lì prima che si veda in bolletta), con
  impatto in valuta e causa principale. Sotto un dollaro non si mostrano: sono centesimi su servizi
  minuscoli, e allenare a ignorare una sezione è l'unico modo di renderla inutile.

- **La demo mostra anche gli Sprechi.** Rispondevano `{}` e la pagina diceva «nessun account con
  risorse»: come voce di menu a sé passava per una flotta pulita, ma da scheda accanto ai Costi chi
  apre la demo ci clicca — e una scheda vuota nella vitrina si legge come rotta.

### Fixed
- **Pagina Deploy: i filtri filtrano davvero, e l'autore non è più scritto due volte.** Tre difetti
  che insieme facevano concludere «i filtri non funzionano», che è la conclusione peggiore: chi legge
  smette di fidarsi anche di quello che la pagina mostra bene.
  1. Il filtro **Account** della barra in alto era dichiarato per questa pagina ma non le arrivava
     mai: selezionavi *Production* e restavano tutti e cinque gli account. Ora la pagina filtra sulla
     chiave dell'account, la stessa che usa `/api/deploys`.
  2. La barra offriva anche **Regione**, che qui non filtra niente perché una build di deploy non ha
     regione. Tolto — come già fatto sulla pagina Costi: un filtro inerte insegna a diffidare di
     tutti gli altri.
  3. I **numeroni in cima e le pillole per account** contavano sempre l'intera flotta: mettevi
     *Falliti*, l'elenco si restringeva ma sopra restava `ok 109`. Ora contano le build visibili, e
     l'elenco dei servizi selezionabili si limita agli account visibili (prima offriva servizi di
     account nascosti, e sceglierli svuotava la pagina senza spiegare perché).

  Sulle righe **Cloudflare** l'autore compariva due volte: una nell'intestazione come `da alex` e
  una nella riga sotto per email, perché quello spazio — dove per AWS c'è la durata — veniva riempito
  con l'autore. Resta l'intestazione; l'email intera è nel dettaglio della build.

  E chi committa con la noreply di GitHub non è più un numero di serie:
  `81815192+gverdi23x@users.noreply.github.com` era mostrato come `81815192+gverdi23x`, ora è
  `gverdi23x` (il valore grezzo nel tooltip). La regola è il gemello client di `shortActor`, con un
  test che confronta i due: se divergono, la stessa persona comparirebbe con due nomi in due punti
  della UI.

### Added
- **Salute dei target dietro il load balancer, sui servizi ECS** — e con questo i microservizi
  **interni** hanno finalmente un segnale di liveness. La diagnosi precedente era sbagliata: non
  aspettavano un cutover di DNS, sono interni **per costruzione** (dietro un ALB interno, un target
  group a testa), quindi una sonda HTTP da fuori non li raggiungerà mai — né adesso né dopo. Il segnale
  giusto non passa dalla rete ma dall'API: `DescribeTargetHealth` dice se il load balancer li considera
  sani *da dentro*.
  Vale anche per i servizi pubblici, perché dice una cosa che «task attivi» **non** dice: un servizio
  può avere 2/2 container su e **0/2 target sani** — health check che falliscono, porta sbagliata,
  draining — e allora il load balancer non gli manda traffico, cioè per chi lo usa è **giù**, mentre il
  conteggio dei task lo mostrava verde. Ora quel caso è rosso.
  Durante un deploy il segnale **non** giudica: i target vecchi vanno in draining e i nuovi si
  registrano, e metà non sani lì è normale — un rosso a ogni rilascio insegnerebbe solo a ignorarlo.
  La regola è una funzione pura con sei test, perché è quella che decide se una card è rossa.

### Added
- **Mappa alias delle persone (`people:` in config)** — il tag `deployedBy` è l'email dell'autore del
  commit, e la stessa persona può committare con più identità git: il pannello mostrava
  `arossi` su un deploy e `alice1.rossi` su un altro, e chi guarda conclude che sono due
  colleghi. Una riga per alias, chiave = identità grezza (o la sua forma accorciata, senza distinzione
  di maiuscole), valore = nome da mostrare.
  **Non** è dedotta dai nomi somiglianti, e non lo sarà: quando un'euristica del genere sbaglia,
  attribuisce un deploy in produzione a qualcun altro — e qui dentro esistono davvero persone con nomi
  simili. Senza mappa il comportamento è quello di prima.

### Added
- **Un account che non si riesce a leggere lo dice in pagina** — il server riportava già le letture
  fallite (`discoveryProblems`, aggiunte stamattina) ma finivano solo nei log: sul pannello quell'account
  sembrava semplicemente **vuoto**, e «non c'è niente» è l'opposto di «non sono riuscito a guardare».
  Ora un avviso in cima elenca account, regione, quali letture sono fallite e perché. **Non è
  chiudibile**: un avviso che si può far sparire, su un dato che manca, torna a essere una bugia comoda.
  In modalità demo c'è un account illeggibile di esempio, così il caso si vede senza doverlo provocare.

### Added
- **Traccia delle chiamate AWS (`DADAGUARD_TRACE=1`)** — conta chiamate e tempo per servizio AWS,
  agganciandosi al gestore HTTP, così vede **tutte** le chiamate (AssumeRole e retry compresi) senza
  strumentare un modulo alla volta. Nata perché due volte ho stimato a occhio dove andasse il tempo e
  mi sono sbagliato: le metriche CloudWatch erano già unite in batch, e il costo vero stava altrove.
  Spenta per default.

### Changed
- **Molte meno chiamate AWS per la stessa risposta.** Misurato sui 4 account veri, con la traccia:

| | prima | dopo |
|---|---|---|
| state Terraform (S3) | 69 chiamate · 7,4s | 0 (in cache 10 min) |
| ECS | 48 chiamate · 5,7s | **3** · 0,3s |
| load balancer | 22 chiamate · 1,5s | 0 (in cache 10 min) |
| check `version` | 8,9s | **0,6s** |
| giro completo forzato | 4,25s | **3,6s** |

  Le tre cose che lo permettono, in ordine di guadagno:
  - **lo state Terraform si rilegge ogni 10 minuti, non a ogni richiesta**: si elenca il bucket e si
    scarica ogni `.tfstate` (uno per layer, decine per ambiente) — era il costo più alto di tutti, più
    di ECS. Cambia solo quando qualcuno fa `apply`, che dura minuti;
  - **`DescribeServices` era chiamata due volte per servizio ECS**, una dal check `runtime` e una da
    `version`, che girano in parallelo sullo stesso servizio con la stessa richiesta. Ora la promessa
    è condivisa: una sola chiamata;
  - **una task definition, dato l'ARN, è immutabile** — rileggerla non può dare un risultato diverso,
    quindi tenerla in cache non è un compromesso. Un deploy registra una revisione nuova, cioè una
    chiave nuova: si invalida da sé. Idem per il DNS dei load balancer.
- **L'indice dei nomi dei secret in cache 5 minuti** (36 chiamate paginate, ~1,7s per risposta): i nomi
  cambiano quando qualcuno aggiunge un parametro, cioè settimane. ⚠️ È l'unica delle quattro modifiche
  **non** misurata contro AWS: il token SSO è scaduto a metà sessione. Il pattern è identico a quello
  dello state e i test coprono il comportamento della cache.

### Changed
- **Le notifiche parlano la grammatica di casa** — il formato inventava un terzo dialetto rispetto a
  quello che il team legge già in `#aws-deploy` (notifiche di deploy) e `#aws-cron-test` (esiti dei
  cron), costringendo a imparare due convenzioni per la stessa cosa. Allineate una per una: emoji come
  **shortcode** Slack (`:red_circle:`, `:warning:`, `:white_check_mark:`) e non unicode, nome del
  servizio in **backtick** e non in grassetto, ambiente in **MAIUSCOLO tra parentesi quadre**
  (`[PROD]`, `[STAGING]`) e non minuscolo tra tonde, esito **a parole** e non con la freccia
  `→ *STATO*`, dettaglio sulla **stessa riga** dopo `—` e non in una citazione a capo, fatti separati
  da `·`. Il link finale usa l'etichetta dei messaggi di deploy — «stato su Dadaguard» — che già
  rimandano allo stesso posto: chi li legge riconosce la porta.

```
<!channel> :red_circle: `refresh-bi-mvs` [PROD] GIÙ · esecuzione — mai partito: nessuna esecuzione…
:warning: `backend` [STAGING] ATTENZIONE · non risponde — HTTP 503
:white_check_mark: `frontend` [STAGING] tornato OK · <…|stato su Dadaguard>
```

### Changed
- **Le pagine non aspettano più un giro completo di controlli** — ogni apertura rifaceva da zero i 52
  servizi × 8 segnali su 4 account: **5,8s**, ogni volta, anche con due schede aperte, anche per due
  persone insieme, anche solo tornando sulla scheda (c'è un refresh al focus). Ora lo stato ha una cache
  di **30 secondi**: la prima apertura paga il giro, le successive rispondono in **4 millisecondi**.
  I dati guardano finestre di 24 ore, quindi 30 secondi di età non cambiano una diagnosi — e l'età è
  scritta in pagina («ultimo fetch»), che è la differenza tra una cache e una bugia. È lo stesso
  mestiere che `/metrics` fa da tempo. Il bottone **«Aggiorna» salta la cache** (`?fresh=1`): un
  aggiornamento che restituisce la risposta di prima non è un aggiornamento.
- **Concorrenza dei controlli da 8 a 16** — il lavoro è attesa di rete, non calcolo. Misurato sui 52
  servizi veri: 8 → 5,8s · 16 → 4,9s · 24 → 4,4s · 32 → 5,4s (peggiora), senza un solo throttle. Si
  resta a 16 e non a 24 perché la misura è su un portatile, mentre il task Fargate ha una frazione di
  vCPU: là il collo di bottiglia si sposta prima sulla CPU. Alzabile con `DADAGUARD_CONCURRENCY`.

### Added
- **Dadaguard misura quanto ci mette Dadaguard** — ogni risposta di `/api/status` logga il tempo
  totale, quello della risoluzione degli account e la somma per **tipo** di controllo, ordinata dal più
  costoso; e il tempo viaggia anche nel payload (`ms`). Serviva per ottimizzare senza indovinare — è
  così che si è visto che il costo sta in `runtime` (metriche CloudWatch, 17,8s di chiamate) e in
  `version` (CloudTrail, 9,5s), mentre gli altri sei segnali insieme non arrivano a mezzo secondo
  perché sono già precaricati per account. E resta utile: se un domani peggiora, si vede dove.

### Fixed
- **«Nessun account configurato» sulla pagina Costi, mentre i costi c'erano** — le pagine per-account
  filtrano sulle etichette degli account, e quella lista arriva da `/api/status`, che con decine di
  servizi da controllare risponde in **secondi**. Nel frattempo la lista era un insieme **vuoto**, e un
  filtro vuoto non lascia passare niente: la pagina scriveva che non c'erano account configurati mentre
  i dati dei costi erano già arrivati. Ora «non ho ancora la lista» (`null`) e «la lista esclude tutto»
  sono due cose distinte: nel primo caso non si filtra affatto.
  È lo stesso errore del resto della giornata — **assente e vuoto non sono la stessa cosa**, e
  confonderli fa affermare il falso con la faccia di chi sa.
- **Il vuoto della pagina Costi distingue i due casi** — «nessun account leggibile» e «il filtro attivo
  li nasconde tutti» dicevano la stessa frase, mandando a cercare un problema di configurazione che non
  esisteva.

### Fixed
- **La pagina saltava all'arrivo dello stato della flotta** — la barra dei filtri ha bisogno dei dati
  (le sue opzioni vengono da account e servizi), ma il suo **spazio** no: restava nascosta finché
  `/api/status` non rispondeva — e con 48 servizi da controllare sono **secondi** — poi compariva e
  spingeva giù l'intera pagina, facendo perdere il punto in cui si stava leggendo. Ora lo spazio è
  riservato da una sagoma con lo stesso numero di controlli e la stessa altezza. Vale su tutte le
  pagine, non solo sui Costi.
- **Il primo fotogramma della pagina Costi era vuoto** — `loading` partiva da `false` mentre al mount
  una richiesta parte **sempre**: si dipingeva un fotogramma senza né scheletro né dati prima che
  l'effetto la facesse partire.

### Added
- **`org.selfUsesRole`** — nell'account che ospita Dadaguard si può assumere il ruolo read-only come
  per tutti gli altri, invece di usare le credenziali del task. Serve quando lì il ruolo **esiste**:
  il task role resta minimo (sa solo fare `sts:AssumeRole`) e si riusa la stessa policy revisionata,
  invece di duplicare in-account tutti i permessi di lettura — che poi divergono alla prima modifica.
  Resta una **scelta** e non un automatismo: se il ruolo non c'è, il default continua a usare le
  credenziali dell'ambiente, perché tentare un AssumeRole verso un ruolo assente fallisce con un
  `AccessDenied` che sembra un problema di permessi mentre è la ricetta sbagliata.

### Fixed
- **La scoperta inghiottiva gli errori: un account che non si riesce a leggere sembrava un account
  vuoto** — ogni collettore aveva il suo `.catch(() => [])` **muto**, quindi permessi mancanti, un ruolo
  non assumibile o un throttling producevano «zero risorse e zero log». Per un monitor è il fallimento
  peggiore possibile: *non si distingue dal successo*. Trovato sul vero — dopo aver acceso la scoperta
  via Organizations, l'account Security compariva con zero servizi mentre ne ha due; CloudTrail ha
  mostrato che Dadaguard non tentava nemmeno di assumere il ruolo, e nei log non c'era una riga.
  Le API di elenco AWS **non** danno errore quando non c'è nulla: restituiscono una lista vuota. Quindi
  un errore lì è sempre un problema reale. Ora ogni lettura fallita viene raccolta, loggata con account
  e regione, e riportata in `/api/status` (`discoveryProblems`) — così il pannello può dire «non ho
  potuto leggere questo account» invece di mostrarlo vuoto.

### Fixed
- **Accendere la scoperta degli account avrebbe spento i controlli di drift, in silenzio** — la fusione
  era `{...dichiarati, ...scoperti}`: l'account trovato via AWS Organizations **sostituiva in blocco**
  quello dichiarato a mano, e con lui sparivano `color` e soprattutto `terraform.stateBucket` — che è
  ciò che alimenta i segnali di **drift** e di **risorse non gestite**. Quei due check avrebbero smesso
  di funzionare senza un errore, nel momento esatto in cui si abilitava `org`: il tipo di guasto che si
  scopre settimane dopo, quando serve. Ora la fusione è **campo per campo** e vince il dichiarato
  (è intento umano); lo scoperto riempie solo ciò che manca, e gli account che nessuno ha dichiarato
  entrano così come sono.

### Added
- **Filtro «Livello» sui costi, come su Analytics** — la Cost Category (`Livello`: compute, database,
  llms, deploy…) filtra **tutta** la pagina: riquadri, andamento 13 mesi e le ripartizioni. È il
  «TYPE» della pagina interna; l'«ENVIRONMENT» è il filtro Account che c'era già. Verificato che una
  Cost Category si legge **anche dagli account membri**, non solo dal payer — quindi non serve
  cambiare architettura per interrogarla.
- **Ripartizione «Per livello»**, gemella di «Per componente»: ogni livello si apre sul dettaglio per
  servizio AWS. Doppio scopo — è anche la fonte dei valori del menu, così sapere quali livelli
  esistono non costa una chiamata in più (un elenco scritto a mano andrebbe stantio al primo livello
  nuovo: la tassonomia di la nostra flotta è stata rivista di recente).
- **Scheletri di caricamento** — la pagina mostrava uno spinner al centro e poi *saltava* di 600px
  quando i dati atterravano, e le tre sezioni nuove non avevano alcuno stato di attesa: comparivano di
  colpo spostando quello che stavi leggendo. Ora ogni sezione riserva la sua forma (compreso lo spazio
  esatto del grafico), e al cambio mese i dati vecchi restano visibili invece di lasciare un vuoto.
  Stesso schema già usato in Deploy.

### Fixed
- **La costruzione del filtro Cost Explorer era sparsa in tre punti** — ora è una funzione sola, che
  sceglie la forma in base a quanti termini ci sono davvero: un `And` di **un** elemento è un errore di
  validazione, non un filtro più semplice.
- **In demo il filtro Livello agisce davvero** sui dati finti: un menu che non fa niente insegna che
  il menu non serve.

### Fixed
- **Abilitando la scoperta degli account, il payer finiva in errore** — `buildOrgAccounts` costruiva un
  `roleArn` per **ogni** membro dell'organizzazione, compreso l'account in cui Dadaguard **gira**: verso
  se stessi non c'è alcun ruolo da assumere, e il tentativo falliva con un `AccessDenied` che sembra un
  problema di permessi mentre è solo la ricetta sbagliata. Ed è l'account peggiore da perdere: è il
  payer, dove vive la spesa di Bedrock, Marketplace e CodeBuild. Ora Dadaguard riconosce il proprio
  account (`sts:GetCallerIdentity`, gratis e senza permessi) e lo marca `inAccount`. Se l'identità non
  si ottiene, il comportamento resta quello di prima.

### Fixed
- **Un account con spesa e ZERO servizi monitorati spariva dalle pagine per-account** — le etichette
  degli account si ricavavano dai **servizi**, quindi l'account che non ne aveva nemmeno uno non
  compariva né nel filtro né in Costi/Sprechi/Quote. È esattamente il caso del **payer**, dove vivono
  Bedrock, Marketplace e CodeBuild: la sua spesa non si vedeva, e chi guardava concludeva «non costa
  niente» invece di «non lo sto guardando» — il modo peggiore di sbagliare per un pannello.
  Ora `/api/status` espone gli **account risolti** (con `queryable`, che dice quali si possono
  davvero leggere) e le liste partono da lì.
- **Il filtro «Regione» sulla pagina Costi non filtrava i costi: faceva sparire l'account** — Cost
  Explorer è globale e la query non raggruppa per regione, quindi quel filtro agiva solo sulla lista
  degli account (per la regione dei loro *servizi*). Rimosso da quella pagina: resta dove le risorse
  hanno davvero una regione (Sprechi, Quote, Topologia).

### Added
- **`inAccount: true` in config** — dichiara l'account in cui Dadaguard **stesso** gira, che usa le
  credenziali dell'ambiente (in cloud il task role) invece di assumere un ruolo. Prima un account senza
  `profile` né `roleArn` veniva semplicemente saltato, quindi il payer non era interrogabile: ma
  «nessuna credenziale» e «le credenziali di qui» sono due cose diverse, e indovinare significherebbe
  leggere l'account sbagliato riportandolo sotto un altro nome. Va sempre accompagnato da `accountId`:
  sul payer, senza filtro, Cost Explorer risponde coi costi di **tutta** l'organizzazione.

### Added
- **Andamento dei costi su 13 mesi: consumo a listino contro fatturato** — la pagina rispondeva a
  «quanto», mai a «sta crescendo?», che è l'unica delle due che fa agire. Due serie sullo stesso asse
  (sono entrambe dollari), scala che parte da zero, e il mese in corso **tratteggiato** — senza quel
  tratteggio l'ultimo punto si legge come un crollo, quando è solo un mese incompleto. Una sola
  chiamata a Cost Explorer copre tutti i mesi, e non dipende dal mese selezionato: cambiare mese non
  la rifà. Colori scelti col validatore del design system (passano in chiaro e in scuro, incluse le
  simulazioni di daltonismo) e mai unico segnale: legenda, valori scritti sull'ultimo punto, e la
  tabella dei numeri sotto per chi non ha un puntatore.
- **AI separata dall'infrastruttura** — Bedrock e AWS Marketplace (i modelli Claude, che NON passano da
  Bedrock in fattura) hanno un riquadro proprio e un interruttore «senza AI» sul grafico. Con i modelli
  che valgono la maggior parte del conto, un totale unico nasconde l'andamento dell'infrastruttura:
  sale l'uso dei modelli e sembra che sia cresciuto tutto.
- **Costi per componente** — dal tag di allocazione costi (`component`, sovrascrivibile con
  `DADAGUARD_COMPONENT_TAG`): il servizio AWS dice *cosa* costa, il tag dice *di chi è*, ed è il secondo
  a far decidere. Ogni voce si apre sul dettaglio per servizio. Il **non taggato** resta in elenco:
  nasconderlo farebbe sembrare completa un'attribuzione che non lo è.
- **Cache di un'ora sulle risposte di Cost Explorer** — si paga a chiamata (~$0.01) e il dato si
  aggiorna poche volte al giorno: senza cache ogni apertura della pagina rifaceva una chiamata **per
  account**. Le richieste concorrenti condividono la stessa promessa, e un errore non resta in cache
  (altrimenti un `AccessDenied` momentaneo diventava un'ora di pagina rotta).

### Fixed
- **Il nome del tag dei componenti era in minuscolo, e sarebbe stato muto** — in Cost Explorer le
  chiavi dei tag sono **case-sensitive** e sbagliare la maiuscola non dà errore: dà *tutto non
  taggato*. Il tag attivo da noi è `Component` (verificato con
  `aws ce list-cost-allocation-tags --status Active`). E se la risposta torna comunque tutta non
  taggata, ora la pagina lo **dice** — col nome del tag cercato e il comando per controllare — invece
  di mostrare una riga sola e far credere che quella sia l'attribuzione vera.
- **Le tasse finivano dentro il consumo per servizio** — nell'aggregazione ogni `RECORD_TYPE` che non
  fosse credito o rimborso veniva sommato al servizio, tasse incluse: il consumo risultava gonfiato e
  il netto sbagliato. Ora sono tre voci distinte — consumo a listino, tasse (addebitate **sopra**),
  crediti (registrazioni **negative**) — e il totale è la loro somma. Con le tasse a zero non si
  vedeva; restava un errore.

### Changed
- **Log ed eventi non coprono più il servizio che stai guardando** — erano due drawer che si aprivano
  SOPRA il pannello del servizio: il contesto («di chi sono questi log?») finiva sotto, e chiudendone
  uno riappariva l'altro. Ora c'è **una superficie sola per servizio**, larga come serve ai log
  (760px), con le schede *Panoramica · Log · Eventi*. Le icone in tabella e nelle card aprono il
  pannello direttamente sulla scheda giusta. Le schede si montano alla prima apertura, quindi la
  chiamata resta on-demand: aprire un servizio non scarica i suoi log. Con una scheda sola la barra
  non compare (non è una scelta: è decorazione).
- **Le schede appaiono solo dove hanno qualcosa da dire** — «Log» solo dove esiste un log group da
  leggere (lambda, ECS, ECS schedulato), «Eventi» solo dove AWS li racconta (non per un worker
  Cloudflare, che non sta in CloudTrail). Una scheda che si apre su «questo tipo non ha log» la
  clicchi una volta, poi non credi più al pannello.

### Removed
- **Il bottone «Costi» dal pannello del servizio** — portava alla pagina Costi **senza alcun filtro**,
  e quella pagina ragiona per servizio **AWS** (EC2, S3, Bedrock), non per servizio monitorato: da lì
  non esisteva modo di vedere quanto costa *quel* servizio. Per un worker Cloudflare portava perfino
  nel provider sbagliato. Un bottone che promette e non mantiene è peggio di un bottone che non c'è.
- **«Deploy» invece resta, ma ora mantiene**: apre la pagina Deploy **già filtrata** su quel servizio
  (`?service=…`, che la pagina legge all'avvio) e appare **solo** dove esiste davvero una build da
  mostrare — su un bucket o un cluster la pagina Deploy non avrebbe nulla da dire.

### Changed
- **Tutta la riga apre il servizio** — il bersaglio era il solo nome, alto 18px su una riga alta 32: su
  una tabella densa il bersaglio grande è metà del lavoro. Ora il clic vale su tutta la riga, senza
  rubare i gesti che vivono dentro di lei: link (endpoint, log, eventi, rimuovi), bottoni, freccia di
  espansione e l'intera colonna azioni restano loro. E se stai **selezionando del testo** il clic non
  apre niente: trascinare per copiare un nome finisce con un mouseup, che è un clic — aprire un
  pannello lì fa perdere la selezione appena fatta.
  Il nome del servizio è diventato un **controllo vero** (`role="button"`, raggiungibile col tab,
  Invio/Spazio, fuoco visibile): una `<tr>` non si mette a fuoco, quindi senza questo la tastiera
  avrebbe perso l'unico modo di aprire il pannello dalla tabella — che, a dirla tutta, non ce l'aveva
  nemmeno prima.

### Changed
- **Lo stato non è più solo un colore, e il perché si legge dove guardi** — in tabella la colonna
  «Stato» era larga 108px e su una riga sana conteneva **un pallino e nient'altro**: la colonna con
  meno informazione per pixel di tutta la vista, e — peggio — lo stato «su» codificato col **solo
  colore**, perché il badge col testo compare solo quando c'è un problema. Chi non distingue verde da
  rosso non aveva alcun segnale. Ora il glifo ha una **forma** diversa per stato (✓ su · ! degradato ·
  ✕ giù · ⊖ spento · ? sconosciuto) in 56px, e il badge con la **causa** si è spostato accanto al nome
  del servizio: leggerlo due colonne più a sinistra voleva dire tornare indietro con gli occhi.
- **Il riepilogo in cima è diventato il filtro** — «2 giù · 7 attenzione · 1 spento · 7 ok» erano
  numeri da guardare; ora ogni conteggio è un bottone che filtra, e usa il filtro «Stato» che **esiste
  già** nella barra invece di aggiungere un secondo meccanismo parallelo (due filtri per la stessa
  cosa si contraddicono e non si capisce quale stia agendo). I conteggi restano sempre quelli della
  **flotta intera**: se si restringessero alla selezione, dopo un clic su «giù» la striscia direbbe
  «2 giù» e nient'altro, cancellando la strada per tornare. Il numero grande dice invece cosa stai
  guardando ora — con un filtro attivo diventa `2/17`, così un filtro dimenticato non si traveste da
  flotta vuota. Bottoni veri: raggiungibili col tab, `aria-pressed`, anello di fuoco visibile.

### Fixed
- **Colonna «Latenza» vuota su servizi che una latenza ce l'avevano** — con le sonde accese il
  pannello *aveva* il numero (`risponde · HTTP 200 · 179ms` nella riga espansa) e nella colonna
  apposita mostrava `—`: dato raccolto e buttato via. Ora la colonna cade sulla misura della sonda
  quando il servizio non pubblica una metrica sua, **etichettandola** `sonda`, con la spiegazione nel
  tooltip: è il giro completo da fuori (rete + Cloudflare + servizio) e per costruzione è più grande
  della latenza che il servizio misura di sé. Mescolare le due tacendolo farebbe confrontare mele con
  arance («il backend è 10 volte più lento»). La metrica del servizio, quando c'è, vince: la sua
  parola vale più della nostra. L'ordinamento usa entrambe (stesso numero confrontabile) e chi non ha
  latenza resta in fondo in entrambi i versi, senza fingere uno zero.

### Fixed
- **«Risponde · HTTP 200» su un'app protetta da un login** — la sonda di liveness seguiva i redirect,
  quindi dietro Cloudflare Access leggeva `200` sulla **pagina di login** e dichiarava sano un servizio
  che poteva essere spento. Verificato sul vero: `GET dadaguard.example.com` → `302` →
  `example.cloudflareaccess.com/cdn-cgi/access/login/…` → `200`. Ora i redirect si **leggono** invece
  di seguirli: se portano a una porta di autenticazione nota (Access, Okta, Auth0, Google, Microsoft) lo
  stato è **sconosciuto** con la spiegazione — da fuori, in anonimo, non si può dire se l'app è sana, e
  dirlo è peggio che non saperlo. Un redirect interno (http→https, dominio canonico) resta «su»; uno
  verso un altro host dice quale. Per avere un verde vero serve un `healthUrl` che bypassi il login.

### Added
- **Le notifiche e le sonde si accendono davvero** — il notificatore Slack e il segnale #1 esistevano
  nel codice ma in cloud restavano inerti: mancavano i webhook nel task e la mappa `health:` in
  config. La ricetta Terraform ora accetta `slack_webhook_ssm_arn`, `slack_webhook_cron_ssm_arn` e
  `cloudflare_api_token_ssm_arn` (facoltativi: `null` = spento, e i `secrets` si aggiungono solo se
  l'ARN c'è — un `valueFrom` verso un parametro inesistente non fallisce il plan, fa fallire l'AVVIO
  del task), e `deploy/enable-notifications.sh` accende tutto su un'istanza già in esecuzione, in
  modo idempotente. Serve perché il workflow di deploy riusa la task definition **viva** cambiandone
  solo l'immagine: una revision registrata così sopravvive ai deploy successivi.
  Le sonde dichiarate coprono **solo** gli host verificati serviti da AWS — una richiesta marcata è
  stata ritrovata in `/ecs/acme-staging/{backend,frontend}`. Restano fuori i tre microservizi di
  staging (rispondono da Railway: `x-railway-*`) e `app.example.com` (Vercel: `x-vercel-id`): là un
  verde parlerebbe del vecchio hosting.
- **La sonda di liveness ora si può accendere sui servizi scoperti** — il segnale #1 richiede un
  `healthUrl`, ma un servizio trovato dall'auto-discovery non ha un posto dove dichiararlo: era l'unico
  check spento su tutto il pannello. Nuova mappa `health:` in config, con le stesse chiavi di `urls:`
  (`<nome>` o `<account>/<nome>`), che vale un URL intero o un **path** risolto su `urls:` — un
  `backend: /health` accende la sonda senza ridichiarare il servizio. Un path **senza** URL di base non
  sonda niente: i servizi scoperti espongono il DNS grezzo dell'ALB, che da fuori non risponde, e
  inventarci sopra un `/health` produrrebbe un rosso che non parla dell'applicazione. Un `healthUrl`
  scritto a mano vince sempre sulla mappa.
- **Notifiche Slack: due destinazioni, e una cosa che non si manda affatto** — se i cron avvisano già
  da sé quando crashano (da noi lo fa `acmecron`, col messaggio d'errore vero), ridirlo è duplicare, e
  due canali che dicono la stessa cosa insegnano a ignorarli entrambi. Ora i check dei cron espongono
  un **esito strutturato** (`missed` / `failed` / `ok`, non dedotto dal testo) e il notificatore lo usa
  per instradare: **«mai partito»** va nel canale dei cron (è il buco che nessuno può coprire
  dall'interno: schedule non applicato, target sbagliato, IAM, concorrenza a zero), **«caduto»** non si
  manda (`DADAGUARD_NOTIFY_CRON_FAILED=1` per riaccenderlo), **tutto il resto** — ECS a 0/N, endpoint,
  secret, drift, backup, certificati, sicurezza, Bedrock, Cloudflare — va nel webhook principale,
  perché oggi non ha voce da nessuna parte. Il **rientro** torna dove l'allarme è stato aperto.

### Added
- **Test di contratto sulle risposte AWS vere** — i test provavano la nostra logica su dati scritti da
  noi, e per questo non hanno trovato i tre guasti del 27/07: stavano tutti nell'**incontro** con AWS.
  `scripts/record-aws-fixtures.mjs` registra **una volta** le risposte vere (sola lettura,
  sanificate: id account, ARN, nomi di risorsa, identità e valori delle env var diventano segnaposto
  stabili — resta la *forma*), e `test/contract.test.js` le rigioca senza rete né credenziali. Le tre
  forme che ci sono costate la giornata sono ora tre test: la pagina di `FilterLogEvents` **vuota con
  un `nextToken`** (il cron fallito mostrato verde), il `ScheduleExpressionTimezone: Europe/Rome` (i
  cron sani dati per fermi) e il tag immagine con lo sha di 40 cifre. Ogni fixture registra anche **la
  richiesta** con cui è stata ottenuta: una risposta senza la sua domanda non è un contratto — è così
  che si è scoperto che i timestamp di `GetMetricData` sono inizi di secchio, non istanti di
  esecuzione. Un test separato **vigila sulla sanificazione** delle fixture, perché il repo è pubblico
  e una regola scritta una volta si dimentica.

### Added
- **Notifiche Slack: da dashboard a watchdog** — Dadaguard non aspetta più che qualcuno apra la pagina.
  Con `DADAGUARD_SLACK_WEBHOOK` configurato il server guarda la flotta a intervalli e scrive su Slack
  **quando qualcosa attraversa il confine problema/non-problema**: `🔴` quando va giù o si degrada,
  `🟢` quando rientra, col segnale colpevole, il suo testo e il link alla dashboard. È la differenza
  che si è vista oggi: il cron di produzione fallito all'01:01 l'abbiamo scoperto alle 14:30 guardando
  una card. Le tre regole che rendono una notifica sopportabile sono nel codice e nei test: **al primo
  giro prende solo nota** (su Fargate il filesystem è effimero, e un rilascio non deve rovesciare in
  chat lo stato del mondo), **debounce** di N letture consecutive (un throttle CloudWatch di trenta
  secondi non sveglia nessuno), **un messaggio per transizione, non per stato**. `up → idle` non è un
  guasto e `→ sconosciuto` è un problema del controllo, non del servizio: nessuno dei due parla.
  `<!channel>` solo sui guasti in produzione. Se Slack è irraggiungibile lo stato non viene salvato e
  al giro dopo la transizione si riprova. Senza webhook il watcher non parte e non fa una sola
  chiamata AWS.

### Added
- **Colonna Latenza ordinabile** — «chi è il più lento?» è la domanda naturale di una tabella e non si
  poteva fare: solo le Lambda esponevano un numero (`p95Ms`), Bedrock/SageMaker no, e ordinare le
  stringhe mostrate metterebbe «~4m 30s» prima di «~51s». Ora la metrica di latenza porta il suo
  valore in millisecondi (`ms`) e la colonna ordina su quello, primo clic = i più lenti in cima; chi
  non ha latenza resta in fondo in entrambi i versi invece di fingere di essere a zero.

### Fixed
- **Lo stato «ok» non è più solo un colore** — sulle righe e sulle card sane il tag («OK») è nascosto
  di proposito, quindi restava un pallino verde e nulla più: per chi usa uno screen reader, o non
  distingue verde da rosso, l'informazione non c'era. Ora il pallino ha un nome accessibile
  (`role="img"` + `aria-label`, visibile anche al puntatore), e il pallino dell'ambiente — che è
  decorazione, l'etichetta è accanto — è marcato come tale invece di annunciarsi senza nome.
- **«1 errori»** — l'etichetta di una metrica che accompagna un conteggio ora concorda col numero
  («1 errore», «0 errori», «2 esecuzioni»), sia nella frase della tabella sia nelle tile delle card.
  L'interpolatore del server ha imparato la forma plurale `{n#singolare#plurale}` che il client aveva
  già, e in entrambi la forma si risolve **anche senza il conteggio** (prima un chiamante distratto
  avrebbe stampato in pagina il segnaposto grezzo).
- **Il deploy diventa verde solo quando il servizio serve traffico** — `update-service` ritorna appena
  ECS accetta la richiesta, non quando i task nuovi rispondono: il workflow risultava riuscito mentre
  l'app serviva ancora il codice precedente (visto: due minuti di bundle vecchio dopo un merge
  «riuscito»). Ora attende `services-stable` e, se il rollout non converge entro il timeout,
  **fallisce** stampando stato del rollout ed eventi del servizio.

### Changed
- **CHANGELOG per versione** — le voci stavano tutte sotto `[Unreleased]` mentre 0.4.45→0.4.55 erano
  già uscite: ora ognuna sta sotto la versione che l'ha spedita (ricostruite dai tag), così il
  changelog dice cosa c'è in ciò che gira.

## [0.4.55] — 2026-07-27

### Changed
- **Tabella più leggibile** — la struttura teneva, la lettura no: su una riga larga 1500px l'occhio
  perdeva la riga a metà strada. Ora **righe alternate** e un **separatore verticale** tra il blocco
  «chi» (stato · servizio · ambiente) e il blocco «come va» (esecuzione · latenza · build), che dà un
  punto di riferimento a metà. **Altezza di riga costante**: l'andamento della latenza sta accanto al
  numero invece che sotto, e le cifre sono a larghezza fissa (`tabular-nums`) così le latenze si
  incolonnano e le confronti a occhio. Una **colonna in meno** (Tipo, che era già un filtro nella
  barra in cima, è scesa nella riga espansa) e l'ordine rifatto: dopo il nome viene ciò che conta —
  esecuzione e latenza — con la build in coda, che è provenienza, non urgenza. La colonna Esecuzione
  non ripete più la p95 che la colonna Latenza dice già: quando ci sono metriche la cella le compone
  (numero + etichetta muta), mettendo l'etichetta prima quando il valore è descrittivo
  («motore aurora-postgresql») e dopo quando è un numero («3/3 istanze»).

## [0.4.54] — 2026-07-27

### Added
- **Vista tabella della flotta (predefinita)** — una riga per servizio invece di una card: con 48
  servizi le card sono un muro, e nessuna rifinitura le salva. Colonne fisse **Stato · Servizio ·
  Ambiente · Tipo · Build · Esecuzione · Latenza**, ordinabili e filtrabili (il pattern delle service
  list di Datadog/Sentry/ArgoCD); i segnali secondari (raggiungibilità, secret, sicurezza, allarmi,
  backup, Terraform) nella **riga espansa**, il dettaglio completo nel drawer, le azioni che si
  accendono sulla riga sotto il puntatore. La latenza ha una colonna sua, così il suo andamento
  eredita l'etichetta dall'intestazione. Nomi duplicati tra account (`backend` esiste in staging e in
  produzione) gestiti con chiave account+nome. Le **card restano** un clic a lato: l'interruttore in
  cima ricorda la scelta. In una schermata da 25 righe si vede tre volte quello che si vedeva prima.

## [0.4.53] — 2026-07-27

### Fixed
- **Il check dei cron ECS non dipende da un permesso in più** — il rilevamento del fallimento (0.4.52)
  usava `logs:DescribeLogStreams`, che il ruolo read-only cross-account non ha: il check passava da un
  verde sbagliato a «accesso negato». Onesto, ma cieco. Ora dove quel permesso manca si torna sul log
  group intero **inseguendo le pagine** invece di fidarsi della prima; esaurito il budget di pagine il
  check dice «non trovato», mai «fallito». Un errore che non è «accesso negato» (throttling, rete) non
  viene mascherato dal fallback: si propaga.

## [0.4.52] — 2026-07-27

### Fixed
- **Un cron FALLITO veniva mostrato verde** (cron su ECS RunTask) — l'errore si cercava su tutto il log
  group con `FilterLogEvents(limit: 1)`, ma quell'API distribuisce uno scan budget tra gli stream e può
  restituire una pagina **vuota** con un `nextToken` pur essendoci i match: con `limit: 1` succede
  sistematicamente. Il check leggeva la pagina vuota come «nessun errore». In produzione
  `refresh-bi-mvs` risultava «gira come da schedule» con **tre traceback** nell'ultima esecuzione, e lo
  stesso meccanismo faceva oscillare la card tra FALLITA e ok senza che i dati cambiassero. Ora la
  domanda è quella che la card dichiara — «com'è andata l'**ultima** esecuzione?»: su RunTask ogni
  esecuzione ha il suo log stream, quindi si prende lo stream più recente e si cerca l'errore **dentro
  quello**. Deterministico.

## [0.4.51] — 2026-07-27

### Fixed
- **Fuso dello schedule ignorato** — gli schedule di EventBridge Scheduler possono dichiarare un
  `ScheduleExpressionTimezone` (i cron la nostra flotta usano `Europe/Rome`) e Dadaguard lo scartava, leggendo
  `cron(0 17 ? * MON-FRI *)` come 17:00 **UTC** invece che locali: due ore di scarto in estate, una in
  inverno. Abbastanza per cercare l'esecuzione nella finestra sbagliata e dare per fermo un cron che
  aveva girato regolarmente — ed è il motivo per cui i due `scrape-volume-monitor` restavano rossi
  anche dopo aver corretto la finestra. Ora l'espressione è valutata nel suo fuso (via `Intl`, quindi
  l'ora legale è gestita per costruzione); fuso assente → UTC come prima, fuso inesistente → UTC
  invece di un errore.

## [0.4.50] — 2026-07-27

### Fixed
- **Falso «GIÙ» sui cron che non girano ogni giorno** — il dead man's switch deduceva una cadenza
  costante (finestra = cadenza × 1.2), così un `cron(0 17 ? * MON-FRI *)` guardato di lunedì mattina
  risultava fermo: l'ultima esecuzione attesa era **venerdì**, 67 ore prima, fuori da qualunque
  finestra «giornaliera». Due ambienti diventavano rossi nello stesso istante — l'indizio che era il
  controllo, non i cron. Ora la finestra arriva dall'**espressione vera** (fino all'ultimo fire
  atteso, più una grazia) e come riferimento si prende l'ultimo fire più vecchio della grazia, così
  nemmeno i due minuti dopo uno scatto danno un falso rosso (le metriche CloudWatch si pubblicano con
  1-3 minuti di ritardo). Il messaggio dice **quando** avrebbe dovuto girare invece della finestra
  cieca. `rate(...)` e caratteri non gestiti (L/W/#) restano sull'euristica precedente.

## [0.4.49] — 2026-07-27

### Fixed
- **La finestra anche sulle lambda on-demand** — i numeri (e quindi gli andamenti) delle lambda
  on-demand non dicevano su che periodo erano calcolati: la KPI row non mostrava la finestra e il
  tooltip del grafico usciva come «chiamate · min 2 · max 16», senza i `60m`. Le cron la avevano già.

## [0.4.48] — 2026-07-27

### Fixed
- **Mini-grafici illeggibili nelle card** — la linea stava **sciolta** sotto la riga dei numeri, subito
  dopo «latenza ~6.3s», ma disegnava le **invocazioni**: si leggeva come l'andamento della latenza,
  che era un'altra cosa. E la scala era min-max, quindi un p95 che oscillava del 3% riempiva tutta
  l'altezza e sembrava un problema. Ora ogni andamento sta **dentro la stat tile della sua metrica**
  (è la label della tile a dire cosa disegna: `latenza`, `chiamate`, `richieste`), la scala parte da
  **zero** (una variazione piccola sembra piccola) e il tooltip riporta min/max/ultimo **nell'unità
  della metrica** (`min 2.1s · max 6.3s`, non `6300`). Si disegna solo quando c'è un andamento da
  vedere: servono ≥3 punti e almeno il 10% di escursione, altrimenti niente grafico — via le linee
  piatte e la «punta» isolata della cron giornaliera (una run nella finestra non è un andamento).
  I Worker Cloudflare passano alle stesse stat tile (richieste · errori · CPU p99) invece della frase.

## [0.4.47] — 2026-07-27

### Fixed
- **Riga Build: valori grezzi che sfondavano la card** — chi tagga le immagini ECS con lo sha del
  commit vedeva 40 cifre esadecimali senza spazi (`:0e89c2198d288ec9…`): niente su cui andare a capo,
  quindi il testo usciva dal bordo e finiva sopra la card accanto. Il tag ora è **nudo** (via il `:`
  iniziale, che si leggeva come un errore di sintassi) e in card è **accorciato a 8 cifre**, con il
  valore intero nel tooltip della riga; il confronto con la versione attesa resta sul tag completo.
  Quel `:` rompeva anche il confronto (`:v2` ≠ `v2` → mismatch inventato su chi dichiara
  `expectedVersion`). Chi ha deployato perde il dominio email
  (`81815192+gverdi23x@users.noreply.github.com` → `gverdi23x`): erano tre righe per card. E la card
  ora regge qualunque stringa lunga senza sfondare (`overflow-wrap`), non solo i casi noti.

- **Artefatti nelle card** — sparkline di una serie piatta (disegnava un filetto orizzontale che
  sembrava un bordo finito lì per sbaglio), KPI tile per un singolo numero (due righe per dire
  «1/1 task attivi») e ID grezzo del modello Bedrock nel sottotitolo (due righe già nel tooltip del
  nome). I servizi **inattivi** (modelli Bedrock mai invocati) scendono sotto quelli sani: non sono
  un problema e non devono occupare la prima riga della dashboard.

## [0.4.46] — 2026-07-27

### Fixed
- **La testa comune del nome non compattava sui nomi veri** — la soglia perché un prefisso diventi
  «famiglia» era metà del gruppo: sull'account Staging reale (21 servizi non Bedrock) `acme-staging-`
  copre 12 nomi e `acme-staging-cron-` 9, entrambi sotto 13 → nessuna compattazione. Ora la soglia è
  un terzo del gruppo e i Bedrock, che hanno il loro nome parlante, escono dal conteggio invece di
  alzare l'asticella per tutti.

## [0.4.45] — 2026-07-27

### Changed
- **Card dei servizi ridisegnate** — con 25 servizi a schermo (flotte di cron) la card andava in
  crisi: nomi lunghi a capo su 4 righe perché il titolo era strozzato dai badge, un segnale sparso su
  3-4 righe, etichette disallineate da card a card e buchi a zig-zag tra le colonne. Ora: il nome sta
  su una riga (testa comune del gruppo — `acme-staging-cron-` — piccola e muta, coda in evidenza,
  niente troncature), **un segnale = una riga** con le etichette incolonnate a larghezza fissa,
  cadenza dei cron in parole nell'header (`ogni 1g` invece di `1440m`), tag di stato solo quando c'è
  qualcosa da dire (via l'«OK» verde su ogni card sana), azioni discrete che si accendono sull'hover,
  tooltip di spiegazione sull'etichetta invece di un `?` per riga, e card della stessa riga alte
  uguali. Le cron **spente di proposito** scendono in fondo al gruppo, sotto i servizi sani.

## [0.4.40] — 2026-07-24

### Added
- **Vista Deploy: «chi ha deployato»** — ogni build mostra chi l'ha lanciata (autore del commit), nella
  lista e nel drawer di dettaglio. Il dato arriva dalla variabile CodeBuild esportata `DEPLOYER` (via
  `BatchGetBuilds`, nessun permesso IAM aggiuntivo); assente sui build che non la esportano → colonna vuota.
## [0.4.1] — 2026-07-06

### Changed
- **Automated releases** — publishing now happens on push to `main`, in line with the rest of the OSS
  family. `release.yml` compares `package.json` against the versions live on Docker Hub: when the
  local version is ahead it builds and pushes the image to GHCR + Docker Hub and cuts the git tag +
  GitHub Release — no manual `git tag` needed. Pushing shipped code (server, frontend sources, deps)
  without bumping **auto patch-bumps** and publishes; changes that don't ship (docs, tests, CI) never
  trigger a release. Pushing a `v*` tag still works as the explicit path.

## [0.4.0] — 2026-07-06

### Added
- **Access-aware header** — the header now hides the pages the assumed role can't reach (e.g. **Costs**
  when the role lacks Cost Explorer). Access is resolved with `iam:SimulatePrincipalPolicy` (free,
  read-only): AWS evaluates the effective policy, so wildcards, explicit denies and permission
  boundaries are all honored — no parsing IAM documents by hand. `/api/selfcheck` reuses its STS
  identity to report a per-surface `surfaces` map (`allowed`/`denied`/`unknown`), aggregated across
  accounts: a page is hidden only when denied in **every** account, and shown on any allow or when
  undeterminable (safe default — never an empty header). Gated surfaces: **Costs**
  (`ce:GetCostAndUsage`), **Waste** (`ec2:DescribeVolumes`), **Quotas** (`servicequotas:ListServiceQuotas`),
  **IAM** (`iam:ListPolicies`); Dashboard, Security and Topology stay visible (composite, degrade
  gracefully). Results are cached per principal (2 min TTL, `DADAGUARD_ACCESS_TTL_MS`) while the STS
  liveness probe stays live. Optional new read-only permission `iam:SimulatePrincipalPolicy`: without
  it the header shows everything as before (no regression).

## [0.3.0] — 2026-07-02

### Added
- **Security page** — a new **Security** page: security & governance findings aggregated in one list,
  filterable by category and sorted by severity. Categories: **public surface** (SGs open to
  `0.0.0.0/0` on sensitive ports, RDS `publicly accessible`, internet-facing ALBs, S3 without a
  complete Public Access Block), **expiring** (ACM certs within 30 days), **IAM hygiene** (policies
  with `Action`/`Resource` `"*"`, IAM users without MFA, access keys not rotated in 90+ days), and
  **stale secrets** (Secrets Manager not rotated in 90+ days — metadata only, never the value).
  Read-only, best-effort. New read-only permissions: `acm:ListCertificates`/`DescribeCertificate`,
  `iam:ListUsers`/`ListAccessKeys`/`ListMFADevices`, `secretsmanager:ListSecrets`. Relevant findings
  **link into the IAM page**: a too-broad policy → its "by policy" view; an exposed resource or a stale
  secret → the "by resource" view ("who can reach it").
- **IAM explorer** — a new **IAM** page with up to three lenses, each shown only when it applies to the
  account (no empty tabs): "by policy" appears only if there are customer-managed policies, "SSO access"
  only if an Identity Center instance exists. **By policy**: pick a customer-managed policy
  and see who uses it (roles/users/groups) and what it grants (actions by service + resource ARNs).
  **By resource**: pick a service and see who can reach it — unified across **both** IAM policies
  (roles/services) *and* SSO permission sets (people/groups via their inline policy), so "who can reach
  the prod DB?" is answered no matter how access is granted. **SSO access**: the *real* human access via Identity Center —
  permission set → people/groups → account (with SSO there are no IAM users/groups to look at, so the
  first two lenses show empty user/group columns; this one shows how access actually works — groups are expanded to their members, so you see who's actually inside). Read-only,
  no secret values are ever read. New read-only permissions: `iam:ListPolicies`/`ListEntitiesForPolicy`,
  and — for the SSO lens, on the account hosting Identity Center — `sso:List*`/`DescribePermissionSet`
  + `identitystore:DescribeUser`/`DescribeGroup`/`ListGroupMemberships`.
- **Topology, upgraded** — the dependency view is now **its own page**, auto-laid-out with dagre, and
  infers far more than before. `env` references are read from **ECS task definitions** too (not only
  Lambda) — so an ECS/Fargate stack finally shows its wiring; plus new sources: **Step Functions**
  (resources a state machine orchestrates → `flow` edges), **Application Load Balancers** (the ECS/EC2
  services behind each target group → `lb` edges), and **IAM role policies** (the resources a service's
  role can reach → `iam` edges — the strongest signal when connection strings live in Secrets Manager,
  so the DB/queues stop looking isolated; reuses the `iam:*` read grants the security check already
  needs). Demo mode now ships a fully-wired sample graph, so the feature is visible with no AWS
  connection. New read-only permission: `states:DescribeStateMachine` (the Terraform role modules
  already granted it; only the JSON policy example was missing it).
- **Multi-page navigation** — Dadaguard is no longer one page with pop-out panels: Dashboard, Costs,
  Waste, Topology and Quotas are now real pages with their own URLs (react-router; deep links and the
  browser Back button work). The filter bar lives **on every page** and its state persists as you move
  between them — Dashboard and Topology get the full bar, the per-account pages (Costs/Waste/Quotas)
  show just Account + Region. Drift, Discover and Meta-health stay as pop-up panels opened from the header.
- **Log window selector** — the recent-logs drawer now offers 1h / 6h / 24h (was fixed at 1h); the
  backend already accepted `?minutes=`. The snapshot cap (~100 lines per call) still applies.
- **Cost month selector** — the Costs drawer can pick the reference month (last 12 months), not just
  the current MTD; the backend takes `?month=YYYY-MM` (defaults to the current month).
- **Cron auto-detection** — discovered Lambdas get their schedule inferred from EventBridge Rules, so
  cron functions are recognised as such: the card shows a ⏰ cadence badge and the **dead-man switch**
  fires when a cron misses its expected window (instead of showing it as idle). New read-only
  permissions: `events:ListRules`, `events:ListTargetsByRule`.
- **Rich, global filters** — the dashboard bar now filters by name search, account, type, status
  (multi), region, cron/on-demand, and Terraform-managed, plus a "problems only" toggle and a clear
  button. Filters apply **everywhere**: cards, Topology (its duplicate account selector is gone), and
  the aggregate drawers (Costs/Waste/Quotas/Meta-health) narrow to the accounts still visible.
- **Filter presets** — save, recall and delete named filter combinations (localStorage).
- **Compact filter bar + decluttered topology** — the filter bar is one compact icon row; the Topology
  dependency view graphs only connected services (auto-laid out top-down with dagre, orthogonal
  `smoothstep` edges — no more overlapping nodes or crossing curves) and lists the isolated ones
  (e.g. crons) in a side panel.
- **Discovered services fully wired** — logs/events/topology now work for auto-discovered services too
  (were 404 / edge-less); a shared 60s-cached resolved list also curbs AWS "Rate exceeded" throttling.
- **Amazon Bedrock** — new service type: per-model usage from CloudWatch (invocations, client/server
  errors, throttling, latency). Auto-discovered from the models you've actually invoked (CloudWatch
  `ListMetrics`), or declared with `aws: { type: bedrock, model: <modelId> }`.
- **More service types** — OpenSearch (cluster status + nodes), SES (send volume, bounce/complaint
  rate), SageMaker (endpoint invocations/errors/latency) — all via CloudWatch and auto-discovered.
- **Calmer cards** — metadata (build sha, timestamps) is dimmed so the eye lands on status first;
  the Terraform-drift row is now the Terraform logo colored by state (green/red/yellow), no text;
  long execution latencies are humanized (`p95 245759ms` → `p95 4m 6s`, near-timeout `(300s)` → `(5m)`).
- **Truer Lambda states** — a function/cron that fails **100% of its invocations** is now **down**
  (was only "warning"); the cron dead-man window has a **10-min floor** so high-frequency crons (1m/5m)
  don't false-alarm on CloudWatch metric-publication lag; the on-demand idle threshold is **60 min**
  (was 15, too aggressive).
- **Throttling resilience** — several layers so busy dashboards stop hitting `TooManyRequests`:
  CloudWatch `GetMetricData` is **batched** (one call per credentials+window, ≤500 metrics, instead of
  one per service); AWS clients **share one credential provider per account** (a single STS AssumeRole
  instead of one per client); adaptive retry (client-side rate limiting under 429); and a 5-min
  resolved-services cache, plus a shared cache + single-flight for Lambda `GetFunctionConfiguration`
  (build/drift/runtime read the same function's config in one refresh → one control-plane call instead
  of three, and repeat refreshes reuse it for a TTL — the main reason a cron fleet stopped hitting 429).
  Tunables: `DADAGUARD_AWS_MAX_ATTEMPTS`, `DADAGUARD_DISCOVERY_TTL_MS`, `DADAGUARD_CONCURRENCY`, `DADAGUARD_LAMBDA_CFG_TTL_MS`.
  And when a burst still exhausts the retries, the build field shows a clean *"AWS rate limit — retry on
  refresh"* instead of the raw `TooManyRequestsException: HTTP 429` SDK exception.
- **Terraform badge** — the "Terraform-compliant" row is now a green/red badge, readable at a glance.

### Changed
- **Auto-discovery merges with the watchlist, on by default** — discovered services are now added to
  those declared in `services.yaml` (declared ones win and keep their overrides), instead of running
  only when the watchlist is empty. Works in cloud too. Opt out with `DADAGUARD_DISCOVER=0`.

### Fixed
- **Missing server-side translations** — Bedrock, SageMaker, SES and OpenSearch runtime summaries
  rendered raw i18n keys (e.g. `bedrock.invocations`) because those strings lived only in the web
  dictionary, never in the server one. Added all it/en strings; a new test fails if any `namespace.key`
  used in a runtime/check is absent from the server dictionary, so a new provider can't ship untranslated.
- **Clean AWS error messages** — throttling, access-denied, not-found, expired-token and timeout errors
  now show a readable, localized message in cards/drawers instead of the raw SDK exception. A shared
  `cleanAwsReason()` covers every check and endpoint (runtime, backups, version, drift, secrets, logs,
  quotas, IAM, self-check, events, changes, waste, costs, liveness); Lambda alias errors distinguish
  "alias missing" from a real AWS error.
- **Humanized numbers** — latency reads `4m 6s`/`450ms` (shared `fmtMs`) and invocation/item counts are
  compacted with `fmtCount`, across Bedrock/SageMaker/SES/DynamoDB and the client-side latency chip.
- **Plural forms** — the web i18n gained a `{n#singular#plural}` form; fixed "1 servizi", "1 volumi",
  "1 risorse" and friends in the status summary, Waste, Discover and Dashboard.
- **Fully-translated strings** — the Topology "down" edge label and the Waste "/month" suffix were
  hardcoded Italian (stayed Italian in English mode); now translated. Waste also gets an empty state.
- **Redacted drift output** — the full `terragrunt plan` shown in the drift drawer masks attribute
  string values: `key = (redacted)`, both sides of a `->` diff, **list/set elements**, and **heredoc
  bodies** (`user_data`, inline policies) — the places secrets most often hide — so a non-`sensitive`
  value can't leak. Redaction runs before the size cap, so truncation can't expose a fragment either.
- **Post-audit polish** — API Gateway request count is compacted (`137k`), the "no account" label is
  translated (was hardcoded Italian, stayed IT in English), and dead/duplicate i18n keys left by the
  error/format refactor were removed (server `version.throttled`/`drift.throttled`, 17 web summary keys
  that duplicated the server ones and had already drifted).
- **Localized AWS errors on every route** — error messages on the on-demand routes (waste, costs, quotas,
  logs, events, meta-health, IAM policies) are now localized too: the frontend sends `?lang=` and each
  endpoint threads `t` down to `cleanAwsReason`. Before, only `/api/status` was localized and these fell
  back to English.
- **Robustness polish** — formatters guard against non-finite input (return `—`); the last fixed plurals
  (`iam.attachments`, `logs.hidden`) use the plural form; Quotas numbers get thousands separators; SQS/S3
  no longer mislabel throttle/access-denied as "not found" (they rethrow so `cleanAwsReason` handles it);
  removed 7 dead web i18n keys; the i18n test now scans the whole server (not just runtime/checks).

## [0.2.0] — 2026-06-30

Adoption, trust and scale — the jump from "deep tool" to "the dashboard a DevOps reaches for".

### Added
- **Zero-config auto-discovery** — starts with no `services.yaml`: discovers what's running in each
  account (read-only, in memory). `services.yaml` becomes an override to pin watchlist/versions/accounts.
- **Demo mode** (`DADAGUARD_DEMO=1`) — a fake 12-service fleet covering every state, zero AWS. Try it,
  record a demo, or evaluate the UI without credentials.
- **AWS Organizations + multi-region** — an `org` block enumerates members (`organizations:ListAccounts`)
  and assumes the read-only role in each; auto-discovery sweeps every member × region.
- **Recent changes (CloudTrail)** — write API calls on a resource (who/what/when + errorCode): the cause
  behind a service turning yellow/red, alongside operational events.
- **Account reachability (meta-health)** — an STS probe per account + a header indicator; broken plumbing
  (expired creds, wrong ExternalId) no longer hides as a falsely "unknown" signal.
- **AWS console deep-links** — one click from any card to the exact resource (17 types).
- **Expected-version provenance** — `expectedVersionUrl` resolves the expected version from a dynamic
  source of truth; the UI always shows where "expected" came from.
- **Brand** — a dog mascot logo + favicon, and a demo video/GIF in the README (rendered by demowright).

### Changed
- **Deploy-aware grace for ECS** — no false reds during rollouts: a running<desired count during a
  deployment reads as "rollout in progress", not a fault (`DADAGUARD_DEPLOY_GRACE_SECONDS`, default 120).

### Read-only role
- New permissions: **`cloudtrail:LookupEvents`** (recent changes) and **`organizations:ListAccounts`**
  (org mode only). Re-apply the role to enable them.

## [0.1.0] — 2026-06-30

First public release. A local-first, **read-only**, **no-LLM** watchdog that answers
*"is my stack up **and coherent**?"* by correlating AWS + secrets (SSM/Doppler) + Terraform.

### Signals
- **Reachable** — liveness + latency of an HTTP endpoint.
- **Build / deploy** — what runs and since when, zero-config: image tag + deploy time (ECS),
  version + last-modified (Lambda), AMI + launch time (EC2). Compares to `expectedVersion` when set.
- **Runtime** — real desired-vs-running for ECS · ASG · Lambda (with cron dead-man switch) · RDS ·
  ALB · EC2 · **SQS** (queue depth) · **DynamoDB** · **ElastiCache**.
- **Terraform** — lightweight drift (state ↔ AWS) and full `terragrunt plan` on demand, which now
  distinguishes *in-sync* / *to-apply* / *real drift*; plus resources not managed by Terraform.
- **Secrets** — present in SSM/Doppler (by name only, never values); missing-between-environments.
- **Security** — open security groups (`0.0.0.0/0`) and IAM wildcard policies (opt-in per service).
- **Costs & waste** — real MTD spend (usage vs credits) and list-price waste (idle EIP/NAT/EBS).
- **Topology** — dependencies inferred from AWS (Lambda env, event sources, security groups) and a
  network map (VPC → subnet → service, with egress), both with a per-account filter.

### Interfaces
- Web dashboard (React + Ant Design), **it/en** UI with per-mode default language.
- **CLI/CI** — `npm run check` with exit codes to gate pipelines (`--json`, `--service`, `--fail-on`).
- **`/metrics`** (Prometheus) + **`/healthz`** — let Grafana/Alertmanager do dashboards, alerting and
  history without Dadaguard becoming a stateful service.

### Deploy
- `docker compose up` for one-command self-host; published image on GHCR.
- Cross-account read-only via AssumeRole + ExternalId; least-privilege role example (Terraform + JSON).
- `npm run config:push` to publish the watchlist to a cloud instance (SSM + redeploy).

### Principles
Read-only on the infra · no LLM · fetch-on-load, zero storage · secrets by name only.
