import test from 'node:test'
import assert from 'node:assert/strict'
import { inputFor } from '../src/plugin.mjs'
import { registerDispatcher } from '../src/dispatch.mjs'
import { execute } from '../src/channel.mjs'
import { languageService, verifiedServer } from '../src/lsp.mjs'
import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'

const signal = new AbortController().signal
const agent = { session: { id: 'synthetic' } }
const policy = { mode: 'read-only', workspaceRoot: resolve('.') }
const frame = { tool: 'write', input: { path: 'file.txt', content: 'fixture' } }

test('admitted text and decoded image survive without replaying old turns or duplicating host catalogs', async () => {
  const ctx = { attachments: { async readImage(ref) { return { ref, data: Uint8Array.of(1, 2, 3) } } } }
  const msg = (text, kind) => ({ role: 'user', source: { kind }, content: [{ type: 'text', text }] })
  const current = msg('current', 'user')
  current.content.push({ type: 'image', attachment: { mediaType: 'image/png' } })
  const messages = [msg('past', 'user'), { role: 'assistant' }, current, msg('duplicate', 'skill-catalog'), msg('duplicate', 'runtime-context')]
  assert.deepEqual(await inputFor(ctx, { signal, messages }), {
    text: 'current', images: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }],
  })
  current.content[1].offloaded = true
  await assert.rejects(inputFor(ctx, { signal, messages }), /offloaded/)
})

test('replay, changed identity, changed policy, rewritten arguments, cancellation and denial fail closed', async () => {
  for (const scenario of ['replay', 'agent', 'policy', 'args', 'abort', 'reject', 'skip']) {
    let facade, calls = 0
    const local = { session: { append() {} }, ctx: {} }
    const ctx = {
      tools: {
        get(name, scope) { return scope ? facade.get(name, scope) : { name } },
        setHosts(host) { facade = host; host.include({ get: name => ({ name }) }); return () => { facade = null } },
        async execute({ calls: [call] }) {
          const args = JSON.parse(call.arguments)
          const registered = facade.get(call.name, local)
          if (scenario === 'args') args.path = 'other'
          const exec = { agent: scenario === 'agent' ? {} : local, callId: call.id,
            signal: scenario === 'abort' ? AbortSignal.abort() : signal }
          if (scenario !== 'skip') await registered.execute(args, exec)
          if (scenario === 'replay') await registered.execute(args, exec)
          return { results: [{ result: { isError: false } }] }
        },
      },
      sandboxPolicy: { resolve: () => scenario === 'policy' ? { mode: 'workspace-write' } : policy },
      approval: { request: () => scenario === 'reject' ? 'unavailable' : 'allowed-once' },
    }
    local.ctx.tools = ctx.tools
    const dispatch = registerDispatcher(ctx, { approvalTools: ['write'] })
    await assert.rejects(dispatch(local, signal, policy, frame, () => { calls++; return { ok: true, text: 'ok' } }, { audit() {}, approvalTools: ['write'] }))
    assert.equal(calls, scenario === 'replay' ? 1 : 0, scenario)
  }
})

test('LSP fails closed without full confinement, an operator pin and a per-call grant', async () => {
  const lsp = { path: await realpath(process.execPath), sha256: '0'.repeat(64), fileTypes: ['.js'] }
  const hover = { action: 'hover', file: 'sample.js' }
  for (const enforcement of [undefined, 'partial', 'unknown']) {
    const service = languageService({ lsp, enforcement })
    await assert.rejects(service.run('call', hover, true), /ODSH_LSP.*partial/)
  }
  const service = languageService({ lsp, enforcement: 'full' })
  await assert.rejects(service.run('call', hover, false), /没有本次启动授权/)
  await assert.rejects(service.run('call', { action: 'diagnostics', file: '*' }, true), /全库检查/)
  await assert.rejects(service.spawn(), /没有本次启动授权/)
  await assert.rejects(verifiedServer(lsp, [resolve(lsp.path, '..')], signal), /可写目录|独立文件/)
  await assert.rejects(verifiedServer(lsp, [], signal), /SHA-256|独立文件/)
})

test('an unavailable DSH sandbox cannot fall back to a raw process', async () => {
  const ctx = { sandboxPolicy: { resolve: () => policy }, sandbox: { confine() { throw new Error('unavailable') } } }
  await assert.rejects(execute(ctx, agent, { bun: process.execPath }, {}, signal).next(), /unavailable/)
})

test('mounted preset, requested model and remembered history must agree', async () => {
  const { checkSelection } = await import('../src/plugin.mjs')
  for (const [mounted, recorded, prior, provider] of [
    ['standard', 'standard', null, 'ohmydsh'], ['dsh-full-freehand', null, null, 'ohmydsh'],
    ['ohmydsh', 'standard', null, 'ohmydsh'], ['standard', 'standard', 'ohmydsh', 'loopback'],
  ]) {
    const ctx = { get: key => key === 'profileContext' ? { name: 'sdk-preset' } : {
      composedPreset: () => mounted, presetForSession: () => recorded,
    } }
    const agent = { session: { requestHeader: () => ({ config: { provider: prior } }) } }
    assert.throws(() => checkSelection(ctx, agent, { provider }), /ODSH_PRESET/)
  }
  const registry = { composedPreset: () => 'ohmydsh', presetForSession: () => 'ohmydsh' }
  const ctx = { get: key => key === 'profileContext' ? { name: 'web' } : registry }
  const agent = { session: { requestHeader: () => ({ config: { provider: 'loopback' } }) } }
  assert.equal(checkSelection(ctx, agent, { provider: 'another-adapter' }), true)
})
