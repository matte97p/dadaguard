// I campi di `aws` che IDENTIFICANO una risorsa: nome, ARN o id con cui la si chiama.
//
// È un elenco e non «tutti i campi stringa» perché in `aws` c'è anche altro: la cadenza di un cron, il suo
// fuso, lo stato dello schedule. Presi come identificativi, uno schedule acceso (`ENABLED`) rendeva quel
// cron la dipendenza di chiunque avesse la parola «enabled» in una variabile.
// Un campo nuovo che identifica una risorsa va aggiunto qui, altrimenti nessun arco la troverà.
export const CAMPI_IDENTITA = [
  'function', 'cluster', 'service', 'taskDefinition', 'asg', 'instance', 'instanceId', 'arn', 'name',
  'queue', 'table', 'replicationGroup', 'apiName', 'id', 'bucket', 'stream', 'domain', 'endpoint',
  'model', 'modello', 'profilo',
]
