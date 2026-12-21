import { recoveryNotice } from './recovery.mjs'
import { openSync, closeSync } from 'node:fs'
import { ReadStream } from 'node:tty'
import { journal } from './journal.mjs'
import { execute, engines } from './channel.mjs'
import { registerDispatcher } from './dispatch.mjs'
import { help, localAnswer, progressFor, settingsFor, status } from './terminal.mjs'

export const name = 'ohmydsh'
export const inject = ['llm', 'agents', 'tools', 'sandbox', 'sandboxPolicy', 'subprocess', 'approval', 'attachments', 'userQuestions']

export async function inputFor(ctx, options) {
  const parts = [], images = []
  // DSH retains its own transcript. Replay only newly admitted inputs: OMP already has
  // typed assistant/tool pairs and independently compacted history in SessionManager.
  for (const message of options.messages.toReversed()) {
    if (message.role === 'assistant') break
    if (message.role === 'user' && !['runtime-context', 'skill-catalog', 'agent-instructions', 'time-context'].includes(message.source?.kind)) {
      parts.unshift(...message.content)
      // A canceled turn may leave no assistant separator.
      if (message.source?.kind === 'user') break
    }
  }
  const texts = []
  for (const part of parts) {
    if (part.type === 'text') texts.push(part.text)
    else if (part.type === 'image' && !part.offloaded) {
      const { data, ref } = await ctx.attachments.readImage(part.attachment, options.signal)
      images.push({ type: 'image', mimeType: ref.mediaType, data: Buffer.from(data).toString('base64') })
    } else throw new Error(`Oh-My-DSH: unsupported or offloaded input: ${part.type}`)
  }
  if (!texts.length && !images.length) throw new Error('Oh-My-DSH requires a new user input')
  return { text: texts.join('\n'), images }
}


// Installation is not activation. Decide at the actual pre-step before a
// different preset's llm/stream middleware can claim a mismatched route.
export function checkSelection(ctx, agent, selection) {
  const registry = ctx.get('agentPresets')
  const mounted = registry?.composedPreset(agent.ctx)
  const recorded = registry?.presetForSession(agent.session) ?? agent.session.header?.agentPreset
  const prior = agent.session.requestHeader()?.config?.provider
  const selected = selection?.provider === name
  if (!selected && mounted !== name && recorded !== name && prior !== name) return
  const profile = ctx.get('profileContext')?.name
  const standalone = profile === 'headless' || profile === 'sdk'
  if (!selected || (prior && prior !== name) || (recorded && recorded !== name) ||
      (standalone ? mounted || recorded : mounted !== name)) {
    throw new Error('ODSH_PRESET：预设、模型或历史不匹配。未进入模型调用，请用原 profile、预设和模型恢复旧会话，先核查已执行操作。新会话请先选 Oh-My-DSH 预设，再选「Oh-My-DSH」分组下的模型（默认路由 ohmydsh/omp）。')
  }
}

export function apply(ctx, input) {
  const profile = ctx.get('profileContext')?.name
  const base = settingsFor({ ...input, profile })
  ctx.on('agent/pre-step', ({ agent, modelSelection }, next) => {
    checkSelection(ctx, agent, modelSelection)
    return next()
  }, { prepend: true })
  const dispatch = registerDispatcher(ctx)
  function describe(id) {
    const model = id === 'omp' ? base.model : base.models.get(id)?.model
    if (id !== 'omp' && !model) throw new Error('Oh-My-DSH: 未配置该模型路由')
    const info = { id, name: model?.name ?? 'Oh My Pi', provider: name }
    if (model?.input) info.inputModalities = model.input
    // DSH compaction-basic reads the nested context of the resolved route,
    // not a top-level contextWindow. Never guess a catalog model's capacity.
    if (Number.isSafeInteger(model?.contextWindow) && model.contextWindow > 0) {
      info.context = { contextWindow: model.contextWindow }
    }
    if (base.efforts) info.reasoning = { efforts: base.efforts.map(id => ({ id, name: id })) }
    return info
  }
  const active = new Map()
  ctx.on('dispose', () => { for (const controller of active.values()) controller.abort() })
  const pool = ctx.get('headlessStartup') ? undefined : engines(ctx, active)
  ctx.inject(['commands'], scope => {
    scope.commands.register({ name: 'omp-help', description: 'Oh-My-DSH 命令和续接说明', handler: () => ({ kind: 'success', text: help }) })
    scope.commands.register({ name: 'omp-audit', description: '最近工具和审批状态', async handler({ agent }) {
      checkSelection(ctx, agent, agent.model.current())
      if (agent.model.current()?.provider !== name) return { kind: 'error', text: '仅供 Oh-My-DSH 会话使用。' }
      const log = await journal(base, agent, ctx.sandboxPolicy.resolve({ session: agent.session }).workspaceRoot)
      return { kind: 'success', text: await log.history() }
    } })
  })
  ctx.llm.registerAdapter([name], {
    providerInfo: () => ({ id: name, name: 'Oh-My-DSH' }),
    providerRetryPolicy: () => undefined,
    imageRequestPricing: () => undefined,
    imageRequestTarget: (_provider, _model, image) => ({ width: image.width, height: image.height, maxImageBytes: image.bytes, imageTargetBytes: image.bytes }),
    async listModels() { return [...new Set(['omp', ...base.models.keys()])].map(describe) },
    async resolveModel(_provider, id) { return describe(id) },
    async prepareCall(provider, id) { return { model: await this.resolveModel(provider, id), stream: opts => this.stream(opts, id) } },
    async *stream(options, id = 'omp') {
      const config = settingsFor({ ...input, profile, ...(id !== 'omp' ? { route: id } : {}) })
      const { model } = config
      const agent = ctx.agents.requireInitiator()
      checkSelection(ctx, agent, { provider: name })
      if (options.purpose === 'compaction') {
        throw new Error('ODSH_COMPACTION：不将宿主摘要当成用户任务。请回到原会话和模型，在 Oh-My-DSH 中运行 /omp-compact 后检查 /omp-context；跨预设请新建会话。')
      }
      if (options.sessionId !== agent.session.id || options.purpose || active.has(agent)) {
        throw new Error('Oh-My-DSH: only one foreground request per owning DSH session is supported')
      }
      const controller = new AbortController()
      const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
      active.set(agent, controller)
      const releaseConsole = ctx.get('headlessStartup') && captureCancel(agent)
      try {
        const prompt = await inputFor(ctx, options)
        const command = prompt.text.trim()
        if (command === '/omp-help' || command === '/help' || command === '/omp') {
          yield* localAnswer(help)
          return
        }
        if (/^\/omp[-\s]/i.test(command) && !/^\/omp-(?:(?:status|models|audit|tools|stats|todo|copy|context|tree|export|jobs|skills|reload)|(?:compact|name|branch|thinking)(?:\s+[\s\S]+)?)$/.test(command)) {
          yield* localAnswer('未知 Oh-My-DSH 命令，未请求模型。请查看 /omp-help 或运行 /omp-status。')
          return
        }
        if (command === '/omp-models') {
          yield* localAnswer([...config.models].map(([id, { model }]) => `${id === config.selected ? '*' : '-'} ${id} · ${model.provider}/${model.id}`).join('\n') || '未配置模型。请查看 /omp-status。')
          return
        }
        const policy = ctx.sandboxPolicy.resolve({ session: agent.session })
        const log = process.env.DSH_HOME && config.stateDir ? await journal(config, agent, policy.workspaceRoot) : undefined
        const current = { ...config, approvalTools: log?.approvalTools ?? config.approvalTools,
          issues: [...config.issues, ...log?.issues ?? []], inherited: log?.inherited ?? [] }
        const startup = ctx.get('headlessStartup')
        const inheritedFull = startup?.sessionId && !startup.permissionMode && policy.mode === 'danger-full-access'
        if (inheritedFull) current.issues.push('此会话保存了全权限，已阻止自动沿用。请显式使用 --permission-mode read-only 或 workspace-write。')
        if (command === '/omp-status') {
          current.live = pool?.live(agent) ?? false
          current.recovery = !current.live && recoveryNotice(log?.snapshot, policy.mode === 'read-only')
          if (current.bun && !inheritedFull) {
            try {
              const timeout = AbortSignal.any([signal, AbortSignal.timeout(25000)])
              for await (const frame of execute(ctx, agent, current, { probe: true }, timeout)) {
                if (frame.type === 'healthy') current.health = `Bun ${frame.version} · 沙箱、工作区和 OMP SDK 检查通过`
              }
            } catch (error) { current.issues.push(error.message) }
          }
          yield* localAnswer(status(current, ctx, agent))
          return
        }
        if (command === '/omp-audit') {
          yield* localAnswer(await log?.history() ?? '请设置 DSH_HOME')
          return
        }
        if (current.issues.length || !log) throw new Error(`Oh-My-DSH：${current.issues[0] ?? '缺少 DSH_HOME'} 运行 /omp-status 查看配置。`)
        const progress = progressFor(current, agent)
        progress.open()
        await log.begin()
        const snapshot = log.snapshot
        const request = {
          ...prompt, snapshot, model,
          interactive: !!pool && !!ctx.get('userQuestions') && process.env.OHMYDSH_INTERACTIVE === '1',
          apiKey: process.env[config.keyEnv],
          settings: config.settings, sdk: config.sdk, trusted: config.trusted === true,
          thinkingLevel: options.reasoningEffort ?? config.thinkingLevel,
          maxTokens: options.maxTokens, temperature: options.temperature,
        }
        let finish
        for await (const frame of execute(ctx, agent, current, request, signal, dispatch, progress, log, pool)) {
          if (frame.type === 'snapshot') await log.save(frame.text)
          else if (frame.type === 'finish') finish = frame
          else yield frame
        }
        if (!finish) throw new Error('Oh-My-DSH: missing finish')
        yield finish
      } finally {
        releaseConsole?.()
        active.delete(agent)
      }
    },
  })
}

// dsh.cmd and the DSH launcher both react to a console-wide SIGINT: the
// launcher can close the Session before headless flushes. Consume the key only
// while this foreground task owns a real console. Never read SDK stdio here.
function captureCancel(agent) {
  let canceled = false
  function interrupt() {
    if (canceled) return
    canceled = true
    process.stderr.write('dsh: Oh-My-DSH: 已请求取消；续接前请用 /omp-audit 核对已执行操作。\n')
    agent.cancel({ kind: 'user' })
  }
  let input = process.stdin
  // Desktop's Electron launcher supplies a pipe for fd 0 even in ConPTY.
  if (!input.isTTY && process.platform === 'win32' && process.stdout.isTTY && process.stderr.isTTY) {
    let fd
    try {
      fd = openSync('\\\\.\\CONIN$', 'r+')
      input = new ReadStream(fd)
    } catch { if (fd !== undefined) closeSync(fd) }
  }
  const receive = bytes => { if (bytes.includes('\x03')) interrupt() }
  const raw = input.isTTY && !input.isRaw && typeof input.setRawMode === 'function'
  const flowing = input.readableFlowing
  if (raw) {
    input.setRawMode(true)
    input.on('data', receive)
    input.resume()
  }
  process.once('SIGINT', interrupt)
  return () => {
    process.off('SIGINT', interrupt)
    if (raw) {
      input.off('data', receive)
      if (!flowing) input.pause()
      input.setRawMode(false)
    }
    if (input !== process.stdin) input.destroy()
    if (canceled) process.stderr.write('dsh: Oh-My-DSH: 已取消。\n')
  }
}
