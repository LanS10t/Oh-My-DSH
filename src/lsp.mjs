import path from 'node:path'
import { realpath, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'

// The host's actual confinement result is authoritative, not an environment flag.
export function lspBlock(enforcement, server) {
  if (enforcement !== 'full') return '当前沙箱未提供完整隔离（Windows DSH 0.3.0-rc.4 为 partial），仅可查看 LSP 状态，不能启动外部语言服务。请勿升权。'
  if (!server) return '未配置可信语言服务。请由管理员用 OHMYDSH_LSP 固定独立服务及 SHA-256。'
  if (typeof server.path !== 'string' || !path.isAbsolute(server.path) || typeof server.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(server.sha256) ||
      !Array.isArray(server.fileTypes) || !server.fileTypes.length || !server.fileTypes.every(s => typeof s === 'string' && /^\.[\w.+-]+$/.test(s)) ||
      Object.keys(server).some(k => !['path', 'sha256', 'fileTypes', 'stdio'].includes(k)) || (server.stdio !== undefined && typeof server.stdio !== 'boolean')) {
    return 'OHMYDSH_LSP 必须指定绝对 path、sha256 和 fileTypes 扩展名数组，可选 stdio 布尔值。'
  }
}

// Read the pin inside the confined worker. No wrappers, PATH lookup, symlinks,
// hard links or executables under any directory the session can write.
export async function verifiedServer(server, roots, signal) {
  const file = await realpath(server.path)
  const info = await stat(file)
  if (file !== server.path || !info.isFile() || info.nlink !== 1) throw new Error('ODSH_LSP：只允许独立文件的真实路径。')
  for (const root of roots) {
    const rel = path.relative(await realpath(root), file)
    if (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`)) throw new Error('ODSH_LSP：拒绝项目或可写目录中的服务端。')
  }
  const hash = createHash('sha256')
  let first = true
  for await (const chunk of createReadStream(file, { signal })) {
    if (first) {
      first = false
      // PE, ELF, Mach-O (including universal binaries); never a script interpreter shim.
      if (chunk.length < 4 || (chunk.readUInt16BE() !== 0x4d5a && ![0x7f454c46, 0xcffaedfe, 0xcafebabe, 0xcafebabf].includes(chunk.readUInt32BE()))) {
        throw new Error('ODSH_LSP：需要可信独立可执行文件。')
      }
    }
    hash.update(chunk)
  }
  if (first || hash.digest('hex') !== server.sha256.toLowerCase()) throw new Error('ODSH_LSP：服务端 SHA-256 不匹配。')
  return file
}

// Only the dynamic extent of an admitted lsp call can see a service. In
// particular an edit, write or nested child cannot warm up a server.
export function languageService(request) {
  const scope = new AsyncLocalStorage()
  const server = request.lsp
  const blocked = lspBlock(request.enforcement, server)
  const disabled = request.sdk?.enableLsp === false || request.settings?.['lsp.enabled'] === false
  return {
    config() {
      const ticket = scope.getStore()
      if (!ticket?.active || blocked) return { servers: {} }
      return { servers: { pinned: { command: 'pinned', resolvedCommand: ticket.id, fileTypes: server.fileTypes,
        rootMarkers: [], watchFiles: false } } }
    },
    async spawn(spawn, signal) {
      const ticket = scope.getStore()
      if (!ticket?.active || !ticket.launch || blocked) throw new Error('ODSH_LSP：没有本次启动授权。')
      ticket.launch = false
      const file = await verifiedServer(server, [request.cwd, ...request.extraRoots], signal)
      signal?.throwIfAborted()
      if (!ticket.active) throw new Error('ODSH_LSP：授权已结束。')
      const env = { HOME: process.env.HOME, USERPROFILE: process.env.HOME, PATH: '' }
      for (const key of ['SYSTEMROOT', 'WINDIR', 'TMPDIR', 'TEMP', 'TMP']) if (process.env[key]) env[key] = process.env[key]
      ticket.child = spawn(server.stdio ? [file, '--stdio'] : [file], { cwd: path.dirname(file), stdin: 'pipe', env })
      return ticket.child
    },
    async run(id, args, approved, invoke) {
      if (disabled) throw new Error('ODSH_LSP：语言服务已关闭。')
      const launch = args.action !== 'status'
      if (launch && blocked) throw new Error(`ODSH_LSP：${blocked}`)
      if (launch && approved !== true) throw new Error('ODSH_LSP：没有本次启动授权。')
      if (launch && (!args.file || args.file === '*')) throw new Error('ODSH_LSP：请显式指定文件，不运行全库检查。')
      const ticket = { id, active: true, launch }
      try { return await scope.run(ticket, invoke) }
      finally {
        ticket.active = false
        if (ticket.child) {
          ticket.child.kill()
          await ticket.child.exited
        }
      }
    },
  }
}

// Preserve 19.8.2's tool, schema, file routing, LSP framing and responses.
// Replace discovery and the process factory, including status's mux probe.
const adapters = {
  'config.ts': ['c1b4071ff74946bf9996215ec609056ebf7e8a39ea84958af4374d3fdad038a4',
    /export function getConfig\(cwd: string,[^\n]+\{\n[\s\S]*?\n\}/,
    'export function getConfig() { return globalThis.__ohmydshLsp.config() }'],
  'client.ts': ['541197c0414d06a6bcc5f12a6bbcce46587377fbb5f14e85b44b545ce6532dcd',
    /\/\/ Wrap with lspmux if available[\s\S]*?(?=const projectLoad = createProjectLoad\(\);)/,
    'const command = baseCommand; const proc = await globalThis.__ohmydshLsp.spawn((argv, options) => ptree.spawn(argv, options), signal);\n'],
  'tool.ts': ['2d31e9c4937d1f2fa7457d655f1839ab2d0457d8c01aecc3fad43be21cea24e5',
    /const lspmuxState = await detectLspmux\(\);/, 'const lspmuxState = { available: false };'],
}
export async function loadLsp({ path: file }) {
  const [digest, anchor, replacement] = adapters[path.basename(file)]
  const source = (await Bun.file(file).text()).replaceAll('\r\n', '\n')
  if (new Bun.CryptoHasher('sha256').update(source).digest('hex') !== digest || !anchor.test(source)) throw new Error('Unverified OMP LSP source')
  return { loader: 'ts', contents: source.replace(anchor, replacement) }
}
