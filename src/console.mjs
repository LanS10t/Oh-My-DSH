// Optional terminal client for the native DSH SDK. No model or tool execution
// here: prompts, permissions, answer validation and events belong to DSH.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { stripVTControlCharacters } from 'node:util'

if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('请用交互终端启动，不能从管道提供审批答案。')
const dsh = process.env.DSH_CLI
if (!dsh || !isAbsolute(dsh) || /[\r\n"%&|<>^!]/.test(dsh)) throw new Error('请设置 DSH_CLI 为可信的 CLI 绝对路径。')
const resume = process.argv[2]
const sessionId = resume || `session-${randomUUID()}`
if (!/^[\w.-]+$/.test(sessionId)) throw new Error('会话 ID 无效')
const batch = process.platform === 'win32' && /\.cmd$/i.test(dsh)
const child = spawn(batch ? process.env.COMSPEC : dsh, batch ? ['/d', '/s', '/c', `""${dsh}" sdk"`] : ['sdk'], {
  env: { ...process.env, OHMYDSH_INTERACTIVE: '1' },
  stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true, windowsVerbatimArguments: batch,
})
const input = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
const frames = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]()
const abort = new AbortController()
const safe = text => stripVTControlCharacters(String(text)).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '')
const ask = text => input.question(text, { signal: abort.signal })
const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
let id = 0
function stop() {
  if (abort.signal.aborted) return
  abort.abort()
  if (child.stdin.writable) send({ id: 'stop', method: 'shutdown', params: {} })
}
input.on('SIGINT', stop)
input.on('close', stop)
child.once('error', error => { console.error(safe(error.message)); abort.abort() })
child.once('close', () => { abort.abort(); input.close() })
child.stdin.on('error', () => abort.abort())

async function answer({ method, params }) {
  if (method === 'approval/request') {
    if (params.sessionId !== sessionId || !params.reason) return { outcome: 'rejected' }
    console.log(`审批 · ${safe(params.toolName)}\n${safe(params.reason)}`)
    const grant = await ask('仅允许此调用一次？输入 yes 确认，其他输入拒绝：')
    return { outcome: grant === 'yes' ? 'allowed-once' : 'rejected' }
  }
  if (method !== 'user-question/ask' || params.sessionId !== sessionId) return { cancelled: true }
  const answers = []
  for (const q of params.questions) {
    console.log(safe(q.question))
    if (q.detail) console.log(safe(q.detail))
    const choices = q.options ?? []
    for (const [index, option] of choices.entries()) console.log(`  ${index + 1}. ${safe(option.label)}`)
    const text = await ask(choices.length ? '输入选项序号，留空取消：' : '回答，留空取消：')
    if (!text) return { cancelled: true }
    if (!choices.length) answers.push({ id: q.id, selected: [], custom: text })
    else {
      const option = choices[Number(text) - 1]
      if (!option) return { cancelled: true }
      answers.push({ id: q.id, selected: [option.label] })
    }
  }
  return { answers }
}

async function rpc(method, params) {
  const requestId = ++id
  send({ id: requestId, method, params })
  for (;;) {
    const { done, value } = await frames.next()
    if (done) throw new Error('DSH SDK 连接已关闭')
    const frame = JSON.parse(value)
    if (frame.method && frame.id != null) send({ id: frame.id, result: await answer(frame) })
    else if (frame.method === 'session.event') {
      const event = frame.params.event
      if (event.type === 'assistant/message') {
        for (const block of event.data.message.content) if (block.type === 'text') console.log(safe(block.text))
      } else if (event.type === 'turn/end' && event.data.reason.kind !== 'completed') {
        console.error(safe(event.data.reason.error?.message ?? event.data.reason.kind))
      }
    } else if (frame.id === requestId) {
      if (frame.error) throw new Error(frame.error.message)
      return
    }
  }
}

try {
  await rpc('initialize', { cwd: process.cwd(), provider: 'ohmydsh', model: 'omp', approvalRequests: true, capabilities: { userQuestions: true } })
  if (resume) await rpc('session/resume', { sessionId, permissionMode: 'read-only' })
  console.log(`DSH sdk · ${sessionId} · /omp-help 查看操作 · /exit 退出${resume ? ' · 已只读续接' : ''}`)
  while (!abort.signal.aborted) {
    const text = (await ask('DSH > ')).trim()
    if (text === '/exit') break
    if (!text) continue
    await rpc('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text }] })
    await rpc('session/wait', { sessionId })
  }
  if (!abort.signal.aborted) {
    await rpc('shutdown', {})
    abort.abort()
  }
} catch (error) {
  if (!abort.signal.aborted) { console.error(safe(error.message)); process.exitCode = 1 }
} finally {
  stop()
  child.stdin.end()
  input.close()
}
