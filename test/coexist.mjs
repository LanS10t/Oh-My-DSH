import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'

export async function coexist({ dir, cwd, dsh, model, start, launch, tool, sequence, trace, unpacked, freehand, reference, env: isolatedEnv }) {
  const F = 'dsh-full-freehand', O = 'ohmydsh'
  if (freehand) {
    const hash = createHash('sha256').update(await readFile(freehand)).digest('hex')
    assert.equal(hash, '06a0293b22d95c95257403ecec982107986f98eff169bfbb081ca7710ba8fa98')
    const stage = join(dir, 'freehand')
    await mkdir(stage)
    execFileSync('tar', ['-xzf', resolve(freehand), '-C', stage], { env: isolatedEnv, windowsHide: true })
    freehand = join(stage, 'package')
    const tree = join(freehand, 'node_modules')
    await symlink(resolve('node_modules'), tree, 'junction')
    assert.equal(await realpath(tree), resolve('node_modules'))
    assert.equal(JSON.parse(await readFile(join(freehand, 'package.json'))).version, '0.2.0')
  }
  const user = randomUUID(), marker = randomUUID()
  await writeFile(join(cwd, 'O.txt'), marker)
  const trigger = [{ tool_calls: [tool('read', { path: 'O.txt' })] }]
  const endpoint = { api: 'openai-completions', baseURL: model.baseUrl, apiKeyEnv: 'DSH_FF_SYNTHETIC', models: [
    { id: 'native-main', contextWindow: 128000 }, { id: 'native-alt', contextWindow: 128000 },
    { id: 'native-small', contextWindow: 128, maxTokens: 512 },
  ] }
  const isolated = id => ({ DSH_HOME: join(dir, id), OHMYDSH_STATE: join(dir, `${id}-state`), DSH_FF_SYNTHETIC: 'loopback-only' })
  async function install(env, profile, bundle, remove = false) {
    const args = remove ? ['remove', bundle] : ['add', bundle === F ? freehand : unpacked, '--ignore-scripts', '--offline']
    const result = await launch(dsh, ['plugin', '--profile', profile, ...args], env)
    assert.equal(result.code, 0, result.error.slice(-500))
  }
  async function turn(env, { profile = 'sdk-preset', preset = 'standard', provider = 'loopback',
    route = provider === O ? 'omp' : 'native-main', resume, text = 'continue', replies = [], failure } = {}) {
    const patch = [{ id: 'llm-pi-ai', config: { providers: { loopback: endpoint } } }]
    if (profile === 'sdk-preset') patch.push({ id: 'agent-preset-registry', config: { default: preset } })
    const file = join(dir, randomUUID() + '.yml')
    await writeFile(file, JSON.stringify(patch))
    const child = start(dsh, [profile, '--patch', file], env)
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const closed = new Promise(resolve => child.once('close', resolve))
    const events = []
    let id = 0, error = ''
    child.stderr.setEncoding('utf8').on('data', chunk => { error += chunk })
    const timer = setTimeout(() => child.stdin.end(), 30000)
    const sessionId = resume ?? `session-${randomUUID()}`
    const send = value => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n')
    async function rpc(method, params) {
      send({ id: ++id, method, params })
      for (;;) {
        const frame = await lines.next()
        assert.ok(!frame.done, error.slice(-420))
        const message = JSON.parse(frame.value)
        if (message.method === 'session.event') events.push(message.params.event)
        if (message.method === 'approval/request') send({ id: message.id, result: { outcome: 'rejected' } })
        if (!message.method && message.id === id) {
          assert.ok(!message.error, JSON.stringify(message.error))
          return
        }
      }
    }
    sequence(...replies)
    try {
      await rpc('initialize', { cwd, provider, model: route, approvalRequests: true })
      if (resume) await rpc('session/resume', { sessionId })
      await rpc('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text }] })
      await rpc('session/wait', { sessionId })
      const reason = events.findLast(e => e.type === 'turn/end')?.data.reason
      if (failure) {
        assert.equal(reason?.kind, 'error', JSON.stringify(reason))
        assert.match(JSON.stringify(reason), failure)
        if (reason.error.message.includes('OHMYDSH_DENIED')) {
          assert.equal(events.find(e => e.type === 'approval/decided')?.data.outcome, 'rejected')
          assert.equal(trace.length, 2)
        } else assert.equal(trace.length, 0, 'blocked route must not make even an auxiliary model call')
      } else assert.equal(reason?.kind, 'completed', JSON.stringify(reason))
      await rpc('shutdown', {})
      return sessionId
    } finally {
      child.stdin.end()
      assert.equal(await closed, 0, error.slice(-420))
      clearTimeout(timer)
    }
  }
  const native = isolated('native')
  const initial = await turn(native, { profile: 'sdk', text: user })
  await turn(native, { profile: 'sdk', route: 'native-alt', resume: initial })
  assert.ok(JSON.stringify(trace[0].messages).includes(user))
  await turn(native, { profile: 'sdk', route: 'native-small', resume: initial, text: 'do-not-replay', failure: /MODEL_SWITCH_COMPACTION_FAILED/ })
  await turn(native, { profile: 'sdk', route: 'native-alt', resume: initial })
  assert.ok(JSON.stringify(trace[0].messages).includes(user))
  assert.doesNotMatch(JSON.stringify(trace[0].messages), /do-not-replay/)
  console.log('PASS stock DSH capacity control: switch → insufficient capacity → original model and history')
  if (!freehand) return
  const original = await reference([], { 'tools.commands': false, 'tools.intentTracing': false, inlineToolDescriptors: 'off',
    'lsp.projectConfig': false, 'lsp.localBinaries': false }, { noContextFiles: true, skills: [], contextFiles: [], enableLsp: true, interactivePrompts: true },
    { ...model, id: 'native-main', input: ['text'] })
  function checkFreehand(row) {
    assert.equal(row.model, 'native-main')
    const definitions = new Map(row.tools.map(t => [t.function.name, t.function]))
    assert.deepEqual([...definitions.keys()].sort(), original.definitions.map(t => t.name).sort())
    for (const expected of original.definitions) {
      const actual = definitions.get(expected.name)
      assert.equal(actual.description, expected.description, expected.name)
      assert.deepEqual(actual.parameters, expected.parameters, expected.name)
    }
  }
  for (const order of [[F, O], [O, F]]) {
    const env = isolated(`mixed-${order[0]}`)
    for (const bundle of order) await install(env, 'sdk-preset', bundle)
    const roster = await launch(dsh, ['sdk-preset', '--dump-config'], env)
    assert.equal(roster.code, 0)
    for (const name of [F, O, 'standard']) assert.ok(roster.out.includes(`preset-${name}`))
    const omp = { provider: O, preset: O }
    const old = await turn({ ...env, OHMYDSH_APPROVAL: '["write"]' }, { ...omp, text: user, replies: [trigger] })
    assert.equal(trace[1].messages.at(-1).content, marker)
    const ff = await turn(env, { preset: F, text: 'freehand-origin' })
    checkFreehand(trace[0])
    assert.ok(!JSON.stringify(trace).includes(user))
    await turn(env, { replies: [[{ tool_calls: [tool('read', { file_path: 'O.txt' })] }]] })
    assert.ok(trace[0].tools.length > 1 && trace[0].model === 'native-main')
    assert.ok(JSON.stringify(trace.at(-1).messages).includes(marker))
    assert.ok(!JSON.stringify(trace[0].messages).includes(user))
    for (const mismatch of [{ provider: O }, { preset: F, provider: O }, { resume: ff, provider: O }]) {
      const failure = mismatch.preset === F || mismatch.resume === ff ? /ODSH_PRESET|模型 ohmydsh\/omp 不可用/ : /ODSH_PRESET/
      await turn(env, { ...mismatch, text: 'do-not-replay', failure })
    }
    await turn(env, { resume: old, provider: O, preset: F })
    assert.ok(JSON.stringify(trace[0].messages).includes(marker))
    assert.doesNotMatch(JSON.stringify(trace), /do-not-replay/)
    await turn(env, { ...omp, resume: old, replies: [[{ tool_calls: [tool('write', { path: 'mixed-denied.txt', content: 'unexpected' })] }]], failure: /OHMYDSH_DENIED/ })
    await assert.rejects(readFile(join(cwd, 'mixed-denied.txt')), { code: 'ENOENT' })
    await turn(env, { resume: ff, preset: O })
    checkFreehand(trace[0])
    assert.match(JSON.stringify(trace[0].messages), /freehand-origin/)
    assert.doesNotMatch(JSON.stringify(trace), /do-not-replay/)
    await install(env, 'sdk', O)
    const sdk = { provider: O, profile: 'sdk' }
    const other = await turn(env, sdk)
    await install(env, 'headless', F)
    await turn(env, { ...sdk, resume: other })
    assert.equal(trace[0].model, model.id)
    await install(env, 'headless', F, true)
    await turn(env, { ...sdk, resume: other })
    await turn(env, { ...sdk, resume: ff, failure: /ODSH_PRESET/ })
    await turn(env, { preset: F, resume: other, failure: /ODSH_PRESET/ })
    await turn(env, { preset: F, resume: ff })
    assert.match(JSON.stringify(trace[0].messages), /freehand-origin/)
    await install(env, 'sdk-preset', order[0], true)
    if (order[0] === F) {
      await turn(env, { ...omp, resume: old })
      assert.ok(JSON.stringify(trace[0].messages).includes(marker))
    } else {
      await turn(env, { preset: F, resume: ff })
      checkFreehand(trace[0])
    }
    await install(env, 'sdk-preset', order[1], true)
    await install(env, 'sdk', O, true)
    console.log(`PASS ${order.join(' → ')}: three presets, prior selection, isolated profile, mismatch rejection, uninstall`)
  }
}
