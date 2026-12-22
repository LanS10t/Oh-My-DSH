// Bun only. Deliberately does NOT import Oh-My-DSH or load its dispatch plugin.
import { createAgentSession, discoverContextFiles, discoverSkills, Settings } from '@oh-my-pi/pi-coding-agent/sdk'
import { join } from 'node:path'
import { ModelRegistry } from '@oh-my-pi/pi-coding-agent/config/model-registry'
import { SessionManager } from '@oh-my-pi/pi-coding-agent/session/session-manager'
import { MemorySessionStorage } from '@oh-my-pi/pi-coding-agent/session/session-storage'
import { AuthStorage } from '@oh-my-pi/pi-ai'
import { BUILTIN_TOOLS, HIDDEN_TOOLS } from '@oh-my-pi/pi-coding-agent/tools/registry'
import { SPECIAL_TOOL_NAMES } from '@oh-my-pi/pi-coding-agent/tools/special-tools'

const { model: { provider, api, baseUrl, ...model }, input, overrides, config, compact } = JSON.parse(await Bun.stdin.text())
const settings = Settings.isolated({ 'task.crossInstance': false, 'task.workerThreads': 0, 'task.speculativeLaunch': false,
  'mcp.shared': false, 'lsp.shared': false, ...overrides })
const auth = await AuthStorage.create(':memory:')
const registry = new ModelRegistry(auth, undefined, { ignoreLocalModelConfig: true, settings, cacheDbPath: ':memory:' })
registry.registerProvider(provider, { baseUrl, api, apiKey: 'local-only', models: [model] })
auth.keys.setRuntime(provider, 'local-only')
const cwd = process.cwd()
const { skills } = await discoverSkills(cwd)
const files = await discoverContextFiles(cwd)
const { session } = await createAgentSession({
  cwd, modelRegistry: registry, model: registry.find(provider, model.id), settings,
  skills: skills.filter(s => s.name === 'fixture-skill'),
  contextFiles: files.filter(f => f.path === join(cwd, 'AGENTS.md')),
  sessionManager: SessionManager.create(cwd, undefined, new MemorySessionStorage()),
  getApiKey: () => 'local-only', printMode: true, hasUI: false, enableLsp: false,
  disableExtensionDiscovery: true, enableMCP: false, preloadedCustomToolPaths: [], ...config,
})
try {
  // The unmodified SDK exposes these opt-in modes through its host API.
  if (config?.planReview) {
    session.setPlanModeState({ enabled: true, planFilePath: 'local://review-plan.md', workflow: 'parallel', reentry: false })
    await session.setActiveToolsByName(['read', 'write'])
  }
  if (config?.guidedGoal) await session.setActiveToolsByName(['read', 'goal'])
  if (!input.length) console.log(JSON.stringify({
    definitions: session.agent.normalizedTools().map(({ name, description, parameters }) => ({ name, description, parameters })),
    groups: { builtin: Object.keys(BUILTIN_TOOLS), hidden: Object.keys(HIDDEN_TOOLS), special: [...SPECIAL_TOOL_NAMES] },
    view: { active: session.getActiveToolNames(), mounted: session.getMountedToolCommandNames(), registered: session.getAllToolNames() },
  }))
  let leaf
  for (const text of input) {
    if (text === '/qa-leaf') leaf = session.sessionManager.getLeafId()
    else if (text === '/qa-branch') await session.navigateTree(leaf, { summarize: false, requireIdle: true })
    else if (text === '/omp-compact' && compact) await session.compact()
    else {
      await session.prompt(text)
      await session.waitForRunEnd()
      await session.waitForIdle()
    }
  }
} finally {
  await session.dispose()
  await auth.close()
}
process.exit(0)
