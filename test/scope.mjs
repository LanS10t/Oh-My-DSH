import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function branchChecks({ respond, trace, client, host, reference, call, env }) {
  const first = randomUUID(), second = randomUUID(), reply = randomUUID()
  const read = token => ({ path: `agent://${token}` })
  const spawn = task => ({ context: 'isolated test', tasks: [{ name: 'Verifier', task, solutionSpace: 'fixed answer' }] })
  const latest = rows => rows.at(-1).messages.at(-1).content
  const visible = rows => JSON.stringify(rows[0].messages).includes(first)
  function scenario() {
    const counts = new Map()
    const groups = new Map()
    respond(body => {
      const messages = body.messages
      const last = messages.filter(m => m.role === 'user').map(m => JSON.stringify(m.content))
      if (last.some(s => s.includes('Complete assignment thoroughly'))) {
        if (last.some(s => s.includes('reply-to-parent'))) return [{ content: reply }]
        return [{ content: last.some(s => s.includes('second publication')) ? second : first }]
      }
      const command = last.findLast(s => s.includes('scope:'))?.match(/scope:([a-z]+)/)?.[1]
      if (!groups.has(command)) groups.set(command, [])
      groups.get(command).push(body)
      const count = (counts.get(command) ?? 0) + 1
      counts.set(command, count)
      if (count === 1) {
        if (command === 'publish' || command === 'again') return call('task', spawn(command === 'again' ? 'second publication' : 'first publication'), command)
        if (command === 'history') return call('read', { path: 'history://Verifier' }, command)
        if (command === 'message') return call('write', { ...read('Verifier'), content: 'reply-to-parent' }, command)
        if (['read', 'fresh', 'old', 'second', 'protected'].includes(command)) return call('read', read(command === 'second' ? 'Verifier-2' : 'Verifier'), command)
      }
      if (count === 2 && ['publish', 'again', 'message'].includes(command)) return call('wait', {}, command + '_wait')
      return [{ content: 'accepted' }]
    })
    return groups
  }
  const base = ['scope:anchor', '/qa-leaf', 'scope:publish']
  const fork = ['/qa-branch', 'scope:sibling', 'scope:read', 'scope:again', 'scope:old', 'scope:second']
  const control = scenario()
  await reference([...base, 'scope:history', 'scope:message', ...fork])
  assert.match(latest(control.get('history')), /\(idle\)/)
  assert.ok(JSON.stringify(control.get('message')).includes(reply))
  assert.ok(!visible(control.get('read')))
  assert.equal(latest(control.get('read')).trim(), reply)
  assert.equal(latest(control.get('old')).trim(), reply)
  assert.equal(latest(control.get('second')).trim(), second)
  const actual = scenario()
  let resume, leaf
  await client({}, async (turn, _, owner) => {
    resume = owner.sessionId
    await turn(base[0]); leaf = JSON.parse(await turn('/omp-tree')).leaf
    await turn(base[2])
    assert.ok(JSON.stringify(actual.get('publish')).includes(first))
  }, { eof: true })
  await client({}, async turn => {
    await turn('scope:history')
    assert.match(latest(actual.get('history')), /\(parked\)/)
    await turn('scope:message')
    const posted = actual.get('message')[1].messages.at(-1).content
    assert.match(posted, /revived/)
    assert.ok(JSON.stringify(actual.get('message')).includes(reply))
    await turn('/omp-branch ' + leaf)
  }, { resume, eof: true })
  await client({}, async turn => {
    for (const prompt of fork.slice(1)) await turn(prompt)
    assert.ok(!visible(actual.get('read')))
    assert.equal(latest(actual.get('read')).trim(), reply)
    assert.equal(latest(actual.get('old')).trim(), reply)
    assert.equal(latest(actual.get('second')).trim(), second)
  }, { resume, eof: true })
  await client({}, async turn => {
    await turn('scope:fresh')
    assert.ok(!JSON.stringify(actual.get('fresh')).includes(reply))
    assert.ok(!JSON.stringify(actual.get('fresh')).includes(first))
  })
  // A resumed write to a parked agent can spawn work. Rejecting the task
  // capability must prevent delivery; only a fresh decision can retry.
  const refused = []
  for (const decision of ['rejected', 'allowed-once', 'rejected']) {
    const round = scenario()
    await client({ OHMYDSH_APPROVAL: '["task"]' }, async turn => {
      await turn('scope:message', undefined, decision === 'rejected' ? 'error' : 'completed')
      const delivered = round.get('message')[1].messages.at(-1).content
      if (decision === 'rejected') {
        assert.match(delivered, /approval: rejected/)
        assert.ok(!trace.some(row => JSON.stringify(row.messages.at(-1)).includes('Incoming IRC')))
      } else assert.match(delivered, /revived/)
    }, { resume, decide(req) {
      assert.match(req.reason, /agent:\/\/Verifier/)
      refused.push(decision)
      return decision
    } })
  }
  assert.deepEqual(refused, ['rejected', 'allowed-once', 'rejected'])

  // SDK stdio has no fork verb. Use DSH's real persisted SessionData fork
  // seam as the Web controller does, not a copy or an invented parent id.
  const profile = join(env.DSH_HOME, 'profiles', 'sdk')
  const child = 'session-' + randomUUID()
  await writeFile(join(profile, 'fork.mjs'), `export const inject = ['sessionQuery']
    export function apply(ctx) {
      ctx.on('agent/pre-step', async (_, next) => {
        const source = await ctx.sessionQuery.observeSession('${resume}')
        try {
          const at = source.events.findLast(event => event.type === 'turn/end').seq
          const data = await source.data.fork('${child}', { at, meta: {} })
          try {
            if (!data.header.isSeeded || data.header.parentSession) throw new Error('unexpected ordinary fork header')
            await data.flush()
          } finally { await data.close() }
        } finally { source[Symbol.dispose]() }
        return next()
      })
    }`)
  const patch = join(profile, 'cordis.patch.yml')
  await writeFile(patch, '- insert:\n    - id: fork-control\n      name: ./fork.mjs\n')
  try { await client({}, turn => turn('/omp-help')) } finally { await writeFile(patch, '[]\n') }
  for (const phase of ['first', 'again']) {
    const group = scenario()
    await client({}, async turn => { await turn('scope:fresh') }, { resume: child })
    assert.ok(!JSON.stringify(group.get('fresh')).includes(reply), phase)
    assert.ok(!visible(group.get('fresh')), phase)
    assert.match(latest(group.get('fresh')), /No artifacts|not found/i)
  }
  console.log('SCOPE ordinary persisted DSH fork: no reliable parent key, no inherited OMP publications before or after restart')
  scenario()
  const { sessionId } = await host('scope:publish')
  await host('scope:protected', { id: sessionId, args: ['--permission-mode', 'read-only'] })
  assert.match(latest(trace), /ODSH_UNLOADED/)
  console.log('SCOPE live idle and restored parked act differently; explicit message revives; sibling sees only requested result; same-name suffix; fresh ID isolated; read-only unloaded')
}
