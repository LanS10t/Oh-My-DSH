import test from 'node:test'
import assert from 'node:assert/strict'
import { autoCompactionOutcome, compactionText } from '../src/compaction.mjs'
import { status } from '../src/terminal.mjs'

const end = { type: 'auto_compaction_end', aborted: false }
const fixed = { type: 'notice', level: 'warning', source: 'compaction',
  message: 'Compaction cannot create headroom — pausing automatic maintenance. The system prompt and always-sent tool schemas alone exceed the recovery band; reduce fixed context or adjust compaction.modelThresholds.' }

test('fixed-cost warning has no start/end pair and is not an assistant message', () => {
  assert.match(compactionText(autoCompactionOutcome(fixed)), /固定提示.*80%.*提高压缩阈值/)
  assert.equal(autoCompactionOutcome({ ...fixed, source: 'other' }), undefined)
  assert.equal(autoCompactionOutcome({ type: 'manual_compaction_end', result: { summary: 'manual' } }), undefined)
})

test('only a committed result is announced as such, never a skipped, failed or cancelled attempt', () => {
  const ctx = { sandboxPolicy: { resolve: () => ({ mode: 'read-only' }) }, approval: { overrideOf() {} } }
  for (const [event, expected] of [
    [{ skipped: true, errorMessage: 'soft compaction would not reduce context.' }, /无法减少.*跳过/],
    [{ skipped: true }, /未提交/],
    [{ errorMessage: 'provider error: PRIVATE_PAYLOAD' }, /压缩失败/],
    [{ aborted: true, errorMessage: 'PRIVATE_PAYLOAD' }, /取消/],
    [{ result: { summary: 'PRIVATE_PAYLOAD' } }, /已提交/],
  ]) {
    const code = autoCompactionOutcome({ ...end, ...event })
    const view = status({ approvalTools: [], issues: [], lastAutoCompaction: code }, ctx, {})
    assert.match(view, expected)
    assert.doesNotMatch(view, /PRIVATE_PAYLOAD/)
    if (!event.result) assert.doesNotMatch(view, /已提交/)
  }
  assert.equal(compactionText('PRIVATE_PAYLOAD'), undefined)
})
