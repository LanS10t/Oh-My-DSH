import { accessSync, constants, statSync } from 'node:fs'
import path from 'node:path'
import { homedir } from 'node:os'
import { lspBlock } from './lsp.mjs'
import { compactionText } from './compaction.mjs'

function findBun(env, configured) {
  const exe = process.platform === 'win32' ? 'bun.exe' : 'bun'
  const candidates = configured ? [configured] : (env.PATH ?? '').split(path.delimiter)
    .filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, exe))
  for (const file of candidates) {
    if (!path.isAbsolute(file)) continue
    try {
      accessSync(file, constants.X_OK)
      if (statSync(file).isFile()) return file
    } catch { /* not installed here */ }
  }
}

export function settingsFor(input = {}, env = process.env) {
  const issues = []
  function option(name, key, array = false) {
    const value = input[key] ?? env[name]
    if (value == null || value === '') return
    try {
      const data = typeof value === 'string' ? JSON.parse(value) : value
      if (array ? Array.isArray(data) && data.every(s => typeof s === 'string')
        : data && typeof data === 'object' && !Array.isArray(data)) return data
    } catch { /* do not include potentially sensitive JSON in errors */ }
    issues.push(`${name} 应为 JSON ${array ? '字符串数组' : '对象'}，请修正或移除此选项。`)
  }
  const routes = option('OHMYDSH_ROUTES', 'routes') ?? {}
  const selected = input.route ?? env.OHMYDSH_ROUTE ?? 'omp'
  const models = new Map()
  if (Object.hasOwn(routes, 'omp')) issues.push('omp 是默认模型别名，请给 OHMYDSH_ROUTES 中的路由另取名称。')
  const catalog = Object.entries(routes).filter(([id]) => id !== 'omp')
  if (input.model || env.OHMYDSH_MODEL) catalog.push(['omp', { model: input.model ?? env.OHMYDSH_MODEL, keyEnv: 'OHMYDSH_API_KEY' }])
  for (const [id, entry] of catalog) {
    if (!/^[\w.-]+$/.test(id) || !/^OHMYDSH_(?:API_KEY|KEY_[A-Z0-9_]+)$/.test(entry?.keyEnv ?? '')) {
      issues.push('OHMYDSH_ROUTES 每项需含 model 和独立的 keyEnv（OHMYDSH_KEY_名称）。')
      continue
    }
    const raw = entry.model
    const simple = typeof raw === 'string' && /^([\w.-]+)\/([\w./:-]+)$/.exec(raw)
    const model = simple ? { provider: simple[1], id: simple[2] } : id === 'omp' ? option('OHMYDSH_MODEL', 'model') : raw
    if (model?.provider && model.id && !model.apiKey) models.set(id, { model, keyEnv: entry.keyEnv })
    else issues.push('请设置 OHMYDSH_MODEL 为 OMP 目录中的 provider/id，或提供不含密钥的自定义模型 JSON。')
  }
  const { model, keyEnv } = models.get(selected) ?? {}
  const legacy = Boolean(input.model || input.routes || env.OHMYDSH_MODEL || env.OHMYDSH_ROUTES || env.OHMYDSH_ROUTE)
  if (input.independent && !model && !issues.length) issues.push('请切回 DSH 模型，或用 OHMYDSH_ROUTE 选择已配置的旧版路由。')
  if (input.independent && keyEnv && !env[keyEnv]) issues.push(`请在原终端安全设置 ${keyEnv}，勿写入 profile。`)
  const bun = findBun(env, input.bun ?? env.OHMYDSH_BUN)
  if (!bun) issues.push('未找到 Bun。请安装 Bun ≥1.4.4，并将 OHMYDSH_BUN 设为可执行文件绝对路径。')
  const home = env.DSH_HOME?.trim() || path.join(homedir(), '.dsh')
  const stateDir = input.stateDir ?? env.OHMYDSH_STATE ?? (home && path.join(home, 'storages', 'ohmydsh'))
  if (!path.isAbsolute(home ?? '') || !path.isAbsolute(stateDir ?? '')) issues.push('请将 DSH_HOME 和可选的 OHMYDSH_STATE 设为独立目录的绝对路径。')
  const config = {
    ...input, home, legacy, model, models, selected, keyEnv, stateDir, bun,
    sdk: option('OHMYDSH_SDK', 'sdk'), settings: option('OHMYDSH_SETTINGS', 'settings'),
    lsp: option('OHMYDSH_LSP', 'lsp'),
    approvalTools: option('OHMYDSH_APPROVAL', 'approvalTools', true) ?? [],
    thinkingLevel: input.thinkingLevel ?? env.OHMYDSH_THINKING,
    trusted: input.trusted ?? env.OHMYDSH_TRUSTED === 'true',
    progress: input.progress ?? (env.OHMYDSH_PROGRESS ? env.OHMYDSH_PROGRESS === '1' : Boolean(process.stderr.isTTY)),
  }
  return { ...config, issues }
}

export const help = `Oh-My-DSH · 在 DSH 中运行 Oh My Pi

用法：& $dsh headless "任务"    或    & $dsh headless --json "任务"
  /omp-status     检查 Bun、沙箱、SDK、模型配置、权限和审批（不请求模型）
  /omp-settings   模型与高级设置，按分组或键查询实际值
  /omp-import     固定当前 DSH 模型引用，不复制凭据
  /omp-models     查看模型    /omp-model provider/model  只切换本插件
  /omp-follow     恢复跟随 DSH 选择和输出参数
  /omp-set 键 JSON值   修改一项，如 /omp-set compaction.thresholdPercent 75
  /omp-reset 键   移除一项覆盖，恢复继承
  /omp-audit      最近 30 条工具记录，含拒绝和执行状态
  /omp-sync       同步 Todo 和读取的图片到 DSH 历史（当前会话默认关闭；先对话一轮，展开回执确认；off 关闭）
  /omp-tools      查看实际工具、挂载命令    /omp-jobs   后台任务
  /omp-set lsp.enabled false  关闭 LSP；/omp-reset lsp.enabled 恢复。Windows rc.4 仅可查询状态。
  /omp-set tools.commands false  把可发现工具从 Bash 挂载改为独立声明；/omp-reset tools.commands 恢复原生默认
  /omp-skills     当前技能                  /omp-reload 刷新技能
  /omp-stats      会话统计                  /omp-todo   任务面板
  /omp-context    上下文占用和最近一次自动压缩结果    /omp-copy   上条回答
  /omp-tree       历史节点                  /omp-branch ID  切换消息节点（不回滚文件）
  同一 ID 的分支共享 agent://、history://、local:// 结果；隔离请用独立工作区并新建会话。
  /omp-name 名称  查看或修改会话名          /omp-thinking 等级  推理强度
  /omp-export     输出完整会话文本（可能含敏感信息）
  /omp-compact [方式] [重点]   原生压缩，如 soft、snapcompact、handoff、spotlight、shake、smolscan
  /omp-help       显示此页，/help 或 /omp 亦可

首次任务：& $dsh headless --permission-mode read-only "读取 README.md，概括安装步骤"
中断：Ctrl+C。续接前在原目录运行 & $dsh headless --session-id $id /omp-status。
headless 无交互审批人；需要审批时默认拒绝，不自动升级权限。SDK 客户端可使用原生审批和问答。`

export function status(config, ctx, agent) {
  const { mode } = ctx.sandboxPolicy.resolve({ session: agent.session })
  const policy = ctx.approval.overrideOf(agent.session) ?? '跟随宿主'
  const last = compactionText(config.lastAutoCompaction)
  const model = config.model
  return [
    'Oh-My-DSH 0.7.0 · 已加载 · Oh My Pi 19.8.2',
    config.live ? '当前 SDK 引擎驻留中；切换权限或模型可能重建。' : '当前为冷启动；仅续接已保存的会话，不恢复内核变量和进程。',
    ...(config.recovery ? [config.recovery] : []),
    ...(last ? [`最近一次自动压缩：${last}`] : []),
    ...(config.health ? [config.health] : []),
    ...(config.inherited?.length ? [`已保留此会话原有的额外审批：${config.inherited.join('、')}`] : []),
    `路由：${config.selected} · 模型：${config.source ?? (model?.provider && model.id ? `${model.provider}/${model.id}` : '未配置')} · Bun：${config.bun ? '已定位' : '未找到'}`,
    `沙箱：${mode} · 审批：${policy} · 额外需审批：${config.approvalTools.join('、') || '无'}`,
    `项目扩展、MCP：${config.trusted ? '允许按配置加载' : '默认关闭'} · 工作区技能：按 OMP 设置加载`,
    `LSP：${config.sdk?.enableLsp === false || config.settings?.['lsp.enabled'] === false ? '已关闭' : lspBlock(config.enforcement, config.lsp) ?? '按需启动；逐次审批并校验服务端。'}`,
    ...config.issues.map(issue => `- ${issue}`),
    config.issues.length ? '设置完成后重新运行 /omp-status。' : '配置已就绪，尚未联网验证。用 /omp-help 查看用法。',
  ].join('\n')
}

export function* localAnswer(text) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

// Keep stdout entirely owned by DSH. No model text, filenames, arguments, or tool
// content in progress events; only activity and aggregate sizes cross this seam.
export function progressFor(config, agent) {
  const emit = message => { if (config.progress) process.stderr.write(`dsh: Oh-My-DSH: ${message}\n`) }
  let number = 0
  return {
    open() { emit(`会话 ${agent.session.id} · Ctrl+C 中断 · --session-id 续接`) },
    notice: emit,
    start(tool) {
      const label = `#${++number} ${tool.replace(/[^\w.-]/g, '_').slice(0, 56)}`
      const waiting = config.approvalTools.some(t => t === '*' || t === tool)
      if (config.progress) emit(`${label} · ${waiting ? '请求审批' : '执行中'}`)
      const timer = config.progress && setInterval(() => emit(`${label} · 仍在处理，Ctrl+C 中断`), 30000).unref()
      return (ok, bytes, reason) => {
        clearInterval(timer)
        const note = reason || (ok ? '完成' : '失败，已交回模型处理')
        emit(`${label} · ${note}${bytes > 0 ? ` · 已折叠 ${bytes} B` : ''}`)
      }
    },
  }
}
