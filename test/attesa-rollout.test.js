import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Il deploy si dichiara finito quando risponde solo la versione nuova: né prima (il codice vecchio serve
// ancora) né un minuto e mezzo dopo. `aws` è finto: una riga di risposta per ogni lettura, l'ultima resta.
async function attendi(risposte, env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'rollout-'))
  try {
    await writeFile(join(dir, 'risposte'), risposte.join('\n') + '\n')
    await writeFile(join(dir, 'n'), '0')
    await writeFile(
      join(dir, 'aws'),
      `#!/usr/bin/env bash
case "$*" in *"--output json"*) echo '{"events":["task failed"]}'; exit 0 ;; esac
n=$(( $(cat ${dir}/n) + 1 )); echo $n > ${dir}/n
r=$(sed -n "\${n}p" ${dir}/risposte); [ -n "$r" ] || r=$(tail -1 ${dir}/risposte)
[ "$r" = errore ] && { echo ThrottlingException >&2; exit 254; }
printf '%b\\n' "$r"
`,
    )
    await chmod(join(dir, 'aws'), 0o755)
    const esito = await new Promise((resolve) =>
      execFile('deploy/wait-rollout.sh', ['prod', 'app', 'arn:td:2'], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, WAIT_PAUSE: '0.01', WAIT_MAX: '30', ...env } }, (err, stdout) =>
        resolve({ codice: err ? err.code : 0, testo: stdout })),
    )
    return { ...esito, letture: Number(await readFile(join(dir, 'n'), 'utf8')) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('rollout: finito solo quando la nuova risponde e la vecchia non più', async () => {
  const r = await attendi(['1\\t0\\t1', '1\\t1\\t1', '1\\t1\\t0'])
  assert.equal(r.codice, 0)
  assert.equal(r.letture, 3, 'con la vecchia ancora su non ha finito')
})

test('rollout: vecchia spenta e nuova non ancora su non è finito', async () => {
  const r = await attendi(['2\\t1\\t0', '2\\t2\\t0'])
  assert.equal(r.codice, 0)
  assert.equal(r.letture, 2)
})

test('rollout: una lettura fallita si riprova, non vale come risposta', async () => {
  const r = await attendi(['errore', 'None', '1.0\\t1.0\\t0.0'])
  assert.equal(r.codice, 0)
  assert.equal(r.letture, 3)
})

test('rollout: se non finisce in tempo il deploy fallisce e dice perché', async () => {
  const r = await attendi(['1\\t0\\t1'], { WAIT_MAX: '1', WAIT_PAUSE: '0.2' })
  assert.equal(r.codice, 1)
  assert.match(r.testo, /did not finish in 1s \(new 0\/1, old 1\)/)
  assert.match(r.testo, /task failed/)
})
