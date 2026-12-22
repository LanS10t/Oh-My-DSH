import { randomUUID } from 'node:crypto'
import { AssistantMessageEventStream } from '@oh-my-pi/pi-ai'
import { kNoAuth } from '@oh-my-pi/pi-coding-agent/config/model-registry'

// The SDK consumes a normal provider stream, including its own nested turns and
// compactions. No provider credentials or network endpoint are available here.
export function registerHost(registry, host, send, actions) {
  function streamSimple(model, context, options = {}) {
    const id = randomUUID()
    const stream = new AssistantMessageEventStream()
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
    const partial = { role: 'assistant', api: model.api, provider: model.provider, model: model.id,
      timestamp: Date.now(), content: [], usage, stopReason: 'stop' }
    const push = event => stream.push({ partial, ...event })
    const abort = () => {
      send({ type: 'model-cancel', id })
      finish('aborted', '已取消')
    }
    function finish(reason, message) {
      options.signal?.removeEventListener('abort', abort)
      actions.delete(id)
      partial.stopReason = reason
      if (reason === 'error' || reason === 'aborted') {
        partial.errorMessage = message
        stream.push({ type: 'error', reason, error: partial })
      } else stream.push({ type: 'done', reason, message: partial })
      stream.end()
    }
    function receive({ chunk }) {
      const { index: contentIndex, block, type } = chunk
      const current = partial.content[contentIndex]
      switch (type) {
        case 'block-start': {
          const kind = { text: 'text', reasoning: 'thinking', 'tool-call': 'toolcall' }[chunk.blockType]
          if (!kind) throw new Error('不支持的 DSH 模型响应块')
          partial.content[contentIndex] = kind === 'toolcall' ? { type: 'toolCall', name: '', id: '', arguments: {} } : { type: kind, [kind]: '' }
          push({ type: `${kind}_start`, contentIndex })
          break
        }
        case 'text-delta': case 'reasoning-delta':
          current[current.type] += chunk.text
          push({ type: `${current.type}_delta`, contentIndex, delta: chunk.text })
          break
        case 'tool-call-delta':
          current.id = chunk.id || current.id
          current.name = chunk.name ?? current.name
          push({ type: 'toolcall_delta', contentIndex, delta: chunk.argumentsDelta })
          break
        case 'block-end':
          if (block.type === 'tool-call') {
            const toolCall = { type: 'toolCall', id: block.id, name: block.name, arguments: JSON.parse(block.arguments) }
            partial.content[contentIndex] = toolCall
            push({ type: 'toolcall_end', contentIndex, toolCall })
          } else {
            current[current.type] = block.text
            push({ type: `${current.type}_end`, contentIndex, content: block.text })
          }
          break
        case 'usage': {
          const u = chunk.usage
          usage.input = u.inputTokens
          usage.output = u.outputTokens
          usage.cacheRead = u.cacheReadTokens ?? 0
          usage.cacheWrite = u.cacheWriteTokens ?? 0
          usage.totalTokens = u.totalTokens ?? usage.input + usage.output + usage.cacheRead + usage.cacheWrite
          break
        }
        case 'finish': {
          if (chunk.replayState) partial.dshReplay = chunk.replayState
          const reason = chunk.reason
          finish(({ 'tool-calls': 'toolUse', 'max-tokens': 'length' })[reason.kind] ?? reason.kind, reason.failure?.message)
          break
        }
      }
    }
    actions.set(id, { resolve(frame) {
      try { receive(frame) } catch (error) { finish('error', error.message) }
    } })
    push({ type: 'start' })
    if (options.signal?.aborted) abort()
    else {
      options.signal?.addEventListener('abort', abort, { once: true })
      send({ type: 'model', id, provider: model.provider, model: model.id,
        temperature: options.temperature, maxTokens: options.maxTokens,
        context: { systemPrompt: context.systemPrompt, messages: context.messages, tools: context.tools } })
    }
    return stream
  }
  const groups = Map.groupBy(Object.values(host.routes), route => route.provider)
  for (const [provider, group] of groups) {
    const { api, baseUrl } = group[0].descriptor
    const models = group.map(({ descriptor: { provider, api, baseUrl, ...model } }) => model)
    registry.registerProvider(provider, { api, baseUrl, models, apiKey: kNoAuth, streamSimple })
  }
}
