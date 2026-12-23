import { parseCompactArgs } from '@oh-my-pi/pi-coding-agent/session/compaction/registry'
import { compactionText } from './compaction.mjs'

// Keep the upstream Session authoritative. In particular, navigation moves a
// conversation leaf, never files or the DSH permission/audit history.
export async function operate(text, session, manager, lastAutoCompaction) {
  const parsed = /^\/omp-([a-z-]+)(?:\s+([\s\S]+))?$/.exec(text.trim())
  if (!parsed) return
  const [, action, value] = parsed
  const show = value => JSON.stringify(value ?? null, null, 2)
  switch (action) {
    case 'compact': {
      const parsed = parseCompactArgs(value ?? '')
      if (parsed.error) throw new Error(parsed.error)
      if (parsed.mode === 'remote' && session.model?.api === 'ohmydsh-bridge') throw new Error('宿主模型未提供远端压缩，请选择本地方法。')
      return (await session.compact(parsed.instructions, { mode: parsed.mode })).summary
    }
    case 'tools': return show({ active: session.getActiveToolNames(), mounted: session.getMountedToolCommandNames(), registered: session.getAllToolNames() })
    case 'skills': return show(session.renderedSkills.map(({ name, description }) => ({ name, description })))
    case 'jobs': return show(session.getAsyncJobSnapshot())
    case 'todo': return show(session.getTodoPhases())
    case 'stats': return show(session.getSessionStats())
    case 'context': return show({ usage: session.getContextUsage(), breakdown: await session.getContextBreakdown(),
      lastAutoCompaction: compactionText(lastAutoCompaction) })
    case 'copy': return session.getLastAssistantText() ?? '暂无回复'
    case 'export': return session.formatSessionAsText()
    case 'tree': return show({ leaf: manager.getLeafId(), entries: manager.getEntries().map(({ id, parentId, type, message }) => ({ id, parentId, type, role: message?.role, tool: message?.toolName })) })
    case 'branch': {
      if (!value || !manager.getEntry(value)) throw new Error('请从 /omp-tree 选择存在的条目 ID。')
      const result = await session.navigateTree(value, { summarize: false, requireIdle: true })
      return result.cancelled ? '已取消切换' : show({ leaf: manager.getLeafId(), draft: result.editorText })
    }
    case 'name':
      if (value) await session.setSessionName(value, 'user')
      return manager.getSessionName() ?? '未命名'
    case 'thinking':
      if (value) {
        if (!['off', 'minimal', 'low', 'medium', 'high', 'xhigh'].includes(value)) throw new Error('不支持的思考等级')
        session.setThinkingLevel(value)
      }
      return `思考等级：${session.thinkingLevel ?? '模型默认'}`
    case 'reload':
      await session.refreshSkills()
      return '已刷新技能。'
    default: throw new Error('未知命令，请查看 /omp-help。')
  }
}
