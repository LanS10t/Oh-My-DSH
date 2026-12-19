import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

// The provider and MCP endpoints are loopback fixtures. No HTTP headers or
// message bodies leave the test process. Both execute the installed SDK code.
function messages(body, res, ordinal) {
  const read = ordinal === 1
  const data = (type, values) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...values })}\n\n`)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  data('message_start', { message: {
    id: `msg_${ordinal}`, type: 'message', role: 'assistant', model: body.model,
    content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 0 },
  } })
  const content_block = read ? { type: 'tool_use', id: 'toolu_read', name: 'read', input: {} } : { type: 'text', text: '' }
  const delta = read ? { type: 'input_json_delta', partial_json: '{"path":"adapter-fixture.txt"}' } : { type: 'text_delta', text: 'adapter-done' }
  data('content_block_start', { index: 0, content_block })
  data('content_block_delta', { index: 0, delta })
  data('content_block_stop', { index: 0 })
  data('message_delta', { delta: { stop_reason: read ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 8 } })
  data('message_stop', {})
  res.end()
}

export async function adapterChecks({ cwd, host, model, tool, sequence, trace, reference, compare }) {
  const marker = randomUUID(), wire = [], invoked = []
  const config = join(cwd, '.omp', 'mcp.json')
  const service = createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end()
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    if (req.url.startsWith('/v1/messages')) {
      wire.push(body)
      return messages(body, res, wire.length)
    }
    if (req.url !== '/mcp') return res.writeHead(404).end()
    if (body.id == null) return res.writeHead(202).end()
    let result = {}
    if (body.method === 'initialize') result = { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
    if (body.method === 'tools/list') result = { tools: [{ name: 'lookup', description: 'lookup fixture', inputSchema: { type: 'object', properties: {} } }] }
    if (body.method === 'tools/call') {
      invoked.push(body.params.name)
      result = { content: [{ type: 'text', text: marker }] }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }))
  })
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  try {
    const url = `http://127.0.0.1:${service.address().port}`
    const route = { ...model, provider: 'messages-fixture', id: 'synthetic-claude', api: 'anthropic-messages', baseUrl: url }
    await writeFile(join(cwd, 'adapter-fixture.txt'), marker)
    const prompts = ['核对适配器读取结果', '继续原任务']
    await reference(prompts, undefined, undefined, route)
    const direct = wire.splice(0)
    assert.equal(direct.length, 3)
    const extra = { OHMYDSH_MODEL: JSON.stringify(route) }
    const first = await host(prompts[0], { extra })
    await host(prompts[1], { extra, id: first.sessionId })
    assert.equal(wire.length, 3)
    assert.ok(!JSON.stringify(wire[0]).includes(marker))
    const receipt = wire[1].messages.at(-1).content.find(part => part.type === 'tool_result')
    assert.equal(receipt.tool_use_id, 'toolu_read')
    assert.ok(JSON.stringify(receipt).includes(marker))
    assert.ok(JSON.stringify(wire[2].messages).includes(marker))
    function normalize(requests) {
      const sessionIds = new Set(), promptIds = []
      const rows = structuredClone(requests)
      for (const row of rows) {
        const metadata = JSON.parse(row.metadata.user_id)
        assert.match(metadata.session_id, /^[\da-f-]{36}$/)
        sessionIds.add(metadata.session_id)
        row.metadata.user_id = JSON.stringify({ ...metadata, session_id: '<session>' })
        const block = row.system[0]
        const prompt = block.text.match(/cc_prompt_id=([\da-f-]{36});/)?.[1]
        assert.ok(prompt)
        promptIds.push(prompt)
        block.text = block.text.replace(/cch=[\da-f]{5};/, 'cch=<digest>;').replace(prompt, '<prompt>')
      }
      assert.equal(sessionIds.size, 1)
      assert.equal(promptIds[0], promptIds[1])
      assert.notEqual(promptIds[0], promptIds[2])
      return rows
    }
    const stock = normalize(direct)
    normalize(wire).forEach((request, index) => compare(request, stock[index]))
    console.log('PASS Anthropic Messages SSE: stable session id, tool/result id, resumed history and normalized stock parity')

    await writeFile(config, JSON.stringify({ mcpServers: { local: { type: 'http', url: url + '/mcp' } } }))
    const run = [{ tool_calls: [tool('bash', { command: 'mcp__local_lookup' })] }]
    const trusted = { OHMYDSH_TRUSTED: 'true', OHMYDSH_SDK: '{"enableLsp":false}' }
    sequence(run)
    await host('deny network fixture', { extra: { ...trusted, OHMYDSH_APPROVAL: '["mcp__local_lookup"]' }, fail: true })
    assert.deepEqual(invoked, [])
    assert.match(trace[1].messages.at(-1).content, /approval/)
    sequence(run)
    await host('query network fixture', { extra: trusted })
    assert.deepEqual(invoked, ['lookup'])
    assert.equal(trace[1].messages.at(-1).content.trim(), marker)
    console.log('PASS MCP streamable HTTP: rejected before tools/call, permitted request delivered once')
  } finally {
    service.closeAllConnections()
    service.close()
    await rm(config, { force: true })
  }
}
