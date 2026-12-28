// The GitHub Action: `dadaguard report` in the summary of the job, and in a comment on the pull request. See
// docs/github-action.md and RFC 0003. No dependencies and no AWS: it runs from a plain copy of the repository.
//
// The report has the real names of an infrastructure. On a public repository the summary, the log and the comments are
// public, so there it writes nothing. The names of the services never go to the log, not even on a private one.
import { appendFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { FAIL_ON } from '../cliPolicy.js'
import { readJson } from './input.js'
import { code, markdown } from './markdown.js'
import { FAIL_ON_PLAN, buildReport } from './report.js'
import { loadScan } from './scanFile.js'

const TIMEOUT_MS = 20_000

// The runner reads commands from the log: a line break or a `%` in a message must not start one.
const escape = (s) => String(s).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')

export function readInputs(env) {
  const input = (name) => (env[`INPUT_${name.toUpperCase()}`] ?? '').trim()
  const oneOf = (name, allowed, fallback) => {
    const v = input(name) || fallback
    if (!allowed.includes(v)) throw new Error(`invalid ${name}: expected ${allowed.join(' | ')}`)
    return v
  }
  const out = {
    scan: input('scan'),
    plan: input('plan') || null,
    account: input('account') || null,
    failOn: oneOf('fail-on', FAIL_ON, 'none'),
    failOnPlan: oneOf('fail-on-plan', FAIL_ON_PLAN, 'none'),
    comment: oneOf('comment', ['true', 'false'], 'false') === 'true',
    key: input('key') || 'default',
    token: input('token'),
  }
  if (!out.scan) throw new Error('the input `scan` is needed: the file written by `dadaguard scan --out`')
  // A gate on a plan that is not there would always be green.
  if (!out.plan && (out.failOnPlan !== 'none' || out.account)) throw new Error(`the input \`${out.account ? 'account' : 'fail-on-plan'}\` needs \`plan\``)
  if (!/^[\w.-]{1,64}$/.test(out.key)) throw new Error('invalid key: letters, digits, `.`, `_` and `-`, at most 64')
  return out
}

const github = ({ url, token, fetch }) => async (query, variables) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'dadaguard-action' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
  const { data, errors } = await res.json()
  if (errors?.length || !data) throw new Error(`GitHub refused: ${errors?.[0]?.type ?? errors?.[0]?.message ?? 'no data'}`)
  return data
}

// Asked to GitHub at every run. The event has it too, but it is a copy: re-running an old job after the repository
// became public would still say private.
async function assertPrivate(api, repository) {
  const [owner, name] = String(repository ?? '').split('/')
  let visibility
  try {
    visibility = (await api('query($owner:String!,$name:String!){repository(owner:$owner,name:$name){visibility}}', { owner, name })).repository?.visibility
  } catch (err) {
    throw new Error(`could not check that the repository is private, so the report is not written (${err.message})`)
  }
  if (visibility !== 'PRIVATE' && visibility !== 'INTERNAL') throw new Error('this repository is public, and so are its job summaries and its comments: the report has the real names of an infrastructure, so it is not written')
}

// `viewerDidAuthor`: anyone can write our marker in a comment, and only our own may be overwritten.
async function upsertComment(api, subject, marker, body) {
  let after = null
  do {
    const { node } = await api('query($id:ID!,$after:String){node(id:$id){... on PullRequest{comments(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{id body viewerDidAuthor}}}}}', { id: subject, after })
    const mine = node?.comments?.nodes.find((c) => c.viewerDidAuthor && c.body.startsWith(marker))
    if (mine) return (await api('mutation($id:ID!,$body:String!){updateIssueComment(input:{id:$id,body:$body}){issueComment{url}}}', { id: mine.id, body })).updateIssueComment.issueComment.url
    after = node?.comments?.pageInfo.hasNextPage ? node.comments.pageInfo.endCursor : null
  } while (after)
  return (await api('mutation($id:ID!,$body:String!){addComment(input:{subjectId:$id,body:$body}){commentEdge{node{url}}}}', { id: subject, body })).addComment.commentEdge.node.url
}

export async function run(env, { fetch = globalThis.fetch, print = console.log } = {}) {
  try {
    const input = readInputs(env)
    const api = github({ url: env.GITHUB_GRAPHQL_URL || 'https://api.github.com/graphql', token: input.token, fetch })
    await assertPrivate(api, env.GITHUB_REPOSITORY)

    const scan = await loadScan(input.scan)
    if (input.account && !Object.hasOwn(scan.fleet.accounts, input.account)) throw new Error('the input `account` is not an account of the scan')
    const report = buildReport(scan, { ...input, plan: input.plan ? await readJson(input.plan, 'the plan') : null })
    const event = env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {}
    // A comment stays there when the next run fails before writing: the commit says what it is about.
    const commit = event.pull_request?.head?.sha ?? env.GITHUB_SHA
    const body = `${markdown(report, scan.services)}${commit ? `\n<sub>Commit ${code(commit.slice(0, 12))}.</sub>` : ''}\n`
    if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, body)

    const crossed = report.thresholds.crossed
    let url = ''
    if (input.comment && !event.pull_request?.node_id) print('::notice::Dadaguard: this run is not about a pull request, so there is no comment. The report is in the summary of the job.')
    else if (input.comment) {
      try {
        const marker = `<!-- dadaguard:${input.key} -->`
        url = await upsertComment(api, event.pull_request.node_id, marker, `${marker}\n${body}`)
      } catch (err) {
        print(`::warning::${escape(`Dadaguard could not write the comment (${err.message}). It needs the permission pull-requests: write. The report is in the summary of the job.`)}`)
      }
    }
    if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `crossed=${crossed.length > 0}\ncomment-url=${url}\n`)
    if (crossed.length) print(`::error::Dadaguard: threshold crossed (${crossed.join(', ')}). The report is in the summary of the job.`)
    else print('Dadaguard: the report is in the summary of the job.')
    return crossed.length ? 1 : 0
  } catch (err) {
    print(`::error::${escape(`Dadaguard: ${err.message}`)}`)
    return 2
  }
}
