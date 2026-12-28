import { describe, test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'
import { readInputs, run } from '../server/cli/githubAction.js'
import { fintaScansione } from './fintaScansione.js'

const path = (p) => fileURLToPath(new URL(p, import.meta.url))
const PLAN = path('./fixtures/terraform/plan.json')
const action = yaml.load(readFileSync(path('../action.yml'), 'utf8'))
const dir = mkdtempSync(join(tmpdir(), 'dadaguard-action-'))
after(() => rmSync(dir, { recursive: true, force: true }))
let n = 0
const file = (content) => {
  const f = join(dir, `${++n}`)
  writeFileSync(f, typeof content === 'string' ? content : JSON.stringify(content))
  return f
}
const SHA = 'abcdef0123456789abcdef0123456789abcdef01'

// GitHub as the action sees it: the visibility, and the comments of one pull request, two for each page.
function finto({ visibility = 'PRIVATE', comments = [], refuse = null } = {}) {
  const calls = []
  const answer = ({ query, variables: v }) => {
    const what = query.includes('visibility') ? 'visibility' : query.includes('updateIssueComment') ? 'update' : query.includes('addComment') ? 'add' : 'list'
    calls.push({ what, ...v })
    if (refuse === what) return { errors: [{ type: 'FORBIDDEN', message: 'Resource not accessible by integration' }] }
    if (what === 'visibility') return { data: { repository: visibility && { visibility } } }
    if (what === 'update') return { data: { updateIssueComment: { issueComment: { url: `https://github.example/c/${v.id}` } } } }
    if (what === 'add') return { data: { addComment: { commentEdge: { node: { url: 'https://github.example/c/new' } } } } }
    const from = Number(v.after ?? 0)
    return { data: { node: { comments: { pageInfo: { hasNextPage: from + 2 < comments.length, endCursor: String(from + 2) }, nodes: comments.slice(from, from + 2) } } } }
  }
  return { calls, answer, fetch: async (_url, { body }) => ({ ok: true, json: async () => answer(JSON.parse(body)) }) }
}

const inputs = (o) => Object.fromEntries(Object.entries({ ...Object.fromEntries(Object.entries(action.inputs).map(([k, i]) => [k, i.default ?? ''])), token: 'not-a-token', ...o }).map(([k, v]) => [`INPUT_${k.toUpperCase()}`, v]))
const environment = (o = {}, { pr = true } = {}) => ({
  ...inputs({ scan: file(fintaScansione({ overall: { api: 'down' } })), plan: PLAN, account: 'production', ...o }),
  GITHUB_REPOSITORY: 'acme/infra',
  GITHUB_SHA: SHA,
  GITHUB_EVENT_PATH: file(pr ? { pull_request: { node_id: 'PR_1', head: { sha: SHA } } } : {}),
  GITHUB_STEP_SUMMARY: file(''),
  GITHUB_OUTPUT: file(''),
})
async function go(env, github = finto()) {
  const log = []
  const status = await run(env, { fetch: github.fetch, print: (l) => log.push(l) })
  return { status, log: log.join('\n'), summary: readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), outputs: readFileSync(env.GITHUB_OUTPUT, 'utf8'), calls: github.calls }
}

describe('GitHub Action', () => {
  test('action.yml and the code have the same inputs, and the entry point exists', () => {
    const asked = [...readFileSync(path('../server/cli/githubAction.js'), 'utf8').matchAll(/(?:input|oneOf)\('([a-z-]+)'/g)].map((m) => m[1])
    assert.deepEqual([...new Set(asked)].sort(), Object.keys(action.inputs).sort())
    assert.ok(existsSync(path(`../${action.runs.main}`)))
    assert.equal(readInputs(inputs({ scan: 'x' })).comment, false)
  })

  test('the guide has every input and output, and its workflows are valid', () => {
    const doc = readFileSync(path('../docs/github-action.md'), 'utf8')
    const rows = [...doc.matchAll(/^\| `([\w-]+)` \|/gm)].map((m) => m[1])
    assert.deepEqual(rows.sort(), [...Object.keys(action.inputs), ...Object.keys(action.outputs)].sort())
    const steps = [...doc.matchAll(/```yaml\n([\s\S]*?)```/g)].flatMap((m) => Object.values(yaml.load(m[1]).jobs).flatMap((j) => j.steps))
    const used = steps.find((s) => s.uses?.startsWith('matte97p/dadaguard@'))
    assert.deepEqual(Object.keys(used.with).filter((k) => !action.inputs[k]), [])
  })

  test('the report goes to the summary, and to a comment only if asked', async () => {
    const r = await go(environment())
    assert.equal(r.status, 0, r.log)
    assert.match(r.summary, /^## Dadaguard\n\n### Terraform plan\n\n16 changes, 8 monitored services touched\./)
    assert.match(r.summary, /<sub>Commit `abcdef012345`\.<\/sub>\n$/)
    assert.equal(r.outputs, 'crossed=false\ncomment-url=\n')
    assert.deepEqual(r.calls.map((c) => c.what), ['visibility'])

    const c = await go(environment({ comment: 'true' }))
    assert.deepEqual(c.calls.map((x) => x.what), ['visibility', 'list', 'add'])
    assert.equal(c.calls[2].id, 'PR_1')
    assert.equal(c.calls[2].body, `<!-- dadaguard:default -->\n${c.summary}`)
    assert.equal(c.outputs, 'crossed=false\ncomment-url=https://github.example/c/new\n')
  })

  test('it updates its own comment, on any page, and never the one of somebody else', async () => {
    const mark = '<!-- dadaguard:default -->\nold'
    const comments = [
      { id: 'other', body: mark, viewerDidAuthor: false },
      { id: 'mine-other-plan', body: '<!-- dadaguard:network -->\nold', viewerDidAuthor: true },
      { id: 'quoted', body: `see ${mark}`, viewerDidAuthor: true },
      { id: 'mine', body: mark, viewerDidAuthor: true },
    ]
    const r = await go(environment({ comment: 'true' }), finto({ comments }))
    assert.deepEqual(r.calls.map((c) => c.what), ['visibility', 'list', 'list', 'update'])
    assert.equal(r.calls[3].id, 'mine')
    const alone = await go(environment({ comment: 'true' }), finto({ comments: comments.slice(0, 3) }))
    assert.equal(alone.calls.at(-1).what, 'add')
  })

  test('on a public repository, or if GitHub does not say, it writes nothing', async () => {
    for (const github of [finto({ visibility: 'PUBLIC' }), finto({ visibility: null }), finto({ visibility: 'NEW_ONE' }), finto({ refuse: 'visibility' })]) {
      const r = await go(environment({ comment: 'true' }), github)
      assert.equal(r.status, 2)
      assert.equal(r.summary + r.outputs, '')
      assert.deepEqual(r.calls.map((c) => c.what), ['visibility'])
      assert.match(r.log, /^::error::/)
      assert.doesNotMatch(r.log, /api|production/)
    }
    assert.equal((await go(environment(), finto({ visibility: 'INTERNAL' }))).status, 0)
    const down = { calls: [], fetch: async () => { throw new Error('fetch failed') } }
    assert.equal((await go(environment(), down)).status, 2)
    assert.equal((await go(environment(), { calls: [], fetch: async () => ({ ok: false, status: 401 }) })).summary, '')
  })

  test('a threshold fails the job after the report is written', async () => {
    const r = await go(environment({ 'fail-on': 'down', 'fail-on-plan': 'destroy', comment: 'true' }))
    assert.equal(r.status, 1)
    assert.match(r.summary, /\*\*Threshold crossed:\*\* `--fail-on down`/)
    assert.equal(r.calls.at(-1).what, 'add')
    assert.match(r.outputs, /^crossed=true$/m)
    assert.match(r.log, /threshold crossed \(--fail-on down, --fail-on-plan destroy\)/)
  })

  test('a comment that cannot be written is a warning: the report is in the summary', async () => {
    const r = await go(environment({ comment: 'true' }), finto({ refuse: 'add' }))
    assert.equal(r.status, 0)
    assert.match(r.log, /^::warning::.*FORBIDDEN.*pull-requests: write/)
    assert.match(r.summary, /^## Dadaguard/)
    const noPr = await go(environment({ comment: 'true' }, { pr: false }))
    assert.equal(noPr.status, 0)
    assert.match(noPr.log, /^::notice::/)
    assert.deepEqual(noPr.calls.map((c) => c.what), ['visibility'])
  })

  test('wrong inputs stop it, and a message cannot start a command of the runner', async () => {
    const wrong = [{ scan: '' }, { comment: 'yes' }, { 'fail-on': 'broken' }, { 'fail-on-plan': 'always' }, { key: 'a --> b' }, { plan: '', account: '', 'fail-on-plan': 'destroy' }, { plan: '', account: 'production' }, { account: 'nowhere' }, { scan: file('{"kind":') }, { plan: file('password=x') }]
    for (const o of wrong) {
      const r = await go(environment(o))
      assert.equal(r.status, 2, JSON.stringify(o))
      assert.equal(r.summary + r.outputs, '', JSON.stringify(o))
      assert.doesNotMatch(r.log, /password|nowhere/)
    }
    const r = await go(environment({ scan: join(dir, 'x\n::set-output name=a::b') }))
    assert.equal(r.log.split('\n').length, 1)
    assert.match(r.log, /%0A::set-output/)
  })

  test('it runs from a plain copy of the repository, with nothing installed and no credentials', async () => {
    const copy = join(dir, 'copy')
    for (const p of ['action.yml', 'package.json', 'server', 'shared']) cpSync(path(`../${p}`), join(copy, p), { recursive: true })
    const github = finto()
    const server = createServer(async (req, res) => {
      let body = ''
      for await (const c of req) body += c
      assert.equal(req.headers.authorization, 'bearer not-a-token')
      res.end(JSON.stringify(github.answer(JSON.parse(body))))
    }).listen(0, '127.0.0.1')
    await new Promise((ok) => server.once('listening', ok))
    try {
      const env = { ...environment({ comment: 'true', 'fail-on-plan': 'destroy' }), PATH: process.env.PATH, GITHUB_GRAPHQL_URL: `http://127.0.0.1:${server.address().port}/graphql` }
      const child = spawn(process.execPath, [join(copy, action.runs.main)], { env, cwd: dir })
      let out = ''
      for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (out += d))
      const status = await new Promise((ok) => child.on('close', ok))
      assert.equal(status, 1, out)
      assert.deepEqual(github.calls.map((c) => c.what), ['visibility', 'list', 'add'])
      assert.doesNotMatch(out, /production|not-a-token/)
      assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /^## Dadaguard/)
    } finally {
      server.close()
    }
  })
})
