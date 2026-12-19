import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'

export async function recoveryChecks({ client, sequence, host, cwd, trace, tool, respond }) {
  const cell = code => [{ tool_calls: [tool('eval', { language: 'js', code })] }]
  const end = [{ content: 'done' }]
  const result = () => trace.at(-1).messages.findLast(m => m.role === 'tool').content
  const countNotices = () => JSON.stringify(trace[0].messages).match(/ODSH_RECOVERY/g)?.length ?? 0
  let owner
  const target = join(cwd, 'once.txt')
  const first = cell('var onceValue = 17; await tool.write({path:"once.txt",content:"created"}); print(onceValue)')
  sequence(first, end)
  await client({}, async (turn, _, { sessionId }) => {
    owner = sessionId
    await turn('save variable and file')
    assert.equal(result().trim(), '17')
    assert.equal(await readFile(target, 'utf8'), 'created')
    await writeFile(target, 'later state')
    sequence(cell('print(onceValue + 2)'), end)
    await turn('warm continuation')
    assert.equal(result().trim(), '19')
    assert.equal(countNotices(), 0)
  }, { eof: true })
  await client({}, async turn => {
    assert.match(await turn('/omp-status'), /ODSH_RECOVERY/)
    sequence(cell('print(typeof onceValue)'), end)
    await turn('cold continuation')
    assert.equal(countNotices(), 1)
    assert.equal(result().trim(), 'undefined')
    assert.equal(await readFile(target, 'utf8'), 'later state')
    sequence(end)
    await turn('next warm request')
    assert.equal(countNotices(), 1, 'previous notice retained but not duplicated')
  }, { resume: owner })
  sequence(cell('var previous = 33; print(previous)'), end)
  const { sessionId: id } = await host('headless cell')
  assert.match((await host('/omp-status', { id })).text, /ODSH_RECOVERY/)
  sequence(cell('print(typeof previous)'), end)
  const cold = await host('headless next', { id, extra: { OHMYDSH_PROGRESS: '1' } })
  assert.equal(result().trim(), 'undefined')
  assert.match(cold.diagnostics, /ODSH_RECOVERY/)
  assert.equal(countNotices(), 1)
  console.log('PASS warm SDK state, cold SDK/headless notices and no replay of nested writes')

  // Crash boundary: an acknowledged write and a launched child whose model
  // response never completes. The next client must not replay either call.
  const interrupted = Promise.withResolvers()
  let job, stage = 0
  respond(body => {
    const isChild = body.messages.some(m => m.role === 'user' && JSON.stringify(m.content).includes('hold-child-request'))
    if (isChild) {
      interrupted.resolve()
      return [{ content: 'cancel-me' }, { content: 'not reached' }]
    }
    switch (++stage) {
      case 1: return [{ tool_calls: [tool('write', { path: 'durable.txt', content: 'first version' })] }]
      case 2: return [{ tool_calls: [tool('task', { context: 'local', tasks: [{ name: 'Pending', task: 'hold-child-request', solutionSpace: 'fixed' }] })] }]
      default: return [{ tool_calls: [tool('wait', {})] }]
    }
  })
  await client({}, async (_turn, _events, { sessionId, rpc }) => {
    job = sessionId
    await rpc('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: '启动后停在子任务' }] })
    const timeout = setTimeout(() => interrupted.reject(new Error('child not started')), 20000)
    try { await interrupted.promise } finally { clearTimeout(timeout) }
  }, { eof: true })
  const file = join(cwd, 'durable.txt')
  assert.equal(await readFile(file, 'utf8'), 'first version')
  await writeFile(file, 'changed independently')
  sequence(end)
  await client({}, async turn => {
    assert.match(await turn('/omp-status'), /ODSH_RECOVERY/)
    await turn('只核实已有工作')
    assert.equal(countNotices(), 1)
    assert.equal(trace.length, 1)
    assert.ok(trace[0].messages.some(m => m.role === 'tool' && m.content.includes('durable.txt')))
    assert.equal(await readFile(file, 'utf8'), 'changed independently')
  }, { resume: job })
  console.log('PASS interrupted child, preserved receipt and no retry of side effects')
}
