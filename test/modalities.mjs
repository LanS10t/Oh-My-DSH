import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'

function anthropic(res, body, first) {
  const event = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  event('message_start', { message: { id: 'msg_fixture', type: 'message', role: 'assistant', model: body.model,
    content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 40, output_tokens: 0 } } })
  const content_block = first ? { type: 'tool_use', name: 'think', id: 'toolu_fixture', input: {} } : { type: 'text', text: '' }
  const delta = first ? { type: 'input_json_delta', partial_json: '{"thoughts":"fixture-only"}' } : { type: 'text_delta', text: 'done' }
  event('content_block_start', { index: 0, content_block })
  event('content_block_delta', { index: 0, delta })
  event('content_block_stop', { index: 0 })
  event('message_delta', { delta: { stop_reason: first ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 6 } })
  event('message_stop', {})
  res.end()
}

function responses(res, body, first) {
  // No attached video. A deliberately invalid server call must not turn a
  // supplied id into permission to open an arbitrary path.
  const part = { type: 'output_text', text: 'done', annotations: [] }
  const item = first ? { id: 'vm_1', type: 'video_metadata_call', execution: 'client', video_id: 'unbound', call_id: 'call_short' }
    : { id: 'msg_1', type: 'message', role: 'assistant', status: 'completed', content: [part] }
  const response = { id: 'resp_1', object: 'response', status: 'completed', model: body.model,
    output: [item], usage: { input_tokens: 100, output_tokens: 6, total_tokens: 106 } }
  const events = [
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    { type: 'response.output_item.added', output_index: 0, item: first ? item : { ...item, status: 'in_progress', content: [] } },
    ...first ? [] : [
      { type: 'response.content_part.added', item_id: 'msg_1', output_index: 0, content_index: 0, part: { ...part, text: '' } },
      { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 0, content_index: 0, delta: 'done' },
    ],
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response },
  ]
  res.end(events.map((event, sequence_number) => `event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`).join(''))
}

export async function modalityChecks({ model, reference, host, digest }) {
  const requests = []
  const server = createServer(async (req, res) => {
    const buffers = []
    for await (const b of req) buffers.push(b)
    const body = JSON.parse(Buffer.concat(buffers))
    requests.push(body)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const emit = req.url.startsWith('/v1/messages') ? anthropic : responses
    emit(res, body, requests.length === 1)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    for (const name of ['think', 'video_read']) {
      const video = name === 'video_read'
      const api = video ? 'openai-responses' : 'anthropic-messages'
      const baseUrl = `http://127.0.0.1:${server.address().port}${video ? '/v1' : ''}`
      const route = { ...model, provider: 'fixture', api, baseUrl, ...(video ? { compat: { supportsVideoRead: true } } : {}) }
      const settings = { externalThinking: !video }
      const config = { toolNames: ['read', name] }
      const extra = { OHMYDSH_MODEL: JSON.stringify(route), OHMYDSH_SETTINGS: JSON.stringify(settings), OHMYDSH_SDK: JSON.stringify(config) }
      requests.length = 0
      await reference(['tool control'], settings, config, route)
      const stock = requests.splice(0)
      await host('tool control', { extra })
      const output = requests.splice(0)
      assert.deepEqual(output.map(r => digest(r.tools)), stock.map(r => digest(r.tools)))
      const field = video ? 'input' : 'messages'
      assert.deepEqual(output.map(r => r[field]), stock.map(r => r[field]))
      if (video) {
        assert.ok(!output[0].tools.some(tool => tool.type === name))
        assert.equal(output[1].input.at(-1).type, 'video_metadata_call_output')
        assert.match(output[1].input.at(-1).output, /Unknown video_id/)
      } else {
        assert.ok(output[0].tools.some(tool => tool.name === '_think'))
        assert.match(JSON.stringify(output[1].messages.at(-1)), /------/)
      }
      const denied = await host('tool control', { extra: { ...extra, OHMYDSH_APPROVAL: JSON.stringify([name]) }, fail: true })
      assert.match(denied.reason.error.message, /OHMYDSH_DENIED/)
      assert.match(JSON.stringify(requests[1][field].at(-1)), /DSH approval: unavailable/)
      console.log(video ? 'BOUNDARY video_read omitted, unknown attachment rejected by both transports' : 'PAIR think: advertised, actual tool result, approval refused')
    }
  } finally { server.closeAllConnections(); server.close() }
}
