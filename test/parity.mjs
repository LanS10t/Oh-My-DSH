import assert from 'node:assert/strict'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

// Exercise the published SDK without the Bun interception hooks and the DSH
// bundle independently. The keys must equal OMP's actual factory exports.
const limits = {
  security_scan: 'status error only', debug: 'stock DAP replies; Windows host EPERM', github: 'CLI stream double', gitlab: 'CLI stream double',
  find: 'actual fixture file and loopback judge', lsp: 'stock hover; host status, approval and confinement boundary', web_search: 'loopback SearXNG',
  memory_edit: 'scoped update + recall', retain: 'local mnemopi', recall: 'retrieval + update', reflect: 'local factual synthesis',
  learn: 'local lesson', manage_skill: 'create, duplicate, delete', think: 'Anthropic fixture', yield: 'submit + next prompt',
  goal: 'guided mode create/get/complete', video_read: 'no video attachment; unknown id only', ast_edit: 'commit/discard proposals',
  resolve: 'applied AST change', reject: 'unmodified AST file', propose: 'validated review, no auto-approval', report_issue: 'loopback collector',
}
const otherChecks = {
  read: 'text/error/image/restart', write: 'decision + file', edit: 'file mutation', bash: 'mounted MCP',
  eval: 'JS kernel + nested denial', ask: 'SDK user question', new_context: 'explicit rollover and resumed notes',
  task: 'isolated child + return', wait: 'explicit rendezvous while child is active', checkpoint: 'paired checkpoint', rewind: 'report retained',
}

export async function parityChecks({ cwd, sequence, tool, trace, reference, host, compare, digest }) {
  const call = (name, input) => [{ tool_calls: [tool(name, input)] }]
  const settings = { 'compaction.experimentalContextManagement': true, 'checkpoint.enabled': true,
    'todo.reminders': false, 'astGrep.enabled': true, 'astEdit.enabled': true, 'security.enabled': true,
    'find.enabled': true, 'github.enabled': true, 'gitlab.enabled': true }
  const sdk = { restrictToolNames: true, toolNames: ['read', 'write', 'glob', 'grep', 'checkpoint', 'ast_grep', 'ast_edit',
    'context_notes', 'new_context', 'todo', 'find', 'security_scan', 'github', 'gitlab'] }
  const extra = { OHMYDSH_SETTINGS: JSON.stringify(settings), OHMYDSH_SDK: JSON.stringify(sdk) }
  const local = 'local://parity/receipt.txt'
  const cases = [
    ['glob', { path: '*.js' }, /math.js/],
    ['grep', { path: 'math.js', pattern: 'sum' }, /sum/],
    ['ast_grep', { path: 'math.js', pat: 'sum($A, $B)' }, /A=2/],
    ['context_notes', { text: 'note-resume' }, /saved/],
    ['context_notes', {}, /note-resume/],
    ['todo', { op: 'init', list: [{ phase: 'session', items: ['cross-process'] }] }, /cross-process/],
    ['todo', { op: 'done', task: 'cross-process' }, /1\/1/],
    ['write', { path: local, content: 'receipt-42' }, /receipt.txt/],
    ['read', { path: local }, /receipt-42/],
    ['read', { path: 'absent.txt' }, /not found/],
  ]
  const inventory = await reference([], settings, sdk)
  const view = JSON.parse((await host('/omp-tools', { extra })).text)
  assert.deepEqual(view, inventory.view)
  const compared = new Set()
  // Compare one continuous SDK session against separate DSH processes.
  for (const [name] of cases) assert.ok(view.active.includes(name), `missing optional ${name}`)
  const prompts = cases.map(([name], index) => `${index}: ${name}`)
  const replies = cases.flatMap(([name, args], index) => [call(name, args), [{ content: `result ${index}` }]])
  sequence(...replies)
  await reference(prompts, settings, sdk)
  const direct = trace.slice()
  assert.equal(direct.length, replies.length)
  sequence(...replies)
  let id
  for (const [index, prompt] of prompts.entries()) {
    id = (await host(prompt, { id, extra })).sessionId
    const [name, , pattern] = cases[index]
    const body = trace[index * 2 + 1]
    const latest = request => request.messages.findLast(m => m.role === 'tool')
    assert.match(latest(body).content, pattern)
    assert.deepEqual(latest(body), latest(direct[index * 2 + 1]), name)
    assert.equal(digest(body.tools), digest(direct[index * 2 + 1].tools), name)
    compared.add(name)
  }
  assert.equal(trace.length, direct.length)
  trace.forEach((body, i) => compare(body, direct[i]))
  console.log(`PASS ${trace.length} complete optional requests including restarted tool results, failures and history`)
  const names = Object.values(inventory.groups).flat()
  assert.deepEqual(Object.keys({ ...otherChecks, ...limits, ...Object.fromEntries([...compared].map(k => [k, true])) }).sort(), names.slice().sort())
  for (const [group, members] of Object.entries(inventory.groups)) {
    for (const name of members) {
      const surface = view.active.includes(name) ? 'active' : view.mounted.includes(name) ? 'mounted' : view.registered.includes(name) ? 'registered' : 'absent'
      console.log(`OMP ${group}/${name} restricted=${surface}: ${compared.has(name) ? 'wire parity' : otherChecks[name] ?? limits[name]}`)
    }
  }
  const branch = JSON.parse((await host('/omp-tree', { id, extra })).text)
  sequence()
  await host('discarded turn', { id, extra })
  await host(`/omp-branch ${branch.leaf}`, { id, extra })
  await host('after restart', { id, extra })
  assert.doesNotMatch(JSON.stringify(trace.at(-1).messages), /discarded turn/)
  assert.match(JSON.stringify(trace.at(-1).messages), /receipt-42/)
  assert.match((await host('/omp-todo', { id, extra })).text, /cross-process/)
  console.log('PASS branch cursor and todo survive headless process restart')

  const path = 'approval-contrast.txt'
  const attempt = call('write', { path, content: 'contrast' })
  sequence(attempt)
  await reference(['approval contrast'])
  const original = trace.slice()
  assert.equal(await readFile(join(cwd, path), 'utf8'), 'contrast')
  await rm(join(cwd, path))
  sequence(attempt)
  const refused = await host('approval contrast', { fail: true, extra: { OHMYDSH_APPROVAL: '["write"]' } })
  compare(trace[0], original[0])
  assert.match(refused.reason.error.message, /OHMYDSH_DENIED/)
  assert.match(trace[1].messages.at(-1).content, /DSH approval/)
  await assert.rejects(readFile(join(cwd, path)), { code: 'ENOENT' })
  console.log('PASS intentional host-policy delta: same request, original writes, DSH denies without mutation')
}
