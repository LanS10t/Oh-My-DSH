import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { historySettings, rootCards, historyBatch } from '../src/history.mjs'
import { journal } from '../src/journal.mjs'

const agent = id => ({ session: { id } })
test('history consent needs the notice and follows only the same session, not a model or sibling', async t => {
  const home = await mkdtemp(join(tmpdir(), 'omp-history-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const config = { profile: 'sdk-preset', home, stateDir: home, approvalTools: ['read'], host: {}, selected: 'local/a' }
  const load = a => journal(config, a, home)
  const choose = historySettings(), a = agent('a'), b = agent('b')
  await choose(a, await load(a), 'on')
  assert.equal((await load(a)).hasRecord, false)
  await (await load(a)).begin()
  await (await load(b)).begin()
  const notice = await choose(a, await load(a), 'on')
  assert.match(notice, /续聊、换模型或导出/)
  assert.equal((await load(a)).syncHistory, false)
  const code = notice.match(/\/omp-sync (on \d+)/)[1]
  await choose(b, await load(b), code)
  assert.equal((await load(b)).syncHistory, false)
  await choose(a, await load(a), code)
  config.selected = 'local/b'
  config.approvalTools = []
  const resumed = agent('a')
  assert.equal((await load(resumed)).syncHistory, true)
  await choose(resumed, await load(resumed), 'off')
  await choose(a, await load(a), code)
  const after = await load(a)
  assert.equal(after.syncHistory, false)
  assert.deepEqual(after.inherited, ['read'])
})

function fixture(signal = new AbortController().signal) {
  const events = [{ type: 'step/start', data: { turn: 4, step: 1 } }]
  const session = { get seq() { return events.length }, eventAt: i => events[i], append: list => events.push(...list) }
  const saved = []
  const batch = historyBatch(session, { async saveImages(images) {
    saved.push(...images)
    return images.map(() => ({ attachmentId: 'image-ref' }))
  } }, signal)
  const publish = rootCards(card => batch.receive(card))
  const start = (id, name) => publish({ role: 'assistant', model: 'm', provider: 'p', content: [
    { type: 'toolCall', id, name, arguments: { path: '/private/file.png' } },
  ] })
  const finish = (id, toolName, isError = false) => publish({ role: 'toolResult', toolName, toolCallId: id, isError,
    details: { op: 'init', phases: [{ name: 'private', tasks: [{ status: 'in_progress', content: 'private' }] }] },
    content: [{ type: 'text', text: 'private' }, { type: 'image', data: 'AQI=', mimeType: 'image/png' }] })
  const allow = (toolCallId, tool) => batch.approve({ tool, wire: tool, toolCallId })
  return { batch, start, finish, allow, saved, events }
}

test('only a successful root pair with a fresh host grant publishes; no duplicate, paths or raw text', async () => {
  const { batch, start, finish, allow, saved, events } = fixture()
  start('denied', 'read'); finish('denied', 'read')
  allow('nested', 'read'); finish('nested', 'read')
  start('error', 'read'); allow('error', 'read'); finish('error', 'read', true)
  for (const name of ['todo', 'read']) {
    start(name, name); allow(name, name); finish(name, name); finish(name, name)
  }
  await batch.commit()
  assert.deepEqual(saved.map(x => [...x.data]), [[1, 2]])
  assert.deepEqual(events.slice(1).map(([type]) => type), ['assistant/message', 'tool/call', 'tool/result', 'assistant/message', 'tool/call', 'tool/result'])
  for (const index of [1, 4]) {
    const [assistant, call, result] = events.slice(index, index + 3).map(([, data]) => data)
    assert.equal(assistant.message.content[0].id, call.callId)
    assert.equal(call.callId, result.message.toolCallId)
  }
  assert.match(JSON.stringify(events), /第 1 项：进行中/)
  assert.match(JSON.stringify(events), /image-ref/)
  assert.doesNotMatch(JSON.stringify(events), /private|AQI=/)
})

test('aborted turns and replaced steps cannot publish a partial pair', async () => {
  for (const abort of [true, false]) {
    const controller = new AbortController()
    const { batch, start, finish, allow, events } = fixture(controller.signal)
    start('1', 'todo'); allow('1', 'todo'); finish('1', 'todo')
    if (abort) controller.abort()
    else events.push({ type: 'step/end' })
    await assert.rejects(batch.commit(), abort ? { name: 'AbortError' } : /步骤已改变/)
    assert.equal(events.some(Array.isArray), false)
  }
})
