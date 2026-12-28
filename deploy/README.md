# Fase Cloud — deploy self-hostato

Dadaguard nasce local-first, ma la stessa immagine gira in cloud per un team.
Resta **read-only** (non tocca mai l'infra — quella si cambia solo via Terraform) e
**senza LLM** (100% deterministico). In cloud cambia solo *come si autentica ad AWS*:
niente profili SSO, ma un **task role** che assume un ruolo read-only in ogni account.

```
                          ┌──────────────────────────┐
   browser (team) ──TLS──▶│  Cloudflare Access (ZT)  │  SSO, niente porte pubbliche
                          └────────────┬─────────────┘
                                       │  Tunnel (cloudflared)
                          ┌────────────▼─────────────┐
                          │  Dadaguard — ECS Fargate │  container unico:
                          │  Express → dist/ + /api  │  zero storage, fetch-on-load
                          └────────────┬─────────────┘
                                       │  task role
                                       │  sts:AssumeRole  (+ ExternalId)
              ┌────────────────────────┼────────────────────────┐
              ▼                        ▼                         ▼
     ┌─────────────────┐      ┌─────────────────┐       ┌─────────────────┐
     │ account staging │      │  account prod   │       │  account N ...  │
     │ dadaguard-      │      │ dadaguard-      │       │ dadaguard-      │
     │  readonly role  │      │  readonly role  │       │  readonly role  │
     └─────────────────┘      └─────────────────┘       └─────────────────┘
```

## Modello di sicurezza

- **Read-only by design** — il ruolo assunto ha solo `Describe*`/`Get*`/`List*`.
  Dadaguard non può mutare nulla: nessuna API di scrittura nella policy.
- **ExternalId** — contro il *confused-deputy*: chi indovina il `roleArn` non può
  assumerlo senza la stringa condivisa (in `services.yaml` e nella trust policy).
- **Secret per NOME, mai valore** — la policy concede `ssm:GetParametersByPath` ma
  **non** `kms:Decrypt`: Dadaguard legge i nomi dei parametri, mai i valori in chiaro.
- **Niente chiavi custodite** — il task role è dell'account host; assume i ruoli
  cross-account con credenziali temporanee (STS).
- **Niente porte pubbliche** — Cloudflare Tunnel + Access: l'app non è esposta su
  Internet, l'accesso passa dall'SSO del team.

## Step

1. **In ogni account target** crea il ruolo `dadaguard-readonly`
   (vedi [`dadaguard-readonly-role.example.tf`](dadaguard-readonly-role.example.tf)),
   con trust verso il task role host + `ExternalId`.
2. **Nell'account host** deploya il container su ECS Fargate. La ricetta Terraform
   pronta è in [`terraform/`](terraform/) (servizio + ruoli + SG + Tunnel sidecar):
   `cp terraform.tfvars.example terraform.tfvars` → `terraform apply`. Il task role
   deve poter fare `sts:AssumeRole` sui `dadaguard-readonly` di ogni account (la
   ricetta lo configura da `readonly_role_arns`).
3. **Config via env** — in cloud Dadaguard legge `DADAGUARD_CONFIG` (lo YAML di
   `services.yaml`, iniettato da un SSM SecureString): niente file/storage. Per ogni
   account usa `roleArn` + `externalId` invece di `profile` (vedi `services.example.yaml`).
   In cloud il config si versiona in SSM/TF, non si edita dalla dashboard.
4. **Cloudflare**: sidecar `cloudflared` (Tunnel) + un'Access application che
   limita l'ingresso al team. Guida passo-passo (tunnel, route, Access, gotcha):
   [`CLOUDFLARE_ZERO_TRUST.md`](CLOUDFLARE_ZERO_TRUST.md). Lì c'è anche come riservare costi e accessi ad alcune persone.
5. **Notifiche Slack** (facoltative): due webhook in SSM SecureString, iniettati come
   `DADAGUARD_SLACK_WEBHOOK` (tutto) e `DADAGUARD_SLACK_WEBHOOK_CRON` (solo i cron **mai
   partiti**: un cron che *crasha* lo racconta già da sé, con più dettaglio). Senza webhook il
   notificatore è **inerte**: nessun messaggio, nessun errore.
   Scegli il canale degli **allarmi**, non quello dei rilasci: «un servizio è giù» in un registro di
   deploy si legge come una riga di cronaca e si perde. Da noi: `#tech-devops-alert` (dove vivono
   già gli allarmi PostHog) e `#tech-devops-cron`.
6. **Sonde HTTP** (facoltative): la mappa `health:` in config accende il segnale #1 sui servizi
   scoperti. Vale un URL intero o un path risolto su `urls:`. Dichiara solo host che servono
   **davvero** il servizio che stai guardando: durante una migrazione un hostname può rispondere
   ancora dal vecchio hosting, e un verde su quello è peggio di nessun segnale.

Per passare dall'elenco a mano degli account alla **scoperta via AWS Organizations** (punto 1 del
blocco `org` in `services.example.yaml`) su un'istanza già in esecuzione:
[`enable-org-discovery.sh`](enable-org-discovery.sh) — crea il ruolo read-only nell'account mancante
(con guardrail sul plan), aggiunge il blocco `org` alla config in SSM salvandone una copia, riavvia e
mostra quali account vede dopo. Idempotente e reversibile.

Su un'istanza già in esecuzione, i punti 5 e 6 si accendono con
[`enable-notifications.sh`](enable-notifications.sh) (idempotente: copia i webhook, allarga la
policy del ruolo di esecuzione, aggiunge la mappa `health:`, registra una revision del task e
attende che sia stabile). Serve perché il workflow di deploy riusa la task definition **viva**
cambiandone solo l'immagine: una revision registrata così sopravvive ai deploy successivi.

## Build & run locale del container

```bash
docker build -t dadaguard .
docker run -p 3001:3001 -v "$PWD/services.yaml:/app/services.yaml:ro" dadaguard
# → http://localhost:3001  (frontend + API sulla stessa porta)
```

In locale puoi ancora montare `~/.aws` e usare `profile`; in cloud usa `roleArn`.
