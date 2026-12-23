import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, realpathSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'

export const digest = value => createHash('sha256').update(value).digest('hex')

async function read(file) {
  try { return await readFile(file, 'utf8') }
  catch (err) { if (err.code !== 'ENOENT') throw err }
}

export async function store(file, text) {
  const temp = `${file}.${randomUUID()}`
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  try {
    await writeFile(temp, text, { flag: 'wx', mode: 0o600, flush: true })
    await rename(temp, file)
  } finally { await rm(temp, { force: true }) }
}

// The security journal follows the DSH session, never an optional SDK storage
// override. A different shell may add requirements, but cannot forget one.
export async function journal(config, agent, workspaceRoot) {
  const workspace = digest(realpathSync(workspaceRoot))
  const key = digest(agent.session.id)
  const root = path.join(config.home, 'storages', 'ohmydsh', 'security', key)
  const account = config.host ? digest(JSON.stringify([key, 'host', config.selected]))
    : digest(JSON.stringify([key, config.selected, config.model, process.env[config.keyEnv]]))
  const file = path.join(config.stateDir, key, `${account}.snapshot.json`)
  const previous = JSON.parse(await read(`${root}.json`) ?? 'null')
  if (previous && previous.profile !== config.profile) throw new Error('ODSH_PROFILE_BINDING：请在创建会话的原 profile 中续接。')
  if (previous && previous.workspace !== workspace) {
    throw new Error('ODSH_WORKSPACE_BINDING：会话缺少匹配的工作区记录，请回到原目录或新建会话。')
  }
  const snapshot = JSON.parse(await read(file) ?? 'null')
  const approvalTools = [...new Set([...(previous?.approvalTools ?? []), ...config.approvalTools])]
  const inherited = approvalTools.filter(tool => !config.approvalTools.includes(tool))
  const issues = []
  if (!previous && (snapshot || await read(path.join(config.stateDir, `${key}.jsonl`)))) issues.push('会话缺少审批记录。请使用新会话，勿沿用未核实的权限。')
  if (previous && (!Array.isArray(previous.approvalTools) || !previous.approvalTools.every(tool => typeof tool === 'string'))) issues.push('审批记录损坏，请从备份恢复。')
  if (previous && previous.storage !== digest(config.stateDir)) issues.push('会话存储目录已更改，请恢复原 OHMYDSH_STATE。')
  const log = `${root}.audit.jsonl`
  return {
    snapshot, approvalTools, inherited, issues, hasRecord: !!previous, syncHistory: previous?.syncHistory === true,
    audit(data) { appendFileSync(log, JSON.stringify({ time: new Date().toISOString(), ...data }) + '\n', { mode: 0o600, flush: true }) },
    async history() { return (await read(log))?.trim().split('\n').slice(-30).join('\n') || '暂无工具记录' },
    async begin(syncHistory = previous?.syncHistory === true) {
      if (issues.length) throw new Error(issues[0])
      await store(`${root}.json`, JSON.stringify({ approvalTools, profile: config.profile, workspace,
        storage: digest(config.stateDir), ...(syncHistory && { syncHistory: true }) }))
    },
    save: text => store(file, text),
  }
}
