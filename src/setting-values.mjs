import '@oh-my-pi/pi-coding-agent/config/all-settings'
import { lookup } from '@oh-my-pi/pi-coding-agent/config/registry'
import { Settings } from '@oh-my-pi/pi-coding-agent/sdk'
import { resolveCompactionMethodOrder, COMPACTION_METHOD_CHOICES } from '@oh-my-pi/pi-coding-agent/session/compaction/registry'

function validate(setting, value) {
  setting.assertWritable(value)
  const { id } = setting
  if (id === 'compaction.methodOrder') {
    if (!value.length || resolveCompactionMethodOrder(value).length !== value.length) throw new Error('压缩方法必须是非空、不重复的原生方法列表。')
    if (value.includes('remote')) throw new Error('DSH 模型适配器未提供远端压缩接口，请使用本地方法。')
  }
  if (setting.type === 'array' && !value.every(item => typeof item === 'string')) throw new Error(`${id} 需要字符串数组。`)
  if (setting.type !== 'number') return
  if (id === 'temperature' && (value === -1 || (value >= 0 && value <= 2))) return
  if (id === 'edit.fuzzyThreshold' && value >= 0 && value <= 1) return
  if (id === 'temperature' || id === 'edit.fuzzyThreshold') throw new Error(`${id} 超出范围。`)
  if (id === 'compaction.thresholdPercent' || id === 'compaction.thresholdTokens') {
    if (value === -1) return
    if (value <= 0 || (id.endsWith('Percent') && value > 100)) throw new Error('阈值必须为正数或 -1，百分比不能超过 100。')
  }
  if (!Number.isSafeInteger(value) || value < 0 || (value === 0 && /(?:reserveTokens|summaryMaxTokens|maxConcurrency|defaultLimit|\.threshold)$/.test(id))) {
    throw new Error(`${id} 的整数值无效。`)
  }
}

export function inspectSettings(request) {
  const settings = Settings.isolated(request.settings)
  const entries = {}
  for (const key of request.inspect) {
    const setting = lookup(key)
    if (!setting) throw new Error(`OMP 19.8.2 未注册设置 ${key}`)
    if (Object.hasOwn(request.overrides, key)) validate(setting, request.overrides[key])
    const choices = key === 'compaction.methodOrder' ? COMPACTION_METHOD_CHOICES.map(m => m.value).filter(m => m !== 'remote') : setting.definition.values
    entries[key] = { value: setting.get(settings), default: setting.default, type: setting.type, choices }
  }
  return entries
}
