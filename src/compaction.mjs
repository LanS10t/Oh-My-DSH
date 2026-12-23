// OMP 19.8.2 emits a notice without a start/end pair at the fixed-cost gate.
// Only closed codes cross the boundary: SDK notices and errors can contain model data.
export function autoCompactionOutcome(event) {
  if (event.type === 'notice' && event.source === 'compaction' && event.level === 'warning') {
    if (event.message.startsWith('Compaction cannot create headroom') && event.message.includes('recovery band')) return 'fixed'
    if (event.message.startsWith('Compaction freed too little context')) return 'pressure'
  }
  if (event.type !== 'auto_compaction_end') return
  if (event.aborted) return 'cancelled'
  if (event.skipped && event.errorMessage?.includes('would not reduce context')) return 'no-reduction'
  if (event.errorMessage) return 'failed'
  if (event.skipped || !event.result) return 'skipped'
  return 'committed'
}

export function compactionText(code) {
  switch (code) {
    case 'fixed': return '固定提示和工具开销超过阈值的 80%，已暂停。请提高压缩阈值或减少常驻工具。'
    case 'pressure': return '压缩后空间仍不足，已暂停。请缩小单轮输入或换用更大窗口。'
    case 'no-reduction': return '预计摘要无法减少上下文，已跳过并保留原文。'
    case 'failed': return '自动压缩失败。请检查模型服务和 /omp-context，必要时用 /omp-compact soft 手动压缩。'
    case 'cancelled': return '自动压缩已取消。'
    case 'skipped': return '本次未提交新摘要。'
    case 'committed': return '压缩结果已提交。'
  }
}
