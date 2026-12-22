import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sdkClient } from './sdk.mjs'

export async function modelChecks({ cwd, dir, dsh, model, start, launch, tool, sequence, trace, unpacked, reference, digest }) {
  const env = { DSH_HOME: join(dir, 'native-selection'), OHMYDSH_STATE: undefined,
    OHMYDSH_MODEL: undefined, OHMYDSH_API_KEY: undefined, DSH_LOCAL_PROBE: 'loopback-only' }
  const providers = {}
  for (const [name, api, id] of [['fixture', 'openai-completions', model.id], ['other', 'openai-responses', 'alt-model']]) {
    providers[name] = { api, baseURL: model.baseUrl, apiKeyEnv: 'DSH_LOCAL_PROBE', models: [{ id, contextWindow: 128000, maxTokens: 8192 }] }
  }
  providers.fixture.models.push({ id: 'reasoner', contextWindow: 128000, maxTokens: 8192, reasoningEfforts: { low: 'low', high: 'high' } })
  const file = join(dir, 'native.yml')
  const patch = preset => writeFile(file, JSON.stringify([{ id: 'llm-pi-ai', config: { providers } },
    { id: 'agent-preset-registry', config: { default: preset } }]))
  const client = sdkClient(extra => start(dsh, ['sdk-preset', '--patch', file], extra), cwd)
  const current = { provider: 'fixture', model: model.id }
  const other = { provider: 'other', model: 'alt-model' }
  const install = await launch(dsh, ['plugin', '--profile', 'sdk-preset', 'add', unpacked, '--offline', '--ignore-scripts'], env)
  assert.equal(install.code, 0, install.error)
  try {
    await patch('ohmydsh')
    const read = [{ tool_calls: [tool('read', { path: 'sample.txt' })] }]
    sequence(read)
    await reference(['read-native'])
    const [stock, stockNext] = trace
    let resume
    sequence(read)
    await client(env, async (turn, events, { sessionId }) => {
      resume = sessionId
      await turn('read-native')
      assert.equal(trace.length, 2)
      const [first, next] = trace
      assert.equal(first.model, model.id)
      assert.equal(first.tools.length, stock.tools.length)
      for (const { function: original } of stock.tools) {
        const actual = first.tools.find(t => t.function.name === original.name)?.function
        assert.equal(actual?.description, original.description, original.name)
        assert.deepEqual(actual.parameters, original.parameters, original.name)
      }
      const prompt = row => row.messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n')
      assert.equal(digest(prompt(first)), digest(prompt(stock)), 'OMP system prompt')
      assert.equal(digest(prompt(next)), digest(prompt(stockNext)), 'OMP follow-up system prompt')
      assert.deepEqual(next.tools, first.tools)
      assert.deepEqual(stockNext.tools, stock.tools)
      assert.equal(next.messages.at(-1).content, stockNext.messages.at(-1).content)
      assert.equal(next.messages.at(-1).tool_call_id, 'call0')
      assert.ok(!events.some(e => e.type === 'request/header' && e.data.header.tools?.length))
      console.log('PASS real DSH auth reference and OMP read, schemas + prompt:', first.tools.length, digest(first.tools), digest(prompt(first)))
      sequence()
      assert.match(await turn('/omp-import'), /插件固定/)
      assert.match(await turn('/omp-models'), /other\/alt-model/)
      assert.match(await turn('/omp-settings 压缩'), /compaction.thresholdPercent = -1/)
      for (const group of ['工具', '循环', '提示', '子任务', '模型']) assert.match(await turn('/omp-settings ' + group), /继承/)
      assert.match(await turn('/omp-settings lsp.enabled'), /lsp.enabled = true · 继承/)
      await turn('/omp-set lsp.enabled false')
      assert.ok(!JSON.parse(await turn('/omp-tools')).registered.includes('lsp'))
      await turn('/omp-reset lsp.enabled')
      assert.ok(JSON.parse(await turn('/omp-tools')).mounted.includes('lsp'))
      await turn('/omp-set grep.enabled false')
      await turn('/omp-set temperature 0.2')
      await turn('/omp-set maxTokens 1500')
      await turn('/omp-set compaction.methodOrder ["soft"]')
      await turn('/omp-set compaction.thresholdTokens 25000')
      await turn('/omp-set compaction.keepRecentTokens 0')
      await turn('/omp-set compaction.asyncEnabled false')
      assert.equal(trace.length, 0)
    }, current)
    await client(env, async turn => {
      assert.match(await turn('/omp-settings'), /fixture\/local-fixture（插件固定）/)
      sequence({ deltas: [{ content: 'high usage' }], tokens: 40000 }, [{ content: 'rollup marker' }])
      await turn('after-restart')
      await turn('after-pressure')
      assert.equal(trace[0].model, model.id)
      assert.equal(trace[0].temperature, 0.2)
      assert.equal(trace[0].max_tokens ?? trace[0].max_completion_tokens, 1500)
      assert.ok(!trace[0].tools.some(t => t.function.name === 'grep'))
      assert.match(JSON.stringify(trace[0].messages), /alpha-42/)
      assert.ok(trace.length >= 3 && JSON.stringify(trace.at(-1).messages).includes('rollup marker'), 'automatic OMP compaction')
      console.log('PASS restart, fixed route, temperature, output cap, disabled tool and automatic summary')
      sequence()
      await turn('/omp-follow')
      assert.equal(await turn('route-alt'), 'response fixture')
      assert.equal(trace[0].model, other.model)
      assert.doesNotMatch(JSON.stringify(trace), /alpha-42/)
      await turn('/omp-model fixture/local-fixture')
      await turn('/omp-reset grep.enabled')
      await turn('return-main')
      assert.ok(trace.at(-1).tools.some(t => t.function.name === 'grep'))
      assert.match(JSON.stringify(trace.at(-1).messages), /rollup marker/)
      await turn('/omp-follow')
      console.log('PASS follow, Responses, explicit override, reset and per-model history isolation')
    }, { ...other, resume })
    await client({ ...env, OHMYDSH_INTERACTIVE: '1' }, async turn => {
      await turn('/omp-thinking high')
      assert.match(await turn('/omp-settings reasoningEffort'), /"high" · 覆盖/)
      await turn('/omp-set role.task "fixture/local-fixture"')
      await turn('/omp-set includeModelInPrompt false')
      await turn('/omp-set tools.commands false')
      // eval's session tool list is populated when the Agent prepares a request,
      // not by normalizedTools() on the cold SDK catalog.
      sequence()
      await reference(['dispatch-local-task'], { 'tools.commands': false, includeModelInPrompt: false,
        modelRoles: { task: 'fixture/local-fixture' } }, { interactivePrompts: true },
        { ...model, id: 'reasoner', reasoning: true, input: ['text'] })
      // The original SDK probes reasoning effort support with tool-free arithmetic requests.
      const requests = trace.filter(r => r.tools?.length)
      assert.equal(requests.length, 1)
      const direct = requests[0].tools.map(t => t.function)
      const job = { context: 'local', tasks: [{ name: 'Verifier', task: 'check-local-task', solutionSpace: 'fixed answer' }] }
      sequence([{ tool_calls: [tool('task', job)] }])
      await turn('dispatch-local-task')
      assert.equal(trace[0].reasoning_effort, 'high')
      assert.doesNotMatch(trace[0].messages[0].content, /Model: fixture\/reasoner/)
      assert.deepEqual(trace[0].tools.map(t => t.function.name), direct.map(t => t.name))
      for (const expected of direct) {
        const spec = trace[0].tools.find(t => t.function.name === expected.name).function
        assert.equal(spec.description, expected.description, expected.name)
        assert.deepEqual(spec.parameters, expected.parameters, expected.name)
      }
      assert.ok(trace.some(r => r.model === model.id && JSON.stringify(r.messages).includes('check-local-task')))
      assert.equal(trace.at(-1).model, 'reasoner')
      assert.match(JSON.stringify(trace.at(-1).messages), /Verifier/)
      for (const key of ['role.task', 'includeModelInPrompt', 'tools.commands']) await turn('/omp-reset ' + key)
      await turn('/omp-follow')
      console.log('PASS task role, developer wake, reasoning, prompt switch and direct tool declarations')
    }, { provider: 'fixture', model: 'reasoner' })
    for (const command of ['grep.enabled 1', 'compaction.thresholdPercent 101', 'compaction.methodOrder ["invented"]', 'tools.approvalMode "off"', 'reasoningEffort "invalid"']) {
      sequence()
      await client(env, async turn => { await turn('/omp-set ' + command, undefined, 'error') }, current)
      assert.equal(trace.length, 0)
    }
    const saved = JSON.parse(await readFile(join(env.DSH_HOME, 'storages/ohmydsh/profiles/sdk-preset.json')))
    assert.equal(saved.route, undefined)
    assert.doesNotMatch(JSON.stringify(saved), /loopback-only|DSH_LOCAL_PROBE|invalid|invented|approvalMode|thresholdPercent/)
    await patch('standard')
    sequence()
    await client(env, async turn => { await turn('standard-only') }, current)
    assert.ok(trace[0].tools.some(t => t.function.name === 'todo_write' || t.function.name === 'pwsh'))
    assert.doesNotMatch(JSON.stringify(trace), /alpha-42|rollup marker/)
    console.log('PASS invalid settings fail closed and standard preset keeps native tools')
  } finally {
    const remove = await launch(dsh, ['plugin', '--profile', 'sdk-preset', 'remove', 'ohmydsh'], env)
    assert.equal(remove.code, 0, remove.error)
  }
}
