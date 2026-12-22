// A worker may choose among the resolved roles, never a provider, URL or credential.
// The host owns adapter selection, authentication, wire format and opaque replay data.
const forwarded = new WeakSet()
export const isForwarded = options => forwarded.has(options)
export const label = route => `${route.provider}/${route.model}`

export function parseRoute(value) {
  const match = /^([\w.-]+)\/([^\s\x00-\x1f?#]+)$/.exec(value)
  if (typeof value !== 'string' || !match || match[1] === 'ohmydsh') throw new Error('请选择 DSH 中已配置的 provider/model，不能引用插件自身。')
  return { provider: match[1], model: match[2] }
}

export async function resolveHost(ctx, selection, overrides, signal) {
  const routes = {}
  const roles = {}
  async function add(role, selected) {
    const { provider, model } = parseRoute(label(selected))
    const key = label(selected)
    if (role !== 'default') roles[role] = key
    if (routes[key]) return
    const info = await ctx.llm.resolveModelInfo(provider, model, signal)
    const effort = role === 'default' ? overrides.reasoningEffort ?? selected.reasoningEffort : selected.reasoningEffort
    const config = await ctx.llm.resolveCallConfig({ provider, model, reasoningEffort: effort }, signal)
    const contextWindow = info.context?.contextWindow
    if (!contextWindow) throw new Error(`DSH 未声明 ${label(selected)} 的上下文容量，请先在原提供商中配置。`)
    const maxTokens = (role === 'default' ? overrides.maxTokens : undefined) ?? config.maxTokens
    if (maxTokens >= contextWindow) throw new Error('输出上限必须小于上下文容量。')
    routes[key] = {
      provider, model, reasoningEffort: config.reasoningEffort, maxTokens,
      efforts: info.reasoning?.efforts.map(item => item.id),
      descriptor: { provider, id: model, name: info.name, api: 'ohmydsh-bridge', baseUrl: 'dsh://provider',
        reasoning: Boolean(info.reasoning), input: info.inputModalities?.includes('image') ? ['text', 'image'] : ['text'],
        contextWindow, maxTokens: maxTokens ?? Math.min(8192, Math.floor(contextWindow / 4)),
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
    }
  }
  await add('default', selection)
  for (const [role, value] of Object.entries(overrides)) {
    if (role.startsWith('role.')) await add(role.slice(5), parseRoute(value))
  }
  return { routes, roles, primary: label(selection) }
}

async function blocks(ctx, content) {
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  const result = []
  for (const block of content) {
    switch (block.type) {
      case 'text': result.push({ type: 'text', text: block.text }); break
      case 'thinking': result.push({ type: 'reasoning', text: block.thinking }); break
      case 'toolCall': result.push({ type: 'tool-call', id: block.id, name: block.name, arguments: JSON.stringify(block.arguments) }); break
      case 'image': {
        const [attachment] = await ctx.attachments.saveImages([{ data: Buffer.from(block.data, 'base64'), mediaType: block.mimeType }])
        result.push({ type: 'image', attachment })
        break
      }
      default: throw new Error(`DSH 无法表达 OMP 内容块：${block.type}`)
    }
  }
  return result
}

async function toHost(ctx, routes, message) {
  const content = await blocks(ctx, message.content)
  switch (message.role) {
    case 'user': return { role: 'user', content, source: { kind: 'user' } }
    case 'developer': return { role: 'developer', content, source: { kind: 'system-prompt' } }
    case 'assistant': {
      const route = routes[label(message)]
      const source = { kind: 'model', provider: route?.provider ?? message.provider, model: message.model }
      if (route && message.model === route.model && message.dshReplay) source.replayState = message.dshReplay
      return { role: 'assistant', source, content }
    }
    case 'toolResult': return { role: 'tool', content, toolCallId: message.toolCallId, isError: message.isError,
      source: { kind: 'tool', callId: message.toolCallId } }
    default: throw new Error(`DSH 无法表达 OMP 消息：${message.role}`)
  }
}

export async function forward(ctx, agent, request, frame, signal, send) {
  const emit = chunk => send({ type: 'model-chunk', id: frame.id, chunk })
  try {
    const route = request.host.routes[label(frame)]
    if (!route || route.model !== frame.model) throw new Error('未授权的 OMP 模型角色')
    const { provider, model, reasoningEffort, maxTokens } = route
    const config = { provider, model, reasoningEffort, maxTokens, temperature: frame.temperature ?? request.temperature }
    if (frame.maxTokens !== undefined) config.maxTokens = Math.min(maxTokens ?? Infinity, frame.maxTokens)
    const call = await ctx.llm.prepareCall(config, signal)
    const { messages, systemPrompt, tools } = frame.context
    const options = { ...call.config, signal, sessionId: agent.session.id,
      system: systemPrompt?.join('\n\n'), messages: await Promise.all(messages.map(message => toHost(ctx, request.host.routes, message))),
      tools: tools?.map(({ name, description, parameters }) => ({ name, description, parameters })) }
    signal.throwIfAborted()
    forwarded.add(options)
    for await (const chunk of call.stream(options)) {
      emit(chunk)
      if (chunk.type === 'finish') return
    }
    throw new Error('DSH 模型流缺少结束事件')
  } catch (error) {
    emit({ type: 'finish', reason: { kind: signal.aborted ? 'aborted' : 'error', failure: { message: error.message } } })
  }
}
