import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

// A native stdio client. All fixture approvals are scoped to the exact
// synthetic request, not a profile-level allow or a fake DSH service.
export function sdkClient(start, cwd) {
  return async function client(extra, exercise, { eof = false, directory = cwd, resume, decide, provider = 'ohmydsh', model = 'omp' } = {}) {
    const child = start(extra)
    const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const sessionId = resume ?? 'session-' + randomUUID()
    let id = 0, diagnostics = '', outcome = 'rejected'
    const events = []
    const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
    child.stderr.setEncoding('utf8').on('data', data => { diagnostics += data })
    const timer = setTimeout(() => child.kill(), 60000)
    const closed = new Promise(resolve => child.once('close', resolve))
    async function rpc(method, params) {
      send({ id: ++id, method, params })
      for (;;) {
        const line = await output.next()
        assert.ok(!line.done, diagnostics.slice(-400))
        const message = JSON.parse(line.value)
        if (message.method === 'session.event') events.push(message.params.event)
        else if (message.method === 'approval/request') {
          assert.equal(message.params.sessionId, sessionId)
          if (decide) send({ id: message.id, result: { outcome: decide(message.params) } })
          else {
            assert.equal(message.params.toolName, 'write')
            assert.match(message.params.reason, /sdk-file.txt/)
            send({ id: message.id, result: { outcome } })
          }
        } else if (message.method === 'user-question/ask') {
          const [question] = message.params.questions
          assert.ok(question.options.some(option => option.label === 'Blue'))
          send({ id: message.id, result: { answers: [{ id: question.id, selected: ['Blue'] }] } })
        } else if (message.id === id && !message.method) {
          assert.ok(!message.error, JSON.stringify(message.error))
          return message.result
        }
      }
    }
    async function turn(text, decision, expected = 'completed') {
      outcome = decision ?? 'rejected'
      events.length = 0
      await rpc('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text }] })
      await rpc('session/wait', { sessionId })
      const reason = events.findLast(e => e.type === 'turn/end')?.data.reason
      if (typeof expected === 'function') expected(reason)
      else assert.equal(reason?.kind, expected, JSON.stringify(reason))
      return events.findLast(e => e.type === 'assistant/message')?.data.message.content.at(-1)?.text
    }
    try {
      await rpc('initialize', { cwd: directory, provider, model, approvalRequests: true, capabilities: { userQuestions: true } })
      if (resume) await rpc('session/resume', { sessionId })
      await exercise(turn, events, { rpc, sessionId })
    } finally {
      try { if (!eof) await rpc('shutdown', {}) } finally {
        const begin = Date.now()
        child.stdin.end()
        const code = await closed
        clearTimeout(timer)
        assert.equal(code, 0, diagnostics.slice(-500))
        assert.ok(Date.now() - begin < 12000, 'SDK did not exit after transport closure')
      }
    }
  }
}

export async function sdkChecks({ start, cwd, tool, sequence, trace, server }) {
  const client = sdkClient(start, cwd)
  const call = (name, args) => [{ tool_calls: [tool(name, args)] }]
  const lastResult = () => trace.at(-1).messages.findLast(m => m.role === 'tool').content
  const pidFile = join(cwd, 'worker.pid')
  const witness = join(cwd, 'worker-witness.ts')
  await writeFile(witness, `import { writeFileSync } from 'node:fs'
    export default function(pi) {
      pi.on('before_agent_start', () => {
        if (process.env.OHMYDSH_API_KEY || process.env.OHMYDSH_MODEL) throw new Error('ambient model configuration leaked')
        writeFileSync('worker.pid', String(process.pid))
      })
    }`)
  const inspect = { OHMYDSH_TRUSTED: 'true', OHMYDSH_SDK: JSON.stringify({ enableMCP: false, enableLsp: false, additionalExtensionPaths: [witness] }) }
  // Signal 0 only observes a fixture's own PID; it cannot terminate a reused PID.
  const exited = pid => assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  const otherWorkspace = join(cwd, '..', 'separate-workspace')
  await mkdir(otherWorkspace)
  sequence()
  await client(inspect, async turn => {
    await turn('owner-one')
    const first = Number(await readFile(pidFile))
    assert.ok(first > 0)
    let second
    await client(inspect, async other => {
      await other('owner-two')
      second = Number(await readFile(join(otherWorkspace, 'worker.pid')))
      assert.notEqual(first, second)
      assert.doesNotMatch(JSON.stringify(trace.at(-1)), /owner-one/)
    }, { eof: true, directory: otherWorkspace })
    exited(second)
    await turn('survived')
    assert.equal(Number(await readFile(pidFile)), first)
    assert.doesNotMatch(JSON.stringify(trace.at(-1)), /owner-two/)
  }, { eof: true })
  exited(Number(await readFile(pidFile)))
  console.log('PASS pure EOF reaps only the owning SDK worker, sibling still resident')
  sequence([{ content: 'cancel-me' }, { content: 'never' }])
  let disconnected
  await client(inspect, async (_turn, _events, { rpc, sessionId }) => {
    const started = once(server, 'request', { signal: AbortSignal.timeout(15000) })
    await rpc('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: 'EOF while streaming' }] })
    const [, response] = await started
    disconnected = once(response, 'close', { signal: AbortSignal.timeout(12000) })
  }, { eof: true })
  await disconnected
  exited(Number(await readFile(pidFile)))
  console.log('PASS active EOF stops worker and cuts the provider stream')
  await client({ OHMYDSH_INTERACTIVE: '1', OHMYDSH_APPROVAL: '["write"]' }, async (turn, events) => {
    sequence(call('eval', { language: 'js', code: 'var fixtureNumber = 42; print(fixtureNumber)' }))
    await turn('hold state')
    assert.equal(lastResult(), '42')
    const tree = JSON.parse(await turn('/omp-tree'))
    sequence(call('eval', { language: 'js', code: 'print(fixtureNumber * 2)' }))
    await turn('reuse state')
    assert.equal(lastResult(), '84')
    assert.ok(trace[0].messages.some(m => m.role === 'tool' && m.content === '42'))
    const count = trace.length
    assert.ok(JSON.parse(await turn('/omp-tools')).active.includes('ask'))
    assert.ok(JSON.parse(await turn('/omp-context')).usage.tokens > 0)
    assert.match(await turn('/omp-export'), /reuse state/)
    await turn('/omp-branch ' + tree.leaf)
    assert.equal(trace.length, count)
    sequence(call('ask', { html: '<form><fieldset><legend>Select color</legend><label><input type="radio" name="color" value="red">Red</label><label><input type="radio" name="color" value="blue">Blue</label></fieldset></form>' }))
    await turn('select')
    assert.doesNotMatch(JSON.stringify(trace[0].messages), /reuse state/)
    assert.match(lastResult(), /"color": "blue"/)
    const target = join(cwd, 'sdk-file.txt')
    const write = call('write', { path: 'sdk-file.txt', content: 'approved' })
    sequence(write)
    await turn('reject', 'rejected', 'error')
    await assert.rejects(readFile(target), { code: 'ENOENT' })
    assert.equal(events.find(e => e.type === 'approval/decided').data.outcome, 'rejected')
    sequence(write)
    await turn('approve', 'allowed-once')
    assert.equal(events.find(e => e.type === 'approval/decided').data.outcome, 'allowed-once')
    assert.equal(await readFile(target, 'utf8'), 'approved')
    console.log('PASS resident JS kernel 42→84, branch, export, SDK ask and audited reject/approve')
  })
  await client({
    OHMYDSH_SETTINGS: JSON.stringify({ 'checkpoint.enabled': true, 'astGrep.enabled': true, 'compaction.experimentalContextManagement': true }),
    OHMYDSH_SDK: JSON.stringify({ toolNames: ['read', 'glob', 'grep', 'checkpoint', 'ast_grep', 'context_notes', 'new_context'], restrictToolNames: true }),
  }, async turn => {
    const all = JSON.parse(await turn('/omp-tools')).active
    assert.ok(all.includes('rewind') && !all.includes('write'))
    await writeFile(join(cwd, 'math.js'), 'const answer = sum(2, 3);\n')
    sequence(call('ast_grep', { path: 'math.js', pat: 'sum($A, $B)' }))
    await turn('syntax')
    assert.match(lastResult(), /sum\(2, 3\)/)
    sequence(call('context_notes', { text: 'note-77' }))
    await turn('save note')
    sequence(call('context_notes', {}))
    await turn('recall note')
    assert.match(lastResult(), /note-77/)
    sequence(call('checkpoint', { goal: 'inspect local file' }), call('read', { path: 'math.js' }), call('rewind', { report: 'verified-report' }))
    await turn('explore')
    assert.match(JSON.stringify(trace.at(-1).messages), /verified-report/)
    console.log('PASS restricted SDK AST, context notes, checkpoint and rewind')
  })
}
