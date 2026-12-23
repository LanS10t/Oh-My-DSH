import { randomInt, randomUUID } from 'node:crypto'

const states = new Map([['pending', '待办'], ['in_progress', '进行中'], ['completed', '已完成']])
const actions = new Set(['init', 'start', 'append', 'done', 'rm', 'drop', 'view'])
const warning = '仅同步开启后本会话成功的顶层 Todo 状态和 read 返图。续聊、换模型或导出可能包含这些内容。关闭不删除已存记录。'

// Confirmation belongs to the live Agent, never to a prompt saved in another session.
export function historySettings() {
  const pending = new WeakMap()
  return async (agent, log, input) => {
    const expected = pending.get(agent)
    pending.delete(agent)
    // rc.4 hides command results on a blank page and collapses them in chat.
    // Require the specific confirmation shown below the disclosure, not a blind "on".
    if (!log.hasRecord) return '暂无会话审批记录，不更改同步设置。请先正常对话一轮，再展开 /omp-sync 的回执。'
    if (input === 'off') {
      await log.begin(false)
      return '已关闭同步，不再新增。关闭不删除已存记录。'
    }
    if (expected && input === expected) {
      await log.begin(true)
      return `已开启同步。${warning}`
    }
    if (log.syncHistory) return `同步已开启。${warning}\n关闭：/omp-sync off`
    const confirmation = `on ${randomInt(100000, 1000000)}`
    pending.set(agent, confirmation)
    return `同步 Todo 和读取的图片到 DSH 历史：已关闭（默认）。\n${warning}\n确认开启：/omp-sync ${confirmation}　关闭：/omp-sync off`
  }
}

// Consume only new root Session events. A nested eval, mounted command or subagent
// may also pass through the approval channel, but has no matching root pair.
export function rootCards(send) {
  const calls = new Map()
  return message => {
    if (message.role === 'assistant') {
      for (const block of message.content) {
        if (block.type === 'toolCall' && (block.name === 'todo' || block.name === 'read')) {
          calls.set(block.id, { name: block.name, provider: message.provider, model: message.model })
        }
      }
    } else if (message.role === 'toolResult') {
      const id = message.toolCallId
      const call = calls.get(id)
      if (!call) return
      calls.delete(id)
      if (message.isError || call.name !== message.toolName) return
      if (call.name === 'todo') {
        const { op, phases } = message.details ?? {}
        if (!actions.has(op) || !Array.isArray(phases)) return
        // Titles, notes and the raw call may contain paths or other private text.
        const items = phases.flatMap(phase => phase.tasks.map(item => item.status))
        if (items.every(state => states.has(state))) send({ type: 'history', id, ...call, op, items })
      } else {
        const images = message.content.filter(block => block.type === 'image').map(({ data, mimeType }) => ({ data, mimeType }))
        if (images.length) send({ type: 'history', id, ...call, images })
      }
    }
  }
}

function position(session) {
  for (let i = session.seq - 1; i >= 0; i--) {
    const event = session.eventAt(i)
    if (event.type === 'step/start') return event.data
    if (event.type === 'step/end' || event.type === 'turn/end') break
  }
}

function todoText(items) {
  const done = items.filter(state => state === 'completed').length
  return [`已完成 ${done}/${items.length}`, ...items.map((state, i) => `第 ${i + 1} 项：${states.get(state)}`)].join('\n')
}

// DSH rc.4 consumes tool/result only on the append surface. Commit the redacted
// pair atomically to the originating step, never yield a call to the tool runner.
export function historyBatch(session, attachments, signal) {
  const step = position(session)
  const grants = new Map()
  const cards = []
  return {
    approve(frame) {
      if (frame.toolCallId && frame.tool === frame.wire) grants.set(frame.toolCallId, frame.tool)
    },
    receive(card) {
      if (grants.get(card.id) !== card.name) return
      grants.delete(card.id)
      cards.push(card)
    },
    async commit() {
      if (!cards.length) return
      const events = []
      for (const card of cards) {
        signal.throwIfAborted()
        const { name, provider, model } = card
        const callId = randomUUID()
        const args = JSON.stringify(name === 'todo' ? { op: card.op } : {})
        const content = name === 'todo' ? [{ type: 'text', text: todoText(card.items) }]
          : (await attachments.saveImages(card.images.map(({ data, mimeType }) => ({
              data: Buffer.from(data, 'base64'), mediaType: mimeType,
            })))).map(attachment => ({ type: 'image', attachment }))
        const call = { type: 'tool-call', id: callId, name, arguments: args }
        const assistant = { id: randomUUID(), role: 'assistant', source: { kind: 'model', provider, model }, content: [call] }
        const result = { id: randomUUID(), role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, content, isError: false }
        events.push(
          ['assistant/message', { ...step, message: assistant, stream: [] }, { surfaceOp: 'append' }],
          ['tool/call', { ...step, callId, name, arguments: args }],
          ['tool/result', { ...step, message: result }, { surfaceOp: 'append' }],
        )
      }
      signal.throwIfAborted()
      const current = position(session)
      if (!step || current?.turn !== step.turn || current.step !== step.step) throw new Error('会话步骤已改变，未同步工具记录。')
      session.append(events)
    },
  }
}
