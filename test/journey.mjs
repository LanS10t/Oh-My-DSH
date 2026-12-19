import assert from 'node:assert/strict'
import { readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

// A single synthetic job. The child and parent rendezvous at the model server:
// the parent requests wait while the child still needs its actual tool result.
export async function journeyChecks({ cwd, client, host, reference, respond, digest, tool }) {
  const prompts = ['执行多步核验，子任务单独读取证据。', '压缩后继续核对暂存数据。', '重启后核对交付物和子任务记录。']
  const settings = {
    'compaction.methodOrder': ['soft'], 'compaction.thresholdTokens': 25000,
    'compaction.asyncEnabled': false, 'compaction.keepRecentTokens': 0,
    'todo.reminders': false, 'checkpoint.enabled': true, 'astGrep.enabled': true,
  }
  const extra = { OHMYDSH_SETTINGS: JSON.stringify(settings) }
  const source = randomUUID(), secret = randomUUID()
  await writeFile(join(cwd, 'source.txt'), source)
  await writeFile(join(cwd, 'child.txt'), secret)
  const report = join(cwd, 'report.txt')
  const local = 'local://journey/receipt.txt'
  const summary = '核验摘要'
  const childPrompt = '单独读取 child.txt 后回报。'
  const lastTool = body => body.messages.findLast(m => m.role === 'tool')?.content
  const userText = body => body.messages.filter(m => m.role === 'user').map(m => JSON.stringify(m.content)).join('\n')
  const has = (body, token) => JSON.stringify(body.messages).includes(token)
  const text = content => [{ content }]
  const run = async mode => {
    await rm(report, { force: true })
    const rows = [], problems = []
    let parent = 0, child = 0, compact = 0, resumed = 0, restart = 0, once = 0
    const firstRead = Promise.withResolvers()
    const waitIssued = Promise.withResolvers()
    const rendezvous = promise => Promise.race([promise, new Promise(resolve => {
      const timeout = setTimeout(() => { problems.push('parent/child timeout'); resolve() }, 8000).unref()
      promise.then(() => clearTimeout(timeout))
    })])
    function expect(ok, reason) { if (!ok) problems.push(reason) }
    respond(async body => {
      const user = userText(body)
      const row = { body, key: '' }
      rows.push(row)
      const call = (name, args) => {
        const invocation = tool(name, args)
        invocation.id = `call_${row.key}`
        return [{ tool_calls: [invocation] }]
      }
      if (!body.tools) {
        row.key = `compact${++compact}`
        // The fixture can summarize only material OMP actually supplied.
        return text([summary, has(body, source) && source, has(body, secret) && secret].filter(Boolean).join(' '))
      }
      if (user.includes(prompts[2])) {
        row.key = `restart${++restart}`
        if (restart === 1) {
          expect(has(body, summary) && has(body, source) && has(body, secret), 'lost summary after restart')
          return call('read', { path: 'report.txt' })
        }
        if (restart === 2) {
          expect(lastTool(body)?.includes(source) && lastTool(body)?.includes(secret), 'report content missing')
          return call('read', { path: 'history://Verifier' })
        }
        if (restart === 3) {
          expect(lastTool(body)?.includes(secret), 'missing child transcript')
          return call('read', { path: 'agent://Verifier' })
        }
        expect(lastTool(body)?.trim() === `独立结果 ${secret}`, 'agent:// lost published result after restart')
        return text('交付核验完成')
      }
      if (user.includes(prompts[1])) {
        row.key = `resume${++resumed}`
        if (resumed === 1) {
          expect(has(body, summary) && has(body, source) && has(body, secret), 'summary absent at continuation')
          return call('read', { path: local })
        }
        if (resumed === 2) {
          expect(lastTool(body)?.includes(source), 'missing local receipt')
          once++
          return call('write', { path: 'report.txt', content: `verified:${source}:${secret}` })
        }
        return text('已持久化交付物')
      }
      if (user.includes(childPrompt) && !user.includes(prompts[0])) {
        row.key = `child${++child}`
        expect(!has(body, source), 'child inherited parent-only receipt')
        if (child === 1) {
          firstRead.resolve()
          await rendezvous(waitIssued.promise)
          return call('read', { path: 'child.txt' })
        }
        expect(lastTool(body)?.includes(secret), 'child actual read missing')
        return text(`独立结果 ${secret}`)
      }
      row.key = `parent${++parent}`
      switch (parent) {
        case 1: return call('todo', { op: 'init', list: [{ phase: '检查', items: ['验证收据'] }] })
        case 2: return call('read', { path: 'source.txt' })
        case 3: return 503
        case 4:
          expect(lastTool(body)?.includes(source), 'retry lost read result')
          return call('write', { path: local, content: source })
        case 5: return { deltas: call('task', { context: '独立核验', tasks: [{ name: 'Verifier', task: childPrompt, solutionSpace: '只读取文件' }] }), tokens: 51000 }
        case 6:
          await rendezvous(firstRead.promise)
          expect(!has(body, secret), 'child was not pending')
          waitIssued.resolve()
          return call('wait', {})
        case 7:
          expect(has(body, secret), 'wait did not deliver the child result')
          return call('read', { path: 'missing-journey.txt' })
        case 8:
          expect(lastTool(body)?.includes('not found'), 'missing error feedback')
          return call('todo', { op: 'done', task: '验证收据' })
        case 9: return { deltas: text('进度已记录'), tokens: 51000 }
        default: return text('收尾')
      }
    })
    if (mode === 'original') await reference(prompts, settings)
    if (mode === 'sdk') {
      let resume
      await client(extra, async (turn, _, { sessionId }) => {
        resume = sessionId
        await turn(prompts[0])
        await turn(prompts[1])
      }, { eof: true })
      await client(extra, async turn => { await turn(prompts[2]) }, { resume, eof: true })
    }
    if (mode === 'headless') {
      let id
      for (const prompt of prompts) id = (await host(prompt, { id, extra })).sessionId
    }
    const find = key => rows.find(r => r.key === key).body
    expect(digest(find('parent3')) === digest(find('parent4')), '503 changed request')
    expect(child === 2 && compact > 0 && once === 1, 'unexpected job or write count')
    expect(rows.filter(r => r.key.startsWith('compact')).some(r => has(r.body, source)), 'summarizer missing evidence')
    expect(rows.filter(r => r.key.startsWith('compact')).some(r => has(r.body, secret)), 'summarizer missing child delivery')
    console.log('journey', mode, rows.map(r => r.key).join(','), problems)
    assert.deepEqual(problems, [])
    assert.equal(await readFile(report, 'utf8'), `verified:${source}:${secret}`)
    return rows
  }
  const original = await run('original')
  // Time varies. A parked transcript is not an idle live process: report
  // this as a semantic difference, never as an equivalent request.
  function comparable(body) {
    const json = JSON.stringify(body, (_, v) => typeof v !== 'string' ? v : v
      .replace(/duration="[\d.]+(?:ms|s)"/g, 'duration="<elapsed>"')
      .replace(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}–\d{2}:\d{2}/g, '<interval>')
      .replace(/(#\d+ · )\d{2}:\d{2}( · )/g, '$1<clock>$2'))
    return digest(json)
  }
  for (const mode of ['sdk', 'headless']) {
    const actual = await run(mode)
    const active = rows => rows.filter(r => r.body.tools).map(r => r.key).sort()
    assert.deepEqual(active(actual), active(original))
    const lifetimeDeltas = []
    for (const { key, body } of actual.filter(row => row.body.tools)) {
      const before = original.find(row => row.key === key).body
      assert.equal(digest(body.tools), digest(before.tools), `${mode} ${key}: tool definitions`)
      assert.deepEqual(body.messages.map(m => m.role), before.messages.map(m => m.role), `${mode} ${key}: roles`)
      if (key === 'restart3' || key === 'restart4') {
        const select = row => row.messages.find(m => m.tool_call_id === 'call_restart2')?.content
        assert.match(select(before), /# Verifier \(idle\)/)
        assert.match(select(body), /# Verifier \(parked\)/)
        assert.notEqual(comparable(body), comparable(before))
        lifetimeDeltas.push(key)
        continue
      }
      assert.equal(comparable(body), comparable(before), `${mode} ${key}: normalized wire payload`)
    }
    const summaries = rows => rows.filter(row => !row.body.tools).map(row => comparable(row.body)).sort()
    assert.deepEqual(summaries(actual), summaries(original), `${mode} summary inputs`)
    const equal = actual.filter(r => original.some(o => digest(o.body) === digest(r.body))).length
    console.log(`${mode}: ${equal}/${actual.length} exact, ${actual.length - lifetimeDeltas.length}/${actual.length} after time only; semantic differences: ${lifetimeDeltas.join(',')} idle→parked; summary requests ${summaries(actual).length}`)
    console.log(`PASS ${mode}: pending child → wait → error → compaction → restart with receipt and transcript`)
  }

  // Explicit context rollover is a separate upstream branch, not soft
  // compaction. The next provider request must retain the notebook itself.
  const notes = 'notebook-' + randomUUID()
  const rolloverSettings = { 'compaction.experimentalContextManagement': true, 'compaction.enabled': false, 'compaction.keepRecentTokens': 0 }
  const restricted = { toolNames: ['context_notes', 'new_context', 'read', 'grep'], restrictToolNames: true }
  const options = { OHMYDSH_SETTINGS: JSON.stringify(rolloverSettings), OHMYDSH_SDK: JSON.stringify(restricted) }
  async function rollover(mode) {
    const rows = []
    respond(body => {
      rows.push(body)
      if (rows.length === 1) return [{ tool_calls: [tool('context_notes', { text: notes })] }]
      if (rows.length === 2) return [{ tool_calls: [tool('new_context', {})] }]
      return text('已核实笔记')
    })
    const prompts = ['保存笔记并切换上下文', '重启后继续核验笔记']
    if (mode === 'original') await reference(prompts, rolloverSettings, restricted)
    else {
      const first = await host(prompts[0], { extra: options })
      await host(prompts[1], { extra: options, id: first.sessionId })
    }
    const final = rows.at(-1)
    assert.ok(has(final, notes))
    assert.ok(has(final, '<experimental-context-notes>'))
    return rows
  }
  const originalWindow = await rollover('original')
  const restoredWindow = await rollover('headless')
  assert.deepEqual(restoredWindow.map(digest), originalWindow.map(digest))
  console.log(`PASS explicit new_context: ${originalWindow.length} stock requests and retained notebook after restart`)
}
