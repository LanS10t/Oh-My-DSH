import { recoveryNotice } from './recovery.mjs'
import { isForwarded, label, resolveHost } from './host-model.mjs'
import { configure, effective, menu, preferences } from './preferences.mjs'
import { openSync, closeSync } from 'node:fs'
import { ReadStream } from 'node:tty'
import { journal } from './journal.mjs'
import { historySettings } from './history.mjs'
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
    if (message.role === 'user' && message.source?.kind === 'user') {
      parts.push(...message.content)
      break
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
  const profile = ctx.get('profileContext')?.name
  const selected = selection?.provider === name
  const mountedHere = mounted === name && (!recorded || recorded === name)
  if (mountedHere && !['sdk', 'headless'].includes(profile)) return true
  if (!mounted && !recorded && (profile === 'headless' || (profile === 'sdk' && selected))) {
    if (!prior || prior === name || (profile === 'headless' && !selected)) return true
  }
  if (selected || mounted === name || recorded === name || prior === name) {
    throw new Error('ODSH_PRESET：预设与历史不匹配。请用原 profile 和预设恢复历史，切换预设请新建会话。')
  }
  return false
}

export function apply(ctx, input) {
  const profile = ctx.get('profileContext')?.name
  const base = settingsFor({ ...input, profile })
  const dispatch = registerDispatcher(ctx)
  const sync = historySettings()
  const owned = new WeakSet()
  ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'running') return
    const mounted = ctx.get('agentPresets')?.composedPreset(agent.ctx)
    if (mounted === name || profile === 'headless' || (profile === 'sdk' && agent.model.current()?.provider === name)) {
      dispatch.isolate(agent)
      owned.add(agent)
    }
  })
  ctx.on('agent/pre-step', ({ agent, modelSelection }, next) => {
    if (checkSelection(ctx, agent, modelSelection) && !owned.has(agent)) throw new Error('ODSH_PRESET：未能隔离宿主工具，请重启并新建会话。')
    return next()
  }, { prepend: true })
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
  ctx.inject(['commands', 'agentPresets'], scope => {
    const menus = new WeakMap()
    function mount(agent) {
      const selected = scope.agentPresets.composedPreset(agent.ctx) === name
      if (selected === menus.has(agent)) return
      if (!selected) return menus.get(agent)()
      const entries = [...menu, ['help', '帮助 · 使用 Oh My Pi'], ['audit', '最近工具和审批状态'],
        ['sync', '同步 Todo 和读取的图片到 DSH 历史（当前会话，默认关闭）', '先对话一轮，展开回执按提示确认；off 关闭'],
        ['tools', '工具 · 查看 OMP 当前工具与挂载命令'], ['context', '上下文 · 查看实际占用和最近一次自动压缩结果'],
        ['compact', '压缩 · 使用 OMP 原生方式', '方式和摘要重点（可选）'], ['status', '体检 · 诊断模型、权限与运行时'],
        ['thinking', '推理 · 查看或更改推理强度', '模型支持的等级（可选）'], ['jobs', '任务 · 后台状态'],
        ['tree', '会话 · 历史节点'], ['branch', '会话 · 切换消息节点，不回滚文件', '节点 ID'],
        ['name', '会话 · 查看或修改名称', '名称（可选）'], ['stats', '统计 · 会话用量'], ['todo', '任务 · 清单'],
        ['copy', '会话 · 上条回答'], ['export', '会话 · 导出文本（含系统提示）'], ['skills', '技能 · 列表'], ['reload', '技能 · 刷新']]
      const commands = agent.ctx.get('commands')
      const releases = entries.map(([action, description, hint]) => commands.register({
        name: `omp-${action}`, description: `Oh-My-DSH · ${description}`, recordInput: false,
        ...(hint && { input: { hint } }), async handler({ agent, rawInput, signal }) {
          try {
            const selection = agent.model.current() ?? ctx.get('agentDefaultModel')?.currentSelection()
            if (!checkSelection(ctx, agent, selection)) return { kind: 'error', text: '请新建会话并选择 Oh-My-DSH 预设。' }
            const command = `/omp-${action}${rawInput}`.trim()
            return await ctx.agents.withInitiator(agent, async () => {
              let text = ''
              for await (const event of run(agent, { ...selection, signal }, { text: command, images: [] })) {
                if (event.type === 'text-delta') text += event.text
              }
              return { kind: 'success', text }
            })
          } catch (error) { return { kind: 'error', text: error.message } }
        },
      }))
      const remove = () => {
        menus.delete(agent)
        for (const release of releases) release()
        detach()
        unwatch()
      }
      const detach = scope.on('dispose', remove)
      const unwatch = agent.ctx.on('dispose', remove)
      menus.set(agent, remove)
    }
    scope.on('agent/created', ({ agent }) => mount(agent))
    scope.on('agent-preset/selected', id => {
      const agent = ctx.agents.get(id)
      if (agent) mount(agent)
    })
  })
  // Only legacy, explicitly configured routes appear as an extra provider.
  if (base.legacy) ctx.llm.registerAdapter([name], {
    providerInfo: () => ({ id: name, name: 'Oh-My-DSH' }),
    providerRetryPolicy: () => undefined,
    imageRequestPricing: () => undefined,
    imageRequestTarget: (_provider, _model, image) => ({ width: image.width, height: image.height, maxImageBytes: image.bytes, imageTargetBytes: image.bytes }),
    async listModels() { return [...new Set(['omp', ...base.models.keys()])].map(describe) },
    async resolveModel(_provider, id) { return describe(id) },
    async prepareCall(provider, id) { return { model: await this.resolveModel(provider, id), stream: opts => this.stream(opts) } },
    async *stream() { throw new Error('ODSH_PRESET：旧版路由只能在对应的 Oh-My-DSH 会话中使用。') },
  })
  ctx.on('llm/stream', (options, next) => {
    if (isForwarded(options) || !options.sessionId) return next()
    const agent = ctx.agents.get(options.sessionId)
    if (!agent || !owned.has(agent)) return next()
    if (options.purpose) throw new Error(`ODSH_AUX：不将宿主 ${options.purpose} 请求发送到 OMP 或其他模型。`)
    if (agent !== ctx.agents.currentInitiator()) throw new Error('ODSH_PRESET：模型调用与当前会话不匹配。')
    checkSelection(ctx, agent, options)
    return run(agent, options)
  }, { prepend: true })

  async function* run(agent, options, direct) {
      if (active.has(agent)) throw new Error('当前会话仍在执行，请等待完成后再修改设置。')
      const controller = new AbortController()
      const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
      active.set(agent, controller)
      const releaseConsole = ctx.get('headlessStartup') && captureCancel(agent)
      try {
        const prompt = direct ?? await inputFor(ctx, options)
        const command = prompt.text.trim()
        if (command === '/omp-help' || command === '/help' || command === '/omp') {
          yield* localAnswer(help)
          return
        }
        const independent = options.provider === name || (profile === 'headless' && base.legacy)
        const selection = independent ? { provider: name, model: options.provider === name ? options.model : 'omp' } : options
        const id = selection.model
        const config = settingsFor({ ...input, profile, independent, ...(independent && id !== 'omp' ? { route: id } : {}) })
        const data = await preferences(config)
        if (command === '/omp-models' && independent) {
          yield* localAnswer([...config.models].map(([id, { model }]) => `${id === config.selected ? '*' : '-'} ${id} · ${model.provider}/${model.id}`).join('\n') || '未配置旧版模型。')
          return
        }
        if (!independent && /^\/omp-thinking(?:\s|$)/.test(command)) {
          const level = command.slice('/omp-thinking'.length).trim()
          const setting = level ? `/omp-set reasoningEffort ${JSON.stringify(level)}` : '/omp-settings reasoningEffort'
          yield* localAnswer(await configure(ctx, agent, config, data, selection, setting, signal))
          return
        }
        if (/^\/omp-sync(?:\s|$)/.test(command)) {
          const policy = ctx.sandboxPolicy.resolve({ session: agent.session })
          const log = await journal(config, agent, policy.workspaceRoot)
          yield* localAnswer(await sync(agent, log, command.slice('/omp-sync'.length).trim()))
          return
        }
        if (menu.some(([action]) => command === `/omp-${action}` || command.startsWith(`/omp-${action} `))) {
          yield* localAnswer(await configure(ctx, agent, config, data, selection, command, signal))
          return
        }
        if (/^\/omp[-\s]/i.test(command) && !/^\/omp-(?:(?:status|audit|tools|stats|todo|copy|context|tree|export|jobs|skills|reload)|(?:compact|name|branch|thinking)(?:\s+[\s\S]+)?)$/.test(command)) {
          yield* localAnswer('未知 Oh-My-DSH 命令，未请求模型。请查看 /omp-help 或运行 /omp-status。')
          return
        }
        if (!independent) {
          const route = data.route ?? selection
          config.selected = label(route)
          config.source = data.route ? '本插件固定' : '跟随 DSH'
          try {
            config.host = await resolveHost(ctx, route, data.overrides, signal)
            config.model = config.host.routes[config.host.primary].descriptor
          } catch (error) {
            if (command !== '/omp-status') throw error
            config.issues.push(error.message)
          }
        }
        const { model } = config
        const policy = ctx.sandboxPolicy.resolve({ session: agent.session })
        const log = await journal(config, agent, policy.workspaceRoot)
        const current = { ...config, approvalTools: log?.approvalTools ?? config.approvalTools,
          issues: [...config.issues, ...log?.issues ?? []], inherited: log?.inherited ?? [] }
        const startup = ctx.get('headlessStartup')
        const inheritedFull = startup?.sessionId && !startup.permissionMode && policy.mode === 'danger-full-access'
        if (inheritedFull) current.issues.push('此会话保存了全权限，已阻止自动沿用。请显式使用 --permission-mode read-only 或 workspace-write。')
        if (command === '/omp-status') {
          current.live = pool?.live(agent) ?? false
          current.lastAutoCompaction = log?.snapshot?.lastAutoCompaction
          current.settings = effective(config, data)
          current.recovery = !current.live && recoveryNotice(log?.snapshot, policy.mode === 'read-only')
          if (current.bun && !inheritedFull) {
            try {
              const timeout = AbortSignal.any([signal, AbortSignal.timeout(25000)])
              for await (const frame of execute(ctx, agent, current, { probe: true }, timeout)) {
                if (frame.type === 'healthy') {
                  current.health = `Bun ${frame.version} · 沙箱、工作区和 OMP SDK 检查通过`
                  current.enforcement = frame.enforcement
                }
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
          ...prompt, snapshot, model, syncHistory: log.syncHistory && !direct,
          interactive: !!pool && !!ctx.get('userQuestions') && (process.env.OHMYDSH_INTERACTIVE ?? (profile === 'web' ? '1' : '0')) === '1',
          ...(independent ? { apiKey: process.env[config.keyEnv] } : { host: config.host }),
          settings: Object.keys(data.overrides).length ? effective(config, data) : config.settings,
          sdk: config.sdk, trusted: config.trusted === true, lsp: config.lsp,
          thinkingLevel: independent ? options.reasoningEffort ?? config.thinkingLevel : config.host.routes[config.host.primary].reasoningEffort,
          maxTokens: independent ? options.maxTokens : config.host.routes[config.host.primary].maxTokens,
          temperature: data.overrides.temperature === -1 ? undefined : data.overrides.temperature ?? options.temperature,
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
  }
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
