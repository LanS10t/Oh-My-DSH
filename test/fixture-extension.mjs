// Loaded only by the isolated acceptance suite, never shipped. Substitute
// command transports and public HTTP providers, not the OMP tools themselves.
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export default function install() {
  const record = (kind, details) => appendFileSync(join(process.cwd(), 'dependency.jsonl'), JSON.stringify({ kind, ...details }) + '\n')
  const spawn = Bun.spawn
  const request = globalThis.fetch
  const asStream = value => new Response(value).body
  Bun.spawn = function (command, options) {
    const argv = Array.isArray(command) ? command : command.cmd
    const exe = argv?.[0]?.toLowerCase().split(/[\\/]/).at(-1).split('.')[0]
    if (exe !== 'gh' && exe !== 'glab') return spawn.call(Bun, command, options)
    const resource = argv.find(arg => arg.includes('contents/') || arg.includes('repository/files/'))
    const valid = argv[1] === 'api' && !!resource && resource.includes('sample.txt')
    record(exe, { valid })
    const content = Buffer.from(`controlled-${exe}-contents\n`).toString('base64')
    const value = { type: 'file', name: 'sample.txt', path: 'sample.txt', file_path: 'sample.txt', encoding: 'base64', content }
    return { stdout: asStream(valid ? JSON.stringify(value) : ''), stderr: asStream(valid ? '' : 'fixture unavailable'), exited: Promise.resolve(valid ? 0 : 1) }
  }
  const endpoint = readFileSync('fixture.endpoint', 'utf8')
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint)) throw new Error('not a fixture endpoint')
  process.env.SEARXNG_ENDPOINT = endpoint
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname === '127.0.0.1') return request(input, init)
    throw new Error('fixture: non-local service disabled')
  }
}
