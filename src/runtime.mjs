import { recoveryNotice } from './recovery.mjs'
import path from 'node:path'
import { operate } from './commands.mjs'
import { autoCompactionOutcome } from './compaction.mjs'
import { captureArtifacts, publications, restoreArtifacts } from './artifacts.mjs'
import { AuthStorage } from '@oh-my-pi/pi-ai'
import { createAgentSession, discoverContextFiles, discoverSkills, Settings } from '@oh-my-pi/pi-coding-agent/sdk'
import { cfgSkills, cfgDisabledExtensions } from '@oh-my-pi/pi-coding-agent/extensibility/settings'
import { realpathSync } from 'node:fs'
import { ModelRegistry, kNoAuth } from '@oh-my-pi/pi-coding-agent/config/model-registry'
import { registerHost } from './provider.mjs'
import { rootCards } from './history.mjs'
import { SessionManager } from '@oh-my-pi/pi-coding-agent/session/session-manager'
import { MemorySessionStorage } from '@oh-my-pi/pi-coding-agent/session/session-storage'
import { cfgAsyncPrintWake } from '@oh-my-pi/pi-coding-agent/tools/settings'
import { AgentLifecycleManager } from '@oh-my-pi/pi-coding-agent/registry/agent-lifecycle'
import { cfgTaskAgentIdleTtlMs } from '@oh-my-pi/pi-coding-agent/task/settings'
import { createPersistedSubagentReviverFactory } from '@oh-my-pi/pi-coding-agent/task/persisted-revive'

function output(send) {
  let index = 0, block, last
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
  function end() {
    if (!block) return
    send({ type: 'block-end', index, block })
    index++
    block = undefined
  }
  function delta(type, text) {
    if (!text) return
    if (block?.type !== type) {
      end()
      block = { type, text: '' }
      send({ type: 'block-start', index, blockType: type })
    }
    block.text += text
    send({ type: `${type}-delta`, index, text })
  }
  return {
    event(event) {
      if (event.type === 'auto_retry_start') send({ type: 'notice', event: 'retry', attempt: event.attempt, max: event.maxAttempts })
      if (event.type === 'manual_compaction_start') send({ type: 'notice', event: 'compact' })
      if (event.type === 'message_update') {
        const change = event.assistantMessageEvent
        if (change.type === 'text_delta') delta('text', change.delta)
        if (change.type === 'thinking_delta') delta('reasoning', change.delta)
      } else if (event.type === 'message_end' && event.message.role === 'assistant') {
        end()
        last = event.message
        const u = last.usage
        usage.inputTokens += u.input
        usage.outputTokens += u.output
        usage.cacheReadTokens += u.cacheRead
        usage.cacheWriteTokens += u.cacheWrite
      }
    },
    finish() {
      end()
      if (last?.stopReason === 'error' || last?.stopReason === 'aborted') throw new Error(last.errorMessage ?? last.stopReason)
      if (!last) throw new Error('OMP did not complete an assistant message')
      send({ type: 'usage', usage })
      send({ type: 'finish', reason: { kind: last.stopReason === 'length' ? 'max-tokens' : 'stop' } })
    },
  }
}

async function restore({ snapshot, cwd, readOnly }) {
  const storage = new MemorySessionStorage()
  const dir = path.join(process.env.PI_CODING_AGENT_DIR, 'sessions')
  if (!snapshot) return { storage, manager: SessionManager.create(cwd, dir, storage) }
  const file = path.join(dir, 'active.jsonl')
  storage.writeTextSync(file, snapshot.jsonl)
  const manager = await SessionManager.open(file, dir, storage, { throwIfMissing: true, initialCwd: cwd })
  if (manager.getCwd() !== cwd) throw new Error('Cannot resume OMP outside the owning DSH workspace')
  // OMP reconstructs the latest physical leaf on open. Navigation by itself
  // does not append history, so apply the selected cursor before SDK hydration.
  if (snapshot.leaf === null) manager.resetLeaf()
  else if (manager.getLeafId() !== snapshot.leaf) manager.branch(snapshot.leaf)
  const children = snapshot.children ?? []
  const allowed = publications(children)
  for (const [name, transcript] of children) {
    storage.writeTextSync(path.join(manager.getArtifactsDir(), name), transcript)
  }
  if (!readOnly) {
    await restoreArtifacts(manager.getArtifactManager().dir, snapshot.files)
    const outputs = snapshot.outputs ?? []
    if (outputs.some(([name]) => !allowed.has(name))) throw new Error('ODSH_ARTIFACT：子任务记录不匹配。')
    await restoreArtifacts(manager.getArtifactsDir(), outputs)
  }
  return { storage, manager }
}

export async function openRuntime(request, send, signal, ui, actions) {
  const { cwd, model: route, sdk = {}, trusted, apiKey, thinkingLevel } = request
  const settings = Settings.isolated({
    ...request.settings,
    ...(request.host && { modelRoles: request.host.roles }),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    'task.crossInstance': false,
    'task.workerThreads': 0,
    'task.speculativeLaunch': false,
    'mcp.shared': false,
    'lsp.shared': false,
    'lsp.lazy': true,
    'lsp.projectConfig': false,
    'lsp.localBinaries': false,
    'lsp.workspaceDiagnostics': false,
    'lsp.diagnosticsOnWrite': false,
    'lsp.diagnosticsOnEdit': false,
    'lsp.formatOnWrite': false,
  })
  const auth = await AuthStorage.create(':memory:')
  const registry = new ModelRegistry(auth, undefined, { settings, ignoreLocalModelConfig: true, cacheDbPath: ':memory:' })
  if (request.host) registerHost(registry, request.host, send, actions)
  else {
    if (!apiKey) throw new Error('Missing OHMYDSH_API_KEY')
    auth.keys.setRuntime(route.provider, apiKey)
    if (route.baseUrl) {
      const { provider, api, baseUrl, ...descriptor } = route
      registry.registerProvider(provider, { api, baseUrl, apiKey, models: [descriptor] })
    }
  }
  const selected = registry.find(route.provider, route.id)
  if (!selected) throw new Error(`Unknown OMP model ${route.provider}/${route.id}`)
  const model = request.maxTokens === undefined ? selected : {
    ...selected, maxTokens: Math.min(request.maxTokens, selected.maxTokens),
  }
  const { storage, manager } = await restore(request)
  signal.throwIfAborted()
  // The SDK walks ancestors, including the real home when the workspace is nested
  // below it. Never inject those unrelated instructions or global skills.
  const root = realpathSync(cwd)
  function local(file) {
    try {
      const rel = path.relative(root, realpathSync(file))
      return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`)
    } catch { return false }
  }
  const disabled = cfgDisabledExtensions.get(settings)
  const [contextFiles, discovered] = await Promise.all([
    sdk.noContextFiles ? [] : discoverContextFiles(cwd, undefined, disabled),
    discoverSkills(cwd, undefined, { ...cfgSkills.get(settings), disabledExtensions: disabled }),
  ])
  const { session, setToolUIContext } = await createAgentSession({
    cwd, settings, sessionManager: manager, modelRegistry: registry, model, thinkingLevel,
    contextFiles: contextFiles.filter(file => local(file.path)),
    skills: discovered.skills.filter(skill => local(skill.filePath)),
    getApiKey: selected => {
      if (request.host && request.host.routes[`${selected.provider}/${selected.id}`] && selected.api === route.api) return kNoAuth
      if (selected.provider !== model.provider || selected.baseUrl !== model.baseUrl) throw new Error('Unconfigured OMP provider route')
      return apiKey
    },
    toolNames: sdk.toolNames, restrictToolNames: sdk.restrictToolNames,
    spawns: sdk.spawns, skillPaths: sdk.skillPaths, noContextFiles: sdk.noContextFiles,
    systemPrompt: sdk.systemPrompt, systemPromptTemplate: sdk.systemPromptTemplate,
    customSystemPrompt: sdk.customSystemPrompt, appendSystemPrompt: sdk.appendSystemPrompt,
    enableMCP: trusted && sdk.enableMCP !== false, disableExtensionDiscovery: !trusted,
    preloadedCustomToolPaths: trusted ? undefined : [],
    additionalExtensionPaths: trusted ? sdk.additionalExtensionPaths : undefined,
    enableLsp: sdk.enableLsp !== false, hasUI: false,
    interactivePrompts: !!ui,
    printMode: true, waitShellJobs: sdk.waitShellJobs,
  })
  // Match OMP's interactive mode controllers only on explicit operator opt-in.
  // A restricted roster must not acquire hidden tools through this path.
  if (sdk.planReview === true || sdk.guidedGoal === true) {
    if (sdk.restrictToolNames || (sdk.planReview && sdk.guidedGoal)) throw new Error('计划与目标模式互斥，且不能扩展受限工具清单。')
    const allowed = session.getEnabledToolNames()
    if (sdk.planReview === true) {
      session.setPlanModeState({ enabled: true, planFilePath: 'local://review-plan.md', workflow: 'parallel', reentry: false })
      await session.setActiveToolsByName(allowed.filter(name => ['read', 'write', 'glob', 'grep'].includes(name)))
    } else {
      if (request.settings?.['goal.enabled'] === false) throw new Error('goal.enabled 已关闭。')
      await session.setActiveToolsByName([...new Set([...allowed, 'goal'])])
    }
  }
  // OMP CLI main.ts installs this factory outside createAgentSession. Each
  // worker has exactly one root. Only a new, policy-checked message may wake
  // one of its saved children; reading a parked history starts no work.
  const revive = createPersistedSubagentReviverFactory({
    session, authStorage: auth, modelRegistry: registry, settings, enableLsp: sdk.enableLsp !== false,
  })
  const contract = new Bun.CryptoHasher('sha256').update(JSON.stringify([trusted, sdk, request.settings, ...request.host ? [request.host.roles] : []])).digest('hex')
  const contracts = new Map(request.snapshot?.contracts ?? [])
  const saved = new Set(request.snapshot?.children?.map(([name]) => name))
  AgentLifecycleManager.global().setPersistedSubagentReviverFactory(async ref => {
    if (!ref.sessionFile || path.dirname(ref.sessionFile) !== manager.getArtifactsDir() || !storage.existsSync(ref.sessionFile)) return
    const child = path.basename(ref.sessionFile)
    if (saved.has(child) && contracts.get(child) !== contract) {
      return { refused: '子任务的原始设置或信任级别不匹配，请读取 history:// 后重新分派。' }
    }
    return revive(ref)
  }, () => Math.trunc(Number(cfgTaskAgentIdleTtlMs.get(settings)) || 0))
  if (ui) setToolUIContext(ui, true)
  // On reload OMP materializes a notebook as a new custom message. A live
  // turn that just updated its notes has no such extra block yet. Keep the
  // observed projection until the SDK itself rebuilds it (e.g. compaction).
  const isNote = message => message.role === 'custom' && message.customType === 'experimental_context_notes'
  if (request.snapshot?.visibleNotes === false && session.messages.some(isNote)) {
    session.agent.replaceMessages(session.messages.filter(message => !isNote(message)))
  }
  let lastSnapshot, files = request.snapshot?.files ?? []
  let outputs = request.snapshot?.outputs ?? []
  let kernel = request.snapshot?.kernel ?? false
  let interrupted = request.snapshot?.interrupted ?? false
  let pendingNotice = recoveryNotice(request.snapshot, request.readOnly)
  let lastAutoCompaction = request.snapshot?.lastAutoCompaction
  let pendingOutcome
  // A method can fall through to another. Report the final outcome once, never
  // write SDK notices into the model history or emit frames between turns.
  const unsubscribeCompaction = session.subscribe(event => {
    const outcome = autoCompactionOutcome(event)
    if (outcome) pendingOutcome = lastAutoCompaction = outcome
  })
  async function checkpoint(capture = false) {
    await manager.flush()
    const file = manager.getSessionFile()
    if (!file || !storage.existsSync(file)) return
    const jsonl = storage.readTextSync(file)
    const children = storage.listFilesSync(manager.getArtifactsDir(), '*.jsonl')
      .map(file => [path.basename(file), storage.readTextSync(file)])
    if (capture && !request.readOnly) {
      files = await captureArtifacts(manager.getArtifactManager().dir)
      if (children.length) outputs = await captureArtifacts(manager.getArtifactsDir(), publications(children))
    }
    // Never stamp a previously unknown child with the new caller's grants.
    for (const [name] of children) if (!saved.has(name)) contracts.set(name, contract)
    const text = JSON.stringify({ jsonl, leaf: manager.getLeafId(), files, children, outputs, lastAutoCompaction,
      visibleNotes: session.messages.some(isNote), kernel, interrupted, contracts: [...contracts] })
    if (jsonl && text !== lastSnapshot) {
      lastSnapshot = text
      send({ type: 'snapshot', text })
    }
  }
  return {
    async turn(input, signal) {
      const stream = output(send)
      const record = input.syncHistory && rootCards(send)
      let writes = Promise.resolve()
      const unsubscribe = session.subscribe(event => {
        stream.event(event)
        if (record && event.type === 'message_end') record(event.message)
        if (event.type === 'message_end' && event.message.role === 'toolResult' &&
            event.message.toolName === 'eval' && !event.message.isError) kernel = true
        if (event.type === 'message_end' || event.type === 'turn_end') {
          writes = writes.then(() => checkpoint(event.type === 'turn_end'))
          writes.catch(() => session.abort())
        }
      })
      const abort = () => { void session.abort() }
      signal.addEventListener('abort', abort, { once: true })
      try {
        signal.throwIfAborted()
        const result = await operate(input.text, session, manager, lastAutoCompaction)
        if (result !== undefined) {
          send({ type: 'block-start', index: 0, blockType: 'text' })
          send({ type: 'text-delta', index: 0, text: result })
          send({ type: 'block-end', index: 0, block: { type: 'text', text: result } })
          send({ type: 'finish', reason: { kind: 'stop' } })
          return
        }
        if (pendingNotice) {
          send({ type: 'notice', event: 'recovery', message: pendingNotice })
          await session.sendCustomMessage({ customType: 'ohmydsh-recovery', display: false, content: pendingNotice }, { deliverAs: 'nextTurn' })
          pendingNotice = ''
          kernel = false
        }
        // An intermediate snapshot is never proof a long-running turn ended.
        interrupted = true
        const admitted = await session.prompt(input.text, { images: input.images })
        if (admitted && cfgAsyncPrintWake.get(session.settings)) await session.waitForRunEnd()
        session.prepareForHeadlessAdvisorDrain()
        await session.waitForIdle()
        signal.throwIfAborted()
        stream.finish()
        interrupted = Boolean(session.getAsyncJobSnapshot()?.running.length)
      } finally {
        unsubscribe()
        signal.removeEventListener('abort', abort)
        await writes
        await checkpoint(true)
        if (pendingOutcome) {
          send({ type: 'notice', event: 'auto-compact', outcome: pendingOutcome })
          pendingOutcome = undefined
        }
      }
    },
    async dispose() {
      unsubscribeCompaction()
      try { await session.dispose() } finally { await auth.close() }
    },
  }
}
