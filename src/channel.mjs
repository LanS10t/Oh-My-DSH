import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { digest } from './journal.mjs'
import { askUser } from './questions.mjs'
import { forward } from './host-model.mjs'
import { compactionText } from './compaction.mjs'
import { historyBatch } from './history.mjs'

const worker = fileURLToPath(new URL('./worker.mjs', import.meta.url))
const inherited = /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|TMP|TEMP|TMPDIR|SYSTEMDRIVE|LANG|LC_ALL|TZ|ELECTRON_RUN_AS_NODE)$/i

async function launch(ctx, config, signal, policy) {
  if (!path.isAbsolute(config.bun ?? '')) throw new Error('OHMYDSH_BUN must reference an absolute Bun executable')
  const command = [config.bun, '--no-env-file', '--no-install', worker]
  // Never attempt a second, unconfined launch after any sandbox error.
  const { argv, enforcement } = policy.mode === 'danger-full-access'
    ? { argv: command } : await ctx.sandbox.confine(command, policy, signal)
  signal.throwIfAborted()
  // DSH merges overrides onto a scrubbed parent. Tombstone every unlisted
  // name too: neither application credentials nor route config go into Bun.
  const env = Object.fromEntries(Object.keys(process.env).map(k => [k, inherited.test(k) ? process.env[k] : undefined]))
  // Prevent the Bun bootstrap from reading a user's .bunfig.toml before the worker sets its own home.
  env.HOME = env.USERPROFILE = path.join(path.dirname(worker), '.no-home')
  const child = ctx.subprocess.spawn({
    argv, env, cwd: path.dirname(worker), graceMs: 1000,
    stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
  })
  const engine = { child, tag: randomUUID(), exited: false, enforcement }
  const closed = child.done.then(result => result.exitCode, error => {
    engine.error = error
    return null
  }).finally(() => { engine.exited = true })
  if (!child.stdin || !child.stdout || !child.stderr) {
    child.terminate()
    await closed
    throw new Error('ODSH_LAUNCH：宿主没有提供引擎管道。')
  }
  const output = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]()
  child.stdin.on('error', err => { engine.error ??= err })
  child.stderr.resume()
  const send = value => {
    if (child.stdin.writable) child.stdin.write(JSON.stringify(value) + '\n')
  }
  let closing
  async function drain() {
    send({ type: 'abort' })
    child.stdin.end()
    const timeout = setTimeout(() => child.terminate(), 3000)
    try {
      await closed
      child.terminate()
      if (!await child.waitForExit(AbortSignal.timeout(5000))) throw new Error('ODSH_DRAIN：宿主未确认子进程组退出。')
    } finally { clearTimeout(timeout) }
  }
  return Object.assign(engine, { send, output, closed, close: () => closing ??= drain() })
}

// DSH sdk keeps its Agent alive. The one-shot headless runner always drains.
// Never reuse a privileged child after a mode, grant, model or key change.
export function engines(ctx, active) {
  const pool = new Map()
  const watched = new WeakSet()
  async function drop(agent) {
    const engine = pool.get(agent)
    pool.delete(agent)
    await engine?.close()
  }
  let stopped = false
  function shutdown() {
    stopped = true
    for (const controller of active.values()) controller.abort()
    return Promise.allSettled([...pool.keys()].map(drop))
  }
  // The SDK launcher sees EOF but cannot reach process exit while a live
  // worker holds the event loop. Never claim stdin or terminate the host.
  ctx.inject(['sdkAppStartup'], scope => {
    const end = () => { void shutdown() }
    process.stdin.once('end', end)
    process.stdin.once('close', end)
    if (process.stdin.readableEnded) end()
    scope.on('dispose', () => {
      process.stdin.off('end', end)
      process.stdin.off('close', end)
    })
  })
  ctx.on('dispose', shutdown)
  return {
    drop,
    live(agent) {
      const engine = pool.get(agent)
      return Boolean(engine?.child.stdin.writable && !engine.exited)
    },
    async acquire(agent, config, signal, policy, request) {
      const { text, images, snapshot, syncHistory, ...settings } = request
      const key = digest(JSON.stringify([settings, policy, config.approvalTools]))
      const previous = pool.get(agent)
      if (stopped) throw new Error('DSH SDK closed')
      if (previous?.key === key && previous.child.stdin.writable && !previous.exited) return previous
      await drop(agent)
      const engine = await launch(ctx, config, signal, policy)
      if (stopped || signal.aborted) {
        await engine.close()
        throw new Error('DSH SDK closed during launch')
      }
      engine.key = key
      pool.set(agent, engine)
      if (!watched.has(agent)) {
        agent.ctx.on('dispose', () => drop(agent))
        watched.add(agent)
      }
      return engine
    },
  }
}

export async function* execute(ctx, agent, config, request, signal, dispatch, progress, journal, pool) {
  signal.throwIfAborted()
  const policy = ctx.sandboxPolicy.resolve({ session: agent.session })
  const engine = pool ? await pool.acquire(agent, config, signal, policy, request) : await launch(ctx, config, signal, policy)
  const { child, closed, send, tag, output } = engine
  let failure, timer, finished = false, idle = false
  function cancel() {
    send({ type: 'abort' })
    timer ??= setTimeout(() => child.terminate(), 3000).unref()
  }
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  const jobs = new Map()
  const questions = new Map()
  const streams = new Map()
  let denials = 0
  const controls = new Set()
  const history = request.syncHistory ? historyBatch(agent.session, ctx.attachments, signal) : undefined
  async function start(frame) {
    const finish = progress.start(frame.tool)
    let result
    let admitted = false
    try {
      // Only this host can grant a launch. Never accept a worker-supplied pin.
      frame.lsp = frame.tool === 'lsp' && frame.input?.action !== 'status' && engine.enforcement === 'full' ? request.lsp : undefined
      const outcome = await dispatch(agent, signal, policy, frame, async toolSignal => {
        toolSignal.throwIfAborted()
        admitted = true
        const completion = Promise.withResolvers()
        jobs.set(frame.id, completion)
        const stop = () => { failure = new Error('DSH tool canceled'); cancel() }
        toolSignal.addEventListener('abort', stop, { once: true })
        try {
          send({ type: 'run', id: frame.id, launchLsp: frame.lsp ? true : undefined })
          result = await completion.promise
          return result
        } finally {
          jobs.delete(frame.id)
          toolSignal.removeEventListener('abort', stop)
        }
      }, journal)
      if (result.denied) denials++
      if (result.ok && !outcome.replacement) history?.approve(frame)
      send({ type: 'commit', id: frame.id, replacement: outcome.replacement, contexts: outcome.contexts })
      finish(result.ok, result.bytes, result.denied ? '沙箱拒绝，请检查当前目录和权限模式' : undefined)
    } catch (err) {
      denials++
      const reason = signal.aborted ? '已取消' : /DSH approval/.test(err.message)
        ? '未获审批，未执行' : 'DSH 未完成调用，请检查工具策略'
      finish(false, 0, reason)
      if (admitted && jobs.has(frame.id)) cancel()
      send({ type: 'deny', id: frame.id, error: err.message })
    }
  }
  try {
    send({ ...request, type: 'turn', resident: !!pool, cwd: policy.workspaceRoot, tag, readOnly: policy.mode === 'read-only',
      enforcement: engine.enforcement, extraRoots: policy.additionalWritableRoots ?? [] })
    for (;;) {
      const { value: line, done } = await output.next()
      if (done) break
      const offset = line.indexOf(tag)
      if (offset < 0) continue
      const frame = JSON.parse(line.slice(offset + tag.length))
      if (frame.type === 'model' && request.host) {
        const owner = new AbortController()
        streams.set(frame.id, owner)
        const job = forward(ctx, agent, request, frame, AbortSignal.any([owner.signal, signal]), send)
        controls.add(job)
        job.finally(() => { streams.delete(frame.id); controls.delete(job) })
      } else if (frame.type === 'model-cancel') {
        streams.get(frame.id)?.abort()
      } else if (frame.type === 'call') {
        const job = start(frame)
        controls.add(job)
        job.finally(() => controls.delete(job))
      } else if (frame.type === 'question' && request.interactive) {
        const owner = new AbortController()
        questions.set(frame.id, owner)
        const job = askUser(ctx, agent, AbortSignal.any([owner.signal, signal]), frame, send)
        controls.add(job)
        job.finally(() => { questions.delete(frame.id); controls.delete(job) })
      } else if (frame.type === 'withdraw') {
        questions.get(frame.id)?.abort()
      } else if (frame.type === 'history') {
        history?.receive(frame)
      } else if (frame.type === 'settled') {
        jobs.get(frame.id)?.resolve(frame)
      } else if (frame.type === 'notice') {
        if (frame.event === 'recovery') progress.notice(frame.message)
        if (frame.event === 'compact') progress.notice('正在压缩上下文')
        if (frame.event === 'auto-compact') {
          const message = compactionText(frame.outcome)
          if (message) progress.notice(`自动压缩：${message}`)
        }
        if (frame.event === 'retry') progress.notice(`请求失败，正在重试 (${frame.attempt}/${frame.max})`)
      } else if (frame.type === 'failure') {
        failure = new Error(`Oh-My-DSH SDK: ${frame.error}`)
      } else if (frame.type === 'idle' && pool) {
        idle = true
        break
      } else if (frame.type === 'done') {
        finished = true
        child.stdin.end()
      } else {
        yield frame
      }
    }
    const code = idle ? 0 : await closed
    signal.throwIfAborted()
    if (failure) throw failure
    if (engine.error) throw new Error(`ODSH_LAUNCH：Bun 或沙箱启动失败 (${engine.error.code ?? 'unknown'})，检查 OHMYDSH_BUN 路径。`)
    if (code !== 0 || !(finished || idle)) throw new Error(`ODSH_PROFILE：沙箱未完成启动或异常退出 (${code})。检查 Bun ≥1.4.4、DSH_HOME 及工作区的私有父目录 ACL（如 mkdir 0700）。请在普通继承权限目录新建独立 profile 并重新安装，勿升权。`)
    if (denials) throw new Error(`OHMYDSH_DENIED: ${denials} 次工具请求未获准或结果被阻止；请核对 /omp-status 和已发生的操作。`)
    if (history) {
      try { await history.commit() }
      catch (error) {
        signal.throwIfAborted()
        throw new Error('OMP 本轮已执行，但同步至 DSH 历史失败。请先用 /omp-audit 核对，不要重复操作。', { cause: error })
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    if (!finished && !idle && !engine.exited) cancel()
    for (const job of jobs.values()) job.reject(new Error('Oh-My-DSH transport stopped'))
    for (const owner of questions.values()) owner.abort()
    for (const owner of streams.values()) owner.abort()
    if (pool && (!idle || signal.aborted || failure || denials)) await pool.drop(agent)
    else if (!idle) await engine.close()
    clearTimeout(timer)
    await Promise.allSettled(controls)
  }
}
