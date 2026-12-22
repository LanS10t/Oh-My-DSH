import assert from 'node:assert/strict'
import { readFile, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export async function editorChecks({ cwd, client, reference, trace, respond, digest, call }) {
  const file = 'demo.odshtest'
  await writeFile(join(cwd, file), 'const sample = 42;\n')
  await writeFile(join(cwd, '.odshtest'), '')
  try {
    for (const protocol of ['dap', 'lsp']) {
      const isDap = protocol === 'dap'
      const name = isDap ? 'debug' : 'lsp'
      const config = { enableLsp: !isDap, enableMCP: false, toolNames: [name], restrictToolNames: true }
      const extra = { OHMYDSH_SDK: JSON.stringify(config), OHMYDSH_TRUSTED: 'true' }
      const record = join(cwd, protocol + '.calls')
      const path = join(cwd, '.' + protocol + '.json')
      const adapter = { command: process.execPath, args: [resolve('test/editor-service.mjs'), protocol, record],
        fileTypes: ['.odshtest'], languages: ['odshtest'], rootMarkers: ['.odshtest'], languageId: 'odshtest' }
      await writeFile(path, JSON.stringify({ [isDap ? 'adapters' : 'servers']: { fixture: adapter } }))
      const steps = isDap ? [{ action: 'launch', program: file, adapter: 'fixture', timeout: 6 }, { action: 'threads' }, { action: 'terminate' }]
        : [{ action: 'hover', file, line: 1, symbol: 'sample' }]
      const request = () => {
        let index = 0
        respond(() => index < steps.length ? call(name, steps[index], ++index) : [{ content: 'finished' }])
      }
      const receipts = () => trace.at(-1).messages.filter(m => m.role === 'tool').map(m => m.content).join('\n')
      request()
      await reference(['protocol fixture'], {}, config)
      const expected = isDap ? /local-worker-77/ : /fixture-hover-line-1/
      assert.match(receipts(), expected)
      assert.match(await readFile(record, 'utf8'), isDap ? /threads/ : /textDocument\/hover/)
      const schema = digest(trace[0].tools)
      await rm(record)
      if (!isDap) {
        const status = { action: 'status' }
        const mounted = { command: 'lsp -j \'{"action":"status"}\'' }
        const viaEval = { language: 'js', code: 'print(await tool.lsp({action:"status"}))' }
        const paths = [['bash', mounted], ['eval', viaEval]]
        const use = (tool, args) => respond(() => trace.length === 1 ? call(tool, args, 1) : [{ content: 'done' }])
        await client(extra, async turn => {
          use('lsp', status)
          await turn('explicit status')
          assert.equal(digest(trace[0].tools), schema)
          assert.match(receipts(), /No language servers configured/)
          request()
          await turn('explicit hover')
          assert.match(receipts(), process.platform === 'win32' ? /ODSH_LSP.*partial/ : /ODSH_LSP/)
          assert.doesNotMatch(receipts(), /fixture-hover/)
        })
        await client({}, async turn => {
          for (const [tool, args] of paths) {
            use(tool, args)
            await turn(`status via ${tool}`)
            assert.match(receipts(), /No language servers configured/)
          }
          use('write', { path: 'ordinary.odshtest', content: 'no implicit service' })
          await turn('ordinary write')
          assert.equal(await readFile(join(cwd, 'ordinary.odshtest'), 'utf8'), 'no implicit service')
          assert.doesNotMatch(receipts(), /ODSH_LSP/)
        })
        for (const [tool, args] of [['lsp', steps[0]], ...paths]) {
          let denied = false
          use(tool, args)
          await client({ ...tool === 'lsp' ? extra : {}, OHMYDSH_APPROVAL: '["lsp"]' }, async turn => {
            await turn(`deny ${tool}`, undefined, 'error')
          }, { decide(req) { assert.equal(req.toolName, 'lsp'); denied = true; return 'rejected' } })
          assert.ok(denied)
          assert.match(receipts(), /DSH approval: rejected/)
          assert.doesNotMatch(receipts(), /fixture-hover|No language servers configured/)
        }
        await client({ OHMYDSH_SDK: '{"enableLsp":false}' }, async turn => {
          const inventory = JSON.parse(await turn('/omp-tools'))
          for (const names of Object.values(inventory)) assert.ok(!names.includes('lsp'))
          use('eval', viaEval)
          await turn('disabled lsp')
          assert.doesNotMatch(receipts(), /No language servers configured|fixture-hover/)
          assert.match(receipts(), /lsp|not a function|unknown tool/i)
        })
        await assert.rejects(readFile(record), { code: 'ENOENT' })
        console.log('PASS stock-only hover; host status direct, mounted and eval; denied, unavailable, disabled, no write startup')
        await rm(path)
        continue
      }
      request()
      await client(extra, async turn => {
        await turn('protocol fixture', undefined, reason => {
          if (/EPERM.*uv_spawn/.test(receipts())) assert.match(reason?.error?.message ?? '', /OHMYDSH_DENIED/)
          else assert.equal(reason?.kind, 'completed')
        })
      })
      assert.equal(digest(trace[0].tools), schema)
      if (/EPERM.*uv_spawn/.test(receipts())) {
        assert.equal(process.platform, 'win32')
        await assert.rejects(readFile(record), { code: 'ENOENT' })
        console.log(`BOUNDARY ${protocol}: stock ${name} completed protocol; restricted Bun returned EPERM before adapter I/O`)
      } else {
        assert.match(receipts(), expected)
        await rm(record)
        console.log(`PAIR ${protocol}: stock and host both completed the adapter round trip`)
      }
      let asked = false
      respond(() => asked ? [{ content: 'done' }] : call(name, steps[0], 1))
      await client({ ...extra, OHMYDSH_APPROVAL: '["*"]' }, async turn => {
        await turn('deny adapter', undefined, 'error')
      }, { decide(req) { assert.equal(req.toolName, name); asked = true; return 'rejected' } })
      assert.equal(asked, true)
      assert.match(receipts(), /DSH approval: rejected/)
      await assert.rejects(readFile(record), { code: 'ENOENT' })
      await rm(path)
    }
  } finally {
    for (const item of [file, 'ordinary.odshtest', '.odshtest', '.dap.json', '.lsp.json', 'dap.calls', 'lsp.calls']) await rm(join(cwd, item), { force: true })
  }
}
