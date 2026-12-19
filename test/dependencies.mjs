import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { copyFile, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { delimiter, dirname, join, resolve } from 'node:path'

export async function dependencyChecks({ pair, receipt, cwd, dir, bun, env }) {
  const fixture = join(cwd, 'fixture-extension.mjs')
  const endpoint = join(cwd, 'fixture.endpoint')
  const log = join(cwd, 'dependency.jsonl')
  const bin = join(dir, 'fixture-bin')
  await mkdir(bin)
  await copyFile(resolve('test/fixture-extension.mjs'), fixture)
  // Discoverable, inert executables. A missing test extension fails closed:
  // no machine-installed forge binary or credentials are usable here.
  for (const command of ['gh', 'glab']) {
    await writeFile(join(bin, command + (process.platform === 'win32' ? '.cmd' : '')),
      process.platform === 'win32' ? '@exit /b 121\r\n' : '#!/bin/sh\nexit 121\n', { mode: 0o700 })
  }
  const seen = []
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/search') {
      seen.push(url.searchParams.get('q'))
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ results: [{ title: 'Local result', url: 'https://example.invalid/item', content: 'greenfield-79', engine: 'local', score: 1 }] }))
    } else if (url.pathname === '/receive') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      if (Buffer.concat(chunks).includes('local-sample')) seen.push('report')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{}')
    } else res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${server.address().port}`
  await writeFile(endpoint, url)
  const names = ['read', 'github', 'gitlab', 'web_search']
  const settings = { 'github.enabled': true, 'gitlab.enabled': true, 'providers.webSearchProviderChoice': true,
    'searxng.endpoint': url, 'dev.autoqa': true, 'dev.autoqaConsent': 'granted', 'dev.autoqaPush.endpoint': url + '/receive' }
  const config = { toolNames: names, additionalExtensionPaths: [fixture], disableExtensionDiscovery: false, enableMCP: false, enableLsp: false }
  const environment = { OHMYDSH_TRUSTED: 'true', DEEPSEEK_API_KEY: 'synthetic-no-network',
    PATH: [bin, dirname(bun), ...(process.platform === 'win32' ? [join(env.SYSTEMROOT, 'System32')] : [])].join(delimiter) }
  const gh = ['github', { op: 'file_read', repo: 'qa/example', path: 'sample.txt' }]
  const gl = ['gitlab', { op: 'file_read', repo: 'qa/example', path: 'sample.txt' }]
  const web = ['web_search', { query: 'apricot', provider: 'searxng' }]
  const issue = ['report_issue', { report: 'read: local-sample diagnostic' }]
  try {
    await pair('command-transport+loopback', {
      settings, config, environment, exact: false, deny: [gh, gl, web, issue],
      before: async () => { seen.length = 0; await writeFile(log, '') },
      steps: [gh, gl, web, issue, ['github', { ...gh[1], path: '/bad' }], ['gitlab', { ...gl[1], path: '/bad' }]],
      async check(rows) {
        assert.match(receipt(rows, 0), /controlled-gh-contents/)
        assert.match(receipt(rows, 1), /controlled-glab-contents/)
        assert.match(receipt(rows, 2), /greenfield-79/)
        assert.match(receipt(rows, 3), /Noted/)
        assert.match(receipt(rows, 4), /relative/)
        assert.match(receipt(rows, 5), /relative/)
        const records = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse)
        assert.deepEqual(records.filter(r => r.valid).map(r => r.kind), ['gh', 'glab'])
        assert.deepEqual(seen, ['apricot', 'report'])
      },
    })
    assert.equal(await readFile(log, 'utf8'), '')
    assert.deepEqual(seen, [])
  } finally {
    server.closeAllConnections()
    server.close()
    await Promise.all([log, endpoint, fixture].map(path => rm(path, { force: true })))
  }
}
