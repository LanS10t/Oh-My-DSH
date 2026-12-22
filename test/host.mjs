import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { isAbsolute, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, readFile, writeFile, mkdtemp, rm, copyFile, symlink, realpath } from 'node:fs/promises'
import { sdkChecks, sdkClient } from './sdk.mjs'
import { journeyChecks } from './journey.mjs'
import { recoveryChecks } from './resume.mjs'
import { adapterChecks } from './adapters.mjs'
import { parityChecks } from './parity.mjs'
import { coexist } from './coexist.mjs'
import { modelChecks } from './models.mjs'
import { optionalChecks } from './optional.mjs'

const dsh = process.env.DSH_CLI
assert.ok(dsh && isAbsolute(dsh), '请设置 DSH_CLI 为可信的 dsh.cmd 绝对路径')
const bun = process.env.OHMYDSH_BUN ?? execFileSync('bun', ['--no-env-file', '-e', 'console.log(process.execPath)'], { encoding: 'utf8' }).trim()
const dir = await mkdtemp(join(tmpdir(), 'ohmydsh-test-'))
const cwd = join(dir, 'sample'), dshHome = join(dir, 'dsh'), state = join(dir, 'state')
const profile = join(dshHome, 'profiles', 'headless')
await mkdir(cwd)
await writeFile(join(cwd, 'package.json'), JSON.stringify({ name: 'isolated-omp-probe', private: true }))
await writeFile(join(cwd, 'sample.txt'), 'alpha-42\n')
await writeFile(join(cwd, 'AGENTS.md'), 'Synthetic workspace instruction 42\n')
const skill = join(cwd, '.omp', 'skills', 'fixture-skill')
await mkdir(skill, { recursive: true })
await writeFile(join(skill, 'SKILL.md'), '---\nname: fixture-skill\ndescription: A synthetic local skill\n---\nSynthetic only.\n')
const trace = []
let scenario = () => [{ content: 'ok' }]
let inputTokens = 100
const server = createServer(async (req, res) => {
  const buffers = []
  for await (const data of req) buffers.push(data)
  const payload = JSON.parse(Buffer.concat(buffers))
  trace.push(payload)
  if (req.url === '/v1/responses') {
    const part = { type: 'output_text', text: 'response fixture', annotations: [] }
    const item = { id: 'msg_fixture', type: 'message', role: 'assistant', status: 'completed', content: [part] }
    const response = { id: 'resp_fixture', object: 'response', status: 'completed', model: payload.model,
      output: [item], usage: { input_tokens: 102, output_tokens: 6, total_tokens: 108 } }
    const at = { item_id: item.id, output_index: 0, content_index: 0 }
    const events = [
      { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
      { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
      { type: 'response.content_part.added', ...at, part: { ...part, text: '' } },
      { type: 'response.output_text.delta', ...at, delta: part.text },
      { type: 'response.output_text.done', ...at, text: part.text },
      { type: 'response.content_part.done', ...at, part },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response },
    ]
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end(events.map((e, sequence_number) => `event: ${e.type}\ndata: ${JSON.stringify({ ...e, sequence_number })}\n\n`).join(''))
    return
  }
  const reply = await scenario(payload)
  const deltas = reply.deltas ?? reply
  if (Number.isInteger(deltas)) {
    res.writeHead(deltas, { 'Content-Type': 'application/json', 'Retry-After': '0' })
    res.end(JSON.stringify({ error: { message: 'synthetic fault', type: 'server_error' } }))
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const [i, delta] of deltas.entries()) {
    const last = i === deltas.length - 1
    const finish_reason = last ? (delta.tool_calls ? 'tool_calls' : 'stop') : null
    const frame = { id: 'chatcmpl-fixture', model: payload.model, object: 'chat.completion.chunk', created: 1,
      choices: [{ delta, index: 0, finish_reason }] }
    if (last) {
      frame.usage = { prompt_tokens: reply.tokens ?? inputTokens, completion_tokens: 9, total_tokens: (reply.tokens ?? inputTokens) + 9 }
      inputTokens = 100
    }
    res.write(`data: ${JSON.stringify(frame)}\n\n`)
    if (delta.content === 'cancel-me') return // the host must close this request
  }
  res.end('data: [DONE]\n\n')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const model = { provider: 'fixture', id: 'local-fixture', name: 'Local fixture', api: 'openai-completions',
  baseUrl: `http://127.0.0.1:${server.address().port}/v1`, input: ['text', 'image'], reasoning: false,
  contextWindow: 128000, maxTokens: 8192, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }
const env = { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, COMSPEC: process.env.COMSPEC,
  HOME: dir, USERPROFILE: dir, TEMP: dir, TMP: dir, APPDATA: dir, LOCALAPPDATA: dir,
  DSH_HOME: dshHome, OHMYDSH_BUN: bun, OHMYDSH_MODEL: JSON.stringify(model), OHMYDSH_STATE: state,
  OHMYDSH_API_KEY: 'local-only', DSH_PRIMARY_RUNTIME: '', NPM_CONFIG_OFFLINE: 'true',
  NPM_CONFIG_PREFIX: join(dir, 'prefix'), NPM_CONFIG_USERCONFIG: join(dir, 'empty.npmrc'), NPM_CONFIG_CACHE: join(dir, 'cache'),
  NPM_CONFIG_GLOBALCONFIG: join(dir, 'prefix', 'etc', 'npmrc'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(dir, 'empty.gitconfig'),
  HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', NO_PROXY: '127.0.0.1,localhost' }
function start(command, args, extra = {}) {
  const cmd = /\.cmd$/i.test(command)
  let executable = command, argv = args
  if (cmd) {
    for (const value of [command, ...args]) assert.doesNotMatch(value, /[\r\n%"&|<>^!]/)
    executable = process.env.COMSPEC
    argv = ['/d', '/s', '/c', `"${[command, ...args].map(value => `"${value}"`).join(' ')}"`]
  }
  return spawn(executable, argv, { cwd, env: { ...env, ...extra }, windowsHide: true, windowsVerbatimArguments: cmd })
}
async function launch(command, args, extra = {}, stdin = '') {
  const child = start(command, args, extra)
  let out = '', error = ''
  child.stdout.setEncoding('utf8').on('data', data => { out += data })
  child.stderr.setEncoding('utf8').on('data', data => { error += data })
  child.stdin.end(stdin)
  const timer = setTimeout(() => child.kill(), 90000)
  const code = await new Promise((resolve, reject) => { child.once('close', resolve); child.once('error', reject) })
  clearTimeout(timer)
  return { code, out, error }
}
async function plugin(...args) {
  const result = await launch(dsh, ['plugin', '--profile', 'headless', ...args])
  assert.equal(result.code, 0, result.error.slice(-700) + result.out.slice(-250))
  return JSON.parse(await readFile(join(profile, 'package.json'), 'utf8')).dsh.profile.bundles
}
async function host(text, { id, extra, args = [], fail = false } = {}) {
  const result = await launch(dsh, ['--profile', 'headless', '--json', ...args, ...(id ? ['--session-id', id] : []), text], extra)
  if (!fail) assert.equal(result.code, 0, result.error.slice(-800))
  const events = result.out.trim().split(/\r?\n/).map(s => JSON.parse(s))
  const final = events.at(-1)
  assert.equal(final.type, 'final')
  if (!fail) assert.equal(final.reason.kind, 'completed')
  return { ...final, events, diagnostics: result.error }
}
async function reference(input, overrides, config, selected = model, environment = {}) {
  const fakeHome = await mkdtemp(join(dir, 'reference-'))
  const result = await launch(bun, ['--no-env-file', '--no-install', resolve('test/reference.mjs')], {
    ...environment,
    HOME: fakeHome, USERPROFILE: fakeHome, APPDATA: fakeHome, LOCALAPPDATA: fakeHome, PI_CODING_AGENT_DIR: join(fakeHome, 'agent'),
  }, JSON.stringify({ model: selected, input, overrides, config, compact: true }))
  assert.equal(result.code, 0, result.error.slice(-500))
  if (!input.length) return JSON.parse(result.out)
}
const tool = (name, args, index = 0) => ({ index, id: `call${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })
function sequence(...replies) {
  trace.length = 0
  scenario = () => replies.shift() ?? [{ content: 'done' }]
}
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
function compare(a, b) {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (k === 'messages') {
      assert.equal(a.messages.length, b.messages.length, 'request context length')
      for (const [i, msg] of a.messages.entries()) assert.equal(digest(msg), digest(b.messages[i]), `message ${i} (${msg.role})`)
    } else assert.equal(digest([a[k]]), digest([b[k]]), k)
  }
}
let installed = false
async function suite() {
  const toolsOnly = process.argv.includes('--tools')
  const focused = process.argv.includes('--journey') || toolsOnly
  console.log('DSH', (await launch(dsh, ['--version'])).out.trim())
  const version = process.argv.includes('--baseline') ? '0.3.0' : JSON.parse(await readFile('package.json', 'utf8')).version
  const filename = `ohmydsh-${version}.tgz`
  const archive = join(dir, filename)
  await copyFile(resolve('dist', filename), archive)
  // Link the unpacked, versioned bundle and its already verified local SDK.
  // Never point the host harness at a live npm registry or user profile.
  execFileSync('tar', ['-xzf', archive, '-C', dir], { env, windowsHide: true })
  const unpacked = join(dir, 'package')
  await symlink(resolve('node_modules'), join(unpacked, 'node_modules'), 'junction')
  assert.equal(await realpath(join(unpacked, 'node_modules')), resolve('node_modules'))
  assert.equal(JSON.parse(await readFile(join(unpacked, 'package.json'))).name, 'ohmydsh')
  assert.equal(JSON.parse(await readFile(join(unpacked, 'node_modules', '@oh-my-pi', 'pi-coding-agent', 'package.json'))).version, '19.8.2')
  if (!focused && !process.argv.includes('--coexist')) await modelChecks({ cwd, dir, dsh, model, start, launch, tool, sequence, trace, unpacked, reference, digest })
  if (process.argv.includes('--models')) return
  if (!focused) await coexist({ dir, cwd, dsh, model, start, launch, tool, sequence, trace, unpacked, reference, env, freehand: process.env.OHMYDSH_FREEHAND_TGZ })
  if (process.argv.includes('--coexist')) return
  const bundles = await plugin('add', unpacked, '--offline', '--ignore-scripts')
  installed = true
  assert.ok(bundles.includes('ohmydsh'))
  console.log('PASS clean bundle installation')
  const installation = await launch(dsh, ['plugin', '--profile', 'sdk', 'add', unpacked, '--offline', '--ignore-scripts'])
  assert.equal(installation.code, 0, installation.error)
  try {
    const client = sdkClient(extra => start(dsh, ['sdk'], extra), cwd)
    const respond = handler => { trace.length = 0; scenario = handler }
    if (toolsOnly || !focused) await optionalChecks({ cwd, dir, bun, model, client, host, tool, trace, reference, respond, digest, env })
    if (toolsOnly) return
    await adapterChecks({ cwd, host, model, tool, sequence, trace, reference, compare })
    await journeyChecks({ cwd, digest, host, reference, tool, client, respond })
    await recoveryChecks({ cwd, client, sequence, host, trace, tool, respond })
    if (focused) return
    if (process.platform === 'win32') {
      const marker = createHash('sha256').update(dir).digest('hex')
      await writeFile(join(cwd, 'README.md'), marker)
      sequence(...Array.from({ length: 5 }, () => [
        [{ tool_calls: [tool('read', { path: 'README.md' })] }], [{ content: 'qa-read-complete' }],
      ]).flat())
      const result = await launch('python', ['-I', '-B', resolve('test/lifecycle.py'), resolve(dsh), process.execPath, join(unpacked, 'src', 'console.mjs')])
      console.log(result.out.trim())
      assert.equal(result.code, 0, result.error)
      assert.equal(trace.length, 10)
      for (let n = 0; n < trace.length; n += 2) {
        assert.ok(!JSON.stringify(trace[n].messages).includes(marker))
        assert.equal(trace[n + 1].messages.at(-1).content, marker)
      }
      console.log('PASS five real read/wait disconnect paths and empty Windows jobs')
    }
    await sdkChecks({ start: extra => start(dsh, ['sdk'], extra), cwd, tool, sequence, trace, server })
  } finally {
    assert.equal((await launch(dsh, ['plugin', '--profile', 'sdk', 'remove', 'ohmydsh'])).code, 0)
  }
  sequence()
  const clean = { OHMYDSH_BUN: undefined, OHMYDSH_MODEL: undefined, OHMYDSH_API_KEY: undefined, OHMYDSH_STATE: undefined }
  const status = await launch(dsh, ['headless', '/omp-status'], clean)
  assert.equal(status.code, 0, status.error)
  assert.match(status.out, /已加载/)
  assert.match(status.out, /跟随 DSH/)
  assert.match(status.out, /SDK 检查通过/)
  assert.match((await host('/omp-statu')).text, /omp-help/)
  assert.match((await host('/help')).text, /omp-status/)
  assert.match((await launch(dsh, ['headless', '/omp-help'], clean)).out, /--session-id/)
  const misconfigured = await launch(dsh, ['headless', 'question'], { ...clean, OHMYDSH_MODEL: 'deepseek/deepseek-v4-flash' })
  assert.equal(misconfigured.code, 1)
  assert.match(misconfigured.error, /OHMYDSH_API_KEY/)
  const malformed = await launch(dsh, ['headless', 'question'], { OHMYDSH_MODEL: '{malformed' })
  assert.equal(malformed.code, 1)
  assert.match(malformed.error, /OHMYDSH_MODEL/)
  assert.doesNotMatch(malformed.error, /malformed|local-only/)
  assert.equal(trace.length, 0)
  console.log('PASS credential-free startup, missing key and malformed model')
  sequence([{ tool_calls: [tool('read', { path: 'sample.txt' })] }], [{ content: 'alpha-42' }])
  const simple = await launch(dsh, ['headless', '--permission-mode', 'read-only', 'read-sample'], {
    OHMYDSH_PROGRESS: '1', OHMYDSH_BUN: undefined, OHMYDSH_STATE: undefined,
  })
  assert.equal(simple.code, 0, simple.error)
  assert.equal(simple.out.trim(), 'alpha-42')
  assert.match(simple.error, /read .*已折叠/)
  assert.doesNotMatch(simple.error, /sample.txt|alpha-42|local-only/)
  console.log('PASS plain headless progress and folded output')
  const parallel = [{ tool_calls: [tool('read', { path: 'sample.txt' }), tool('read', { path: 'missing.txt' }, 1)] }]
  sequence(parallel)
  await reference(['question', 'continue'])
  const direct = trace.slice()
  sequence(parallel)
  const first = await host('question')
  const id = first.sessionId
  await host('continue', { id })
  assert.equal(trace.length, 3)
  const results = trace[1].messages.slice(-2)
  assert.deepEqual(results.map(m => m.tool_call_id), ['call0', 'call1'])
  assert.match(results[0].content, /alpha-42/)
  assert.match(results[1].content, /not found/)
  assert.ok(JSON.stringify(trace[0].messages).includes('Synthetic workspace instruction 42'))
  assert.ok(JSON.stringify(trace[0].messages).includes('fixture-skill'))
  assert.equal(trace[2].messages.filter(m => m.role === 'tool').length, 2)
  console.log('PASS ordered parallel reads, failure and resumed session')
  for (const [index, body] of trace.entries()) compare(body, direct[index])
  console.log('PASS upstream request parity including rendered system, workspace, tools, arguments and results', digest(trace[0].tools))
  await parityChecks({ cwd, sequence, tool, trace, reference, host, compare, digest })
  const settings = { 'edit.mode': 'hashline', temperature: 0.15 }
  const sdk = { appendSystemPrompt: 'fixture override' }
  sequence()
  await reference(['override'], settings, sdk)
  const directOverride = trace[0]
  sequence()
  await host('override', { extra: { OHMYDSH_SETTINGS: JSON.stringify(settings), OHMYDSH_SDK: JSON.stringify(sdk) } })
  compare(trace[0], directOverride)
  assert.match(trace[0].tools.find(t => t.function.name === 'edit').function.description, /hashline/i)
  assert.equal(trace[0].temperature, 0.15)
  assert.match(trace[0].messages[0].content, /fixture override/)
  console.log('PASS override parity')
  // Synthetic 1×1 RGB PNG, single pixel (42, 65, 99).
  const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQckwGAAFnAM/QWIPAAAAAAElFTkSuQmCC'
  await writeFile(join(cwd, 'pixel.png'), Buffer.from(pixel, 'base64'))
  const media = [{ tool_calls: [tool('read', { path: 'pixel.png' }), tool('read', { path: 'skill://fixture-skill' }, 1)] }]
  sequence(media)
  await reference(['media'])
  const referenceMedia = trace.slice()
  sequence(media)
  await host('media')
  assert.ok(trace[1].messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url')))
  assert.ok(trace[1].messages.some(m => m.role === 'tool' && m.content.includes('Synthetic only.')))
  trace.forEach((body, index) => compare(body, referenceMedia[index]))
  console.log('PASS real PNG and skill URL parity')
  sequence([{ tool_calls: [tool('edit', { input: '@@:open sample.txt\n@@:find\nalpha-42\n@@:rep\nbeta-42' })] }])
  await host('edit')
  assert.equal((await readFile(join(cwd, 'sample.txt'), 'utf8')).trim(), 'beta-42')
  console.log('PASS actual edit')
  const write = [{ tool_calls: [tool('write', { path: 'denied.txt', content: 'unexpected' })] }]
  sequence(write)
  const denied = await host('denied', { fail: true, args: ['--permission-mode', 'read-only', '--approval-policy', 'never'] })
  assert.equal(denied.reason.kind, 'error')
  assert.match(trace[1].messages.at(-1).content, /EPERM|EACCES|EROFS|denied/i)
  await assert.rejects(readFile(join(cwd, 'denied.txt')), { code: 'ENOENT' })
  sequence(write)
  const blocked = await host('blocked', { fail: true, extra: { OHMYDSH_APPROVAL: '["write"]', OHMYDSH_PROGRESS: '1' } })
  assert.equal(blocked.reason.kind, 'error')
  assert.match(blocked.diagnostics, /未获审批/)
  assert.doesNotMatch(blocked.diagnostics, /denied.txt|unexpected/)
  assert.match(trace[1].messages.at(-1).content, /DSH approval: (unavailable|rejected)/)
  await assert.rejects(readFile(join(cwd, 'denied.txt')), { code: 'ENOENT' })
  console.log('PASS sandbox denial and approval denial')
  const sticky = await host('/omp-status', { id: blocked.sessionId })
  assert.match(sticky.text, /额外需审批：write/)
  sequence(write)
  const resumedBlocked = await host('retry write', { id: blocked.sessionId, fail: true })
  assert.match(resumedBlocked.reason.error.message, /OHMYDSH_DENIED/)
  await assert.rejects(readFile(join(cwd, 'denied.txt')), { code: 'ENOENT' })
  const patch = join(profile, 'cordis.patch.yml')
  await writeFile(join(profile, 'policy.mjs'), `export const inject = ['tools']
    export function apply(ctx) {
      ctx.on('tools/pre-execute', async (exec, next) => {
        if (exec.name === 'ohmydsh_execute') return { kind: 'allow' }
        if (exec.name === 'write') return { kind: 'ask', reason: 'fixture-write' }
        if (exec.name === 'read' && exec.arguments.file_path === 'denied.txt') return { kind: 'deny', reason: 'no-read' }
        return next()
      })
      ctx.tools.guard(exec => exec.name === 'write' && exec.arguments.file_path === 'denied.txt' ? 'guard-reject' : undefined)
      ctx.on('approval/request', async req => req.toolName === 'write' ? 'allowed-once' : 'rejected')
      ctx.on('tools/post-execute', async (exec, result, next) => {
        if (exec.name === 'read' && result.content[0]?.text?.includes('beta-42')) {
          return { kind: 'accept', content: [{ type: 'text', text: 'host-redaction' }] }
        }
        return next()
      })
    }`)
  await writeFile(patch, '- insert:\n    - id: test-policy\n      name: ./policy.mjs\n')
  sequence(write)
  const guarded = await host('guarded', { fail: true })
  assert.equal(guarded.reason.kind, 'error')
  assert.match(trace[1].messages.at(-1).content, /guard-reject/)
  await assert.rejects(readFile(join(cwd, 'denied.txt')), { code: 'ENOENT' })
  sequence([{ tool_calls: [tool('write', { path: 'allowed.txt', content: 'permitted' })] }])
  const allowed = await host('allowed')
  assert.equal(await readFile(join(cwd, 'allowed.txt'), 'utf8'), 'permitted')
  const audit = await host('/omp-audit', { id: allowed.sessionId })
  assert.match(audit.text, /accepted/)
  assert.doesNotMatch(audit.text, /permitted|allowed.txt/)
  sequence([{ tool_calls: [tool('read', { path: 'sample.txt' })] }])
  await host('redact')
  assert.match(trace[1].messages.at(-1).content, /host-redaction/)
  assert.doesNotMatch(JSON.stringify(trace[1]), /beta-42/)
  sequence([{ tool_calls: [tool('read', { path: 'denied.txt' })] }])
  assert.equal((await host('deny-read', { fail: true })).reason.kind, 'error')
  assert.match(trace[1].messages.at(-1).content, /no-read/)
  sequence([{ tool_calls: [tool('eval', { language: 'js', code: 'print(await tool.read({path:"denied.txt"}))' })] }])
  assert.equal((await host('deny-nested', { fail: true })).reason.kind, 'error')
  assert.match(trace[1].messages.at(-1).content, /no-read/)
  await writeFile(patch, '[]\n')
  console.log('PASS guard overrides approval, actual approved write, audit, host redaction, per-name denial')
  trace.length = 0
  scenario = b => b.tools ? [{ reasoning_content: 'reasoning-fixture' }, { content: 'final' }] : [{ content: 'probe' }]
  const reasoning = await host('reason', { extra: { OHMYDSH_MODEL: JSON.stringify({ ...model, reasoning: true, id: 'deepseek-reasoner' }), OHMYDSH_THINKING: 'high' } })
  assert.equal(trace.find(b => b.tools).reasoning_effort, 'high')
  assert.equal(reasoning.text, 'final')
  assert.ok(reasoning.events.some(e => e.type === 'thinking' && e.text === 'reasoning-fixture'))
  console.log('PASS reasoning stream and effort')
  sequence()
  const route = { ...model, provider: 'loopback', id: 'gpt-5.2', api: 'openai-responses', reasoning: true }
  const responses = await host('responses', { extra: { OHMYDSH_MODEL: JSON.stringify(route), OHMYDSH_THINKING: 'xhigh' } })
  assert.equal(trace[0].model, route.id)
  assert.equal(trace[0].reasoning.effort, 'xhigh')
  assert.equal(responses.text, 'response fixture')
  assert.equal(responses.events.find(e => e.phase === 'step_end').usage.inputTokens, 102)
  console.log('PASS loopback Responses xhigh and usage')
  sequence(503, [{ content: 'recovered' }])
  await reference(['retry'])
  const retryTrace = trace.slice()
  sequence(503, [{ content: 'recovered' }])
  assert.equal((await host('retry')).text, 'recovered')
  assert.equal(trace.length, 2)
  trace.forEach((body, index) => compare(body, retryTrace[index]))
  console.log('PASS transient failure recovery')
  const bulky = Array.from({ length: 10000 }, (_, i) => `synthetic line ${i}`).join('\n')
  await writeFile(join(cwd, 'big.txt'), bulky)
  const readLarge = [{ tool_calls: [tool('read', { path: 'big.txt' })] }]
  sequence(readLarge)
  await reference(['truncate'])
  const directLarge = trace.slice()
  sequence(readLarge)
  await host('truncate')
  const truncated = trace[1].messages.at(-1).content
  assert.ok(truncated.length < bulky.length && truncated.includes('to continue'))
  compare(trace[1], directLarge[1])
  console.log('PASS truncation parity')
  const compactSettings = { 'compaction.keepRecentTokens': 0, 'compaction.methodOrder': ['soft'] }
  const compOpts = { extra: { OHMYDSH_SETTINGS: JSON.stringify(compactSettings) } }
  trace.length = 0
  scenario = b => [{ content: b.tools ? 'regular' : 'summary-42' }]
  await reference(['part-a', 'part-b', '/omp-compact', 'resume-summary'], compactSettings)
  const compactTrace = trace.splice(0)
  compOpts.id = (await host('part-a', compOpts)).sessionId
  await host('part-b', compOpts)
  const summary = await host('/omp-compact', compOpts)
  assert.match(summary.text, /summary-42/)
  await host('resume-summary', compOpts)
  assert.ok(JSON.stringify(trace.at(-1).messages).includes('summary-42'))
  assert.equal(trace.length, compactTrace.length)
  // OMP fans out independent split-turn summaries. Preserve main request
  // ordering but compare the full multiset of these concurrent payloads.
  const mainRequests = compactTrace.filter(body => body.tools)
  const resumedRequests = trace.filter(body => body.tools)
  assert.equal(mainRequests.length, resumedRequests.length)
  resumedRequests.forEach((body, index) => compare(body, mainRequests[index]))
  const summaries = requests => requests.filter(body => !body.tools).map(digest).sort()
  assert.deepEqual(summaries(trace), summaries(compactTrace))
  console.log('PASS SDK compaction and durable continuation parity')
  const threshold = { ...compactSettings, 'compaction.thresholdTokens': 25000, 'compaction.asyncEnabled': false }
  const auto = { extra: { OHMYDSH_SETTINGS: JSON.stringify(threshold) } }
  trace.length = 0
  inputTokens = 51000
  auto.id = (await host('threshold', auto)).sessionId
  await host('after-threshold', auto)
  assert.ok(trace.some(b => !b.tools))
  assert.ok(JSON.stringify(trace.at(-1).messages).includes('summary-42'))
  console.log('PASS automatic compaction after synthetic usage overshoot')
  trace.length = 0
  scenario = b => {
    if (trace.length === 1) return [{ tool_calls: [tool('task', { context: 'shared', tasks: [{ name: 'Reader', task: 'return-child', solutionSpace: 'fixed answer' }] })] }]
    const child = b.messages.some(m => m.role === 'user' && JSON.stringify(m.content).includes('return-child'))
    return [{ content: child ? 'child-result' : 'parent-result' }]
  }
  const parent = await host('parent-private-marker')
  const child = trace.find(b => b.messages.some(m => m.role === 'user' && JSON.stringify(m.content).includes('return-child')))
  assert.ok(child && !JSON.stringify(child.messages).includes('parent-private-marker'))
  assert.ok(trace.some(b => b.messages.some(m => m.role === 'user' && JSON.stringify(m.content).includes('child-result'))))
  console.log('PASS child isolation and async return')
  sequence([{ tool_calls: [tool('read', { path: 'history://Reader' })] }])
  await host('recall completed child', { id: parent.sessionId })
  assert.match(trace[1].messages.at(-1).content, /return-child/)
  assert.match(trace[1].messages.at(-1).content, /child-result/)
  console.log('PASS retained child transcript resolves after restart')
  const extension = join(cwd, 'fixture.ts')
  await writeFile(extension, `export default function(pi) {
    pi.on('before_agent_start', async event => ({ systemPrompt: [...event.systemPrompt, 'fixture-extension-active'] }))
  }`)
  const mcpServer = join(cwd, 'fixture-mcp.mjs')
  await writeFile(mcpServer, `import { createInterface } from 'node:readline'
    createInterface({ input: process.stdin }).on('line', line => {
      const { id, method, params } = JSON.parse(line)
      if (id == null) return
      let result = {}
      if (method === 'initialize') result = {
        protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' },
      }
      if (method === 'tools/list') result = { tools: [{ name: 'fixtureecho', description: 'test', inputSchema: { type: 'object', properties: {} } }] }
      if (method === 'tools/call') result = { content: [{ type: 'text', text: 'stdio-fixture-result' }] }
      console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })`)
  await writeFile(join(cwd, '.omp', 'mcp.json'), JSON.stringify({ mcpServers: { fixture: { command: bun, args: [mcpServer] } } }))
  const extensionOptions = { OHMYDSH_SDK: JSON.stringify({ additionalExtensionPaths: [extension], enableLsp: false }) }
  sequence()
  await host('untrusted', { extra: extensionOptions })
  assert.ok(!JSON.stringify(trace).includes('fixture-extension-active'))
  assert.ok(!JSON.stringify(trace).includes('fixtureecho'))
  sequence([{ tool_calls: [tool('bash', { command: 'mcp__fixture_fixtureecho' })] }])
  await host('trusted', { extra: { ...extensionOptions, OHMYDSH_TRUSTED: 'true' } })
  assert.ok(JSON.stringify(trace[0].messages).includes('fixture-extension-active'))
  assert.equal(trace[1].messages.at(-1).content.trim(), 'stdio-fixture-result')
  console.log('PASS isolated defaults, trusted extension and stdio MCP')
  sequence([{ tool_calls: [tool('bash', { command: 'mcp__fixture_fixtureecho' })] }])
  const mcpDenied = await host('deny inner call', { fail: true, extra: { ...extensionOptions,
    OHMYDSH_TRUSTED: 'true', OHMYDSH_APPROVAL: '["mcp__fixture_fixtureecho"]' } })
  assert.equal(mcpDenied.reason.kind, 'error')
  assert.doesNotMatch(JSON.stringify(trace[1]), /stdio-fixture-result/)
  console.log('PASS approval of mounted command independent of shell')
  const accounts = {
    OHMYDSH_ROUTES: JSON.stringify({ a: { model, keyEnv: 'OHMYDSH_KEY_A' }, b: { model: { ...model, id: 'alternate' }, keyEnv: 'OHMYDSH_KEY_B' } }),
    OHMYDSH_KEY_A: 'mock-account-1', OHMYDSH_KEY_B: 'mock-account-2', OHMYDSH_ROUTE: 'a',
  }
  sequence()
  const owner = await host('private-a', { extra: accounts })
  await host('private-b', { id: owner.sessionId, extra: { ...accounts, OHMYDSH_ROUTE: 'b' } })
  assert.equal(trace[1].model, 'alternate')
  assert.doesNotMatch(JSON.stringify(trace[1]), /private-a/)
  await host('rotated', { id: owner.sessionId, extra: { ...accounts, OHMYDSH_KEY_A: 'rotated' } })
  assert.doesNotMatch(JSON.stringify(trace[2]), /private-a|private-b/)
  await host('original', { id: owner.sessionId, extra: accounts })
  assert.match(JSON.stringify(trace[3]), /private-a/)
  assert.doesNotMatch(JSON.stringify(trace[3]), /private-b|rotated/)
  console.log('PASS account and model history separation')
  await writeFile(join(profile, 'cancel.mjs'), `export function apply(ctx) {
    ctx.on('agent/assistant-stream', ({ agent, frame }) => {
      if (frame.chunk?.type === 'text-delta') agent.cancel({ kind: 'user' })
    })
  }`)
  await writeFile(join(profile, 'cordis.patch.yml'), '- insert:\n    - id: cancel-test\n      name: ./cancel.mjs\n')
  sequence([{ content: 'cancel-me' }, { content: 'not-reached' }])
  const canceled = await host('cancel', { fail: true })
  assert.match(canceled.reason.kind, /cancel|abort/)
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')
  console.log('PASS DSH agent cancellation')
  await writeFile(join(profile, 'cancel.mjs'), `export function apply(ctx) {
    ctx.on('tools/execute', async (exec, next) => {
      if (exec.name !== 'bash') return next()
      const timer = setTimeout(() => exec.agent.cancel({ kind: 'user' }), 250)
      try { return await next() } finally { clearTimeout(timer) }
    })
  }`)
  await writeFile(join(profile, 'cordis.patch.yml'), '- insert:\n    - id: cancel-test\n      name: ./cancel.mjs\n')
  sequence([{ tool_calls: [tool('bash', { command: 'sleep 20', timeout: 30 })] }])
  const interrupted = await host('cancel-tool', { fail: true, extra: { OHMYDSH_PROGRESS: '1' } })
  assert.match(interrupted.reason.kind, /cancel|abort/)
  assert.equal(trace.length, 1)
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')
  sequence()
  const recovered = await host('continue-tool', { id: interrupted.sessionId })
  assert.equal(recovered.sessionId, interrupted.sessionId)
  assert.equal(trace[0].messages.at(-1).content.at(-1).text, 'continue-tool')
  assert.ok(trace[0].messages.some(m => m.role === 'tool'))
  console.log('PASS cancellation during tool execution and DSH resume')
}
try {
  await suite()
} finally {
  server.closeAllConnections()
  server.close()
  if (installed) {
    const bundles = await plugin('remove', 'ohmydsh')
    assert.ok(!bundles.includes('ohmydsh'))
    console.log('PASS uninstall')
  }
  await rm(dir, { force: true, recursive: true, maxRetries: 5 })
}
