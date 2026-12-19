// Test process only: minimal framed DAP / LSP server with no network access.
import { appendFileSync } from 'node:fs'
const [protocol, record] = process.argv.slice(2)
let pending = Buffer.alloc(0), seq = 0
// The upstream process can dispose without closing every inherited pipe.
// This fixture serves one operation; never leave a server alive.
setTimeout(() => process.exit(2), 18000).unref()
function send(packet) {
  const json = JSON.stringify(packet)
  process.stdout.write(`Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`)
}
function request(msg) {
  appendFileSync(record, `${msg.method ?? msg.command}\n`)
  if (protocol === 'dap') {
    const body = msg.command === 'initialize' ? { supportsConfigurationDoneRequest: true }
      : msg.command === 'threads' ? { threads: [{ id: 7, name: 'local-worker-77' }] }
      : msg.command === 'evaluate' ? { result: '42', variablesReference: 0 } : {}
    send({ type: 'response', request_seq: msg.seq, seq: ++seq, command: msg.command, success: true, body })
    if (msg.command === 'initialize') send({ type: 'event', seq: ++seq, event: 'initialized' })
    if (msg.command === 'disconnect' || msg.command === 'terminate') process.stdout.end(() => process.exit(0))
    return
  }
  if (msg.method === 'exit') process.exit(0)
  if (msg.id == null) return
  const result = msg.method === 'initialize' ? { capabilities: { hoverProvider: true, textDocumentSync: 1 } }
    : msg.method === 'textDocument/hover' ? { contents: { kind: 'plaintext', value: `fixture-hover-line-${msg.params.position.line + 1}` } } : null
  send({ jsonrpc: '2.0', id: msg.id, result })
  if (msg.method === 'textDocument/hover') process.stdout.end(() => process.exit(0))
}
process.stdin.on('data', bytes => {
  pending = Buffer.concat([pending, bytes])
  for (;;) {
    const header = pending.indexOf('\r\n\r\n')
    if (header < 0) return
    const len = Number(/Content-Length: (\d+)/i.exec(pending.subarray(0, header).toString())[1])
    const start = header + 4
    if (pending.length < start + len) return
    request(JSON.parse(pending.subarray(start, start + len)))
    pending = pending.subarray(start + len)
  }
})
