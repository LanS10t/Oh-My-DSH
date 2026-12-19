// A previous engine's transcript can describe live resources that no longer
// exist. Never deserialize a VM, execute stored code, or grant an approval.
export function recoveryNotice(snapshot, readOnly) {
  if (!snapshot) return ''
  const lost = []
  if (snapshot.kernel) lost.push('eval 内核已重建，前一进程的变量和句柄不可用')
  if (snapshot.interrupted) lost.push('上次任务未正常结束，未完成的调用或后台作业不会自动恢复')
  if (readOnly && (snapshot.files?.length || snapshot.outputs?.length)) {
    lost.push('当前只读模式未载入 local:// 和 agent:// 的磁盘文件')
  }
  return lost.length ? `ODSH_RECOVERY：${lost.join('；')}。保留已保存的历史；先核对实际结果，不要自动重放写入或其他副作用。` : ''
}
