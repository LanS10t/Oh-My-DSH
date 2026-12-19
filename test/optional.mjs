import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dependencyChecks } from './dependencies.mjs'
import { branchChecks } from './scope.mjs'
import { editorChecks } from './editors.mjs'
import { modalityChecks } from './modalities.mjs'

export async function optionalChecks(fixture) {
  const { cwd, client, respond, trace, tool, reference, digest, model } = fixture
  const only = process.argv.includes('--tools') ? process.env.OHMYDSH_TEST_GROUP : undefined
  const selected = group => !only || only === group
  const names = requests => requests[0].tools.map(t => t.function.name)
  const delivered = requests => requests.at(-1).messages.filter(m => m.role === 'tool')
  const receipt = (requests, index = -1) => delivered(requests).at(index)?.content ?? ''
  const call = (name, args, i) => [{ tool_calls: [{ ...tool(name, args), id: `qa_${i}` }] }]
  // Collect real request bodies in memory. Keep endpoint responses out of the
  // assertions: results are checked only after the next provider POST.
  async function pair(label, { settings = {}, config = {}, environment = {}, model: route = model,
    prompts = [label], steps, check, before, deny, exact = true }) {
    const extra = { ...environment, OHMYDSH_SDK: JSON.stringify(config), OHMYDSH_SETTINGS: JSON.stringify(settings), OHMYDSH_MODEL: JSON.stringify(route) }
    const run = async mode => {
      await before?.(mode)
      let n = 0
      respond(body => {
        if (!body.tools) return [{ content: 'YES' }]
        const step = steps[n++]
        if (!step) return [{ content: 'finished' }]
        const [name, args] = typeof step === 'function' ? step(trace) : step
        return call(name, args, n)
      })
      if (mode === 'stock') await reference(prompts, settings, config, route, environment)
      else await client(extra, async turn => {
        for (const prompt of prompts) await turn(prompt)
      }, { eof: true })
      const rows = trace.filter(row => row.tools)
      assert.ok(n >= steps.length, `${label}: tool sequence incomplete`)
      const calls = rows.flatMap(row => row.messages.filter(m => m.role === 'assistant').flatMap(m => m.tool_calls ?? []))
      const requested = [...new Set(calls.map(c => c.function.name))]
      for (const name of requested) assert.ok(names(rows).includes(name), `${label}: ${name} not advertised`)
      await check(rows, mode)
      return rows
    }
    const stock = await run('stock')
    const dsh = await run('host')
    assert.deepEqual(dsh.map(r => digest(r.tools)), stock.map(r => digest(r.tools)), `${label}: tool schemas`)
    assert.deepEqual(dsh.map(r => r.messages.map(m => m.role)), stock.map(r => r.messages.map(m => m.role)), `${label}: roles`)
    if (exact) assert.deepEqual(delivered(dsh), delivered(stock), `${label}: complete result blocks`)
    if (deny?.length) {
      await before?.('deny')
      const denied = []
      let i = 0
      respond(() => i < deny.length ? call(...deny[i++], i) : [{ content: 'stop' }])
      await client({ ...extra, OHMYDSH_APPROVAL: '["*"]' }, async turn => {
        await turn('blocked ' + label, undefined, 'error')
      }, { decide: req => { denied.push(req.toolName); return 'rejected' } })
      assert.deepEqual(denied, deny.map(([name]) => name))
      for (const result of delivered(trace)) assert.match(result.content, /DSH approval: rejected/)
    }
    console.log(`PAIR ${label}: ${stock.length} requests, schemas identical, ${exact ? 'exact results' : 'semantic assertions'}, rejected=${deny?.length ?? 0}`)
  }
  const fx = { ...fixture, pair, selected, receipt, call }
  if (selected('scope')) await branchChecks(fx)
  if (selected('local')) await localChecks(fx)
  if (selected('memory')) await memoryChecks(fx)
  if (selected('services')) await dependencyChecks(fx)
  if (selected('modes')) await modeChecks(fx)
  if (selected('editors')) await editorChecks(fx)
  if (selected('modalities')) await modalityChecks(fx)
}

async function modeChecks({ pair, receipt }) {
  const proposal = ['propose', { title: 'review' }]
  await pair('plan review', {
    config: { planReview: true, toolNames: ['read', 'write'] },
    steps: [['propose', { title: 'missing' }], ['write', { path: 'local://review-plan.md', content: '# Review\n\nVerify locally.' }], proposal],
    deny: [proposal],
    check(rows) {
      assert.match(receipt(rows, 0), /Plan file not found/)
      assert.match(receipt(rows), /Plan ready for review/)
    },
  })
  const create = ['goal', { op: 'create', objective: 'local objective' }]
  await pair('guided goal', {
    config: { guidedGoal: true, toolNames: ['read'] },
    steps: [['goal', { op: 'create' }], create, ['goal', { op: 'get' }], ['goal', { op: 'complete' }]],
    deny: [create], exact: false,
    check(rows) {
      assert.match(receipt(rows, 0), /objective is required/)
      assert.match(receipt(rows, 2), /local objective.*active/s)
      assert.match(receipt(rows), /Status: complete/)
    },
  })
}

async function localChecks({ cwd, pair, receipt }) {
  const file = join(cwd, 'shape.js')
  const original = 'const total = sum(2, 3);\n'
  const ast = ['ast_edit', { ops: [{ pat: 'sum($A, $B)', out: 'add($A, $B)' }], paths: ['shape.js'] }]
  const accept = ['resolve', { reason: 'apply locally' }], reject = ['reject', { reason: 'discard locally' }]
  const config = { toolNames: ['edit', 'read', 'ast_edit'] }
  for (const [action, published] of [[reject, false], [accept, true]]) {
    await pair(action[0], {
      config, settings: { 'astEdit.enabled': true }, before: () => writeFile(file, original),
      steps: [ast, action, action], deny: [ast, action],
      async check(rows) {
        assert.match(receipt(rows, 0), /proposal|staged/i)
        assert.match(receipt(rows, 1), published ? /Applied/ : /Discarded/)
        assert.match(receipt(rows), /no pending action/i)
        assert.equal((await readFile(file, 'utf8')).trim(), original.replace('sum', published ? 'add' : 'sum').trim())
      },
    })
    assert.equal(await readFile(file, 'utf8'), original)
  }
  const find = ['find', { query: 'locate apricot marker', grep_keywords: ['apricot'], path: 'lookup.txt' }]
  await writeFile(join(cwd, 'lookup.txt'), 'apricot fixture 776')
  await pair('find', {
    config: { toolNames: ['find'], restrictToolNames: true }, settings: { 'find.enabled': true },
    steps: [find, ['find', { query: '', grep_keywords: [] }]], deny: [find], exact: false,
    check(rows) {
      assert.match(receipt(rows, 0), /lookup.txt:1.*apricot fixture 776/)
      assert.match(receipt(rows, 0), /verified 1 passages/)
      assert.match(receipt(rows), /non-empty/)
    },
  })
  // Status only. Never start a scan, access a repository service, or claim
  // that the missing-operation result is evidence of a successful scan.
  const status = ['security_scan', { action: 'status', operation_id: 'synthetic-unknown' }]
  await pair('security_scan/error-only', {
    config: { toolNames: ['security_scan'], restrictToolNames: true }, settings: { 'security.enabled': true },
    steps: [status], deny: [status], check: rows => assert.match(receipt(rows), /Unknown security operation/),
  })
  const submit = ['yield', { data: { receipt: 'result-42' } }]
  await pair('yield', {
    config: { toolNames: ['yield'], restrictToolNames: true }, prompts: ['submit', 'follow-up'], steps: [submit], deny: [submit],
    check(rows) { assert.match(receipt(rows), /Result submitted/); assert.match(JSON.stringify(rows.at(-1).messages), /result-42/) },
  })
}

async function memoryChecks({ cwd, pair, receipt }) {
  const remember = ['retain', { items: [{ content: 'Greenleaf uses APRICOT742 for local tests.' }] }]
  const recall = ['recall', { query: 'Greenleaf' }], reflect = ['reflect', { query: 'Greenleaf' }]
  const change = id => ['memory_edit', { op: 'update', id, content: 'Greenleaf uses PLUM883.' }]
  await pair('mnemopi', {
    config: { toolNames: ['memory_edit', 'retain', 'recall', 'reflect'] },
    settings: { 'memory.backend': 'mnemopi', 'mnemopi.bank': 'isolated', 'mnemopi.llmMode': 'none',
      'mnemopi.noEmbeddings': true, 'mnemopi.autoRecall': false, 'mnemopi.autoRetain': false, 'mnemopi.proactiveLinking': false },
    steps: [remember, recall, rows => change(receipt(rows).match(/id: ([a-f0-9]+)/)?.[1] ?? 'missing'), recall, reflect, change('missing')],
    exact: false, deny: [remember, recall, reflect, change('missing')],
    check(rows) {
      assert.match(receipt(rows, 0), /1 memory stored/)
      assert.match(receipt(rows, 1), /APRICOT742/)
      assert.match(receipt(rows, 2), /updated/)
      assert.match(receipt(rows, 3), /PLUM883/)
      assert.doesNotMatch(receipt(rows, 3), /APRICOT742/)
      assert.match(receipt(rows, 4), /PLUM883/)
      assert.match(receipt(rows), /not found/)
    },
  })
  const create = ['manage_skill', { action: 'create', name: 'qa-local', description: 'isolated task', body: 'Use fixture data.' }]
  const drop = ['manage_skill', { action: 'delete', name: 'qa-local' }]
  const lesson = ['learn', { memory: 'Test records should carry the local fixture id.' }]
  await pair('skill-and-lesson', {
    settings: { 'autolearn.enabled': true, 'memory.backend': 'local' }, config: { toolNames: ['manage_skill', 'learn'] },
    steps: [create, create, drop, lesson], deny: [lesson, create], exact: false,
    check(rows) {
      assert.match(receipt(rows, 0), /Created managed skill/)
      assert.match(receipt(rows, 1), /already|exists/)
      assert.match(receipt(rows, 2), /Deleted|Removed/)
      assert.match(receipt(rows), /Lesson stored/)
    },
  })
}
