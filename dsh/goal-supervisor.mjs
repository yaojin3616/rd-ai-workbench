// One scheduler per run: native goals own normal continuation; the workbench
// may rearm only an exact owned goal after an observed transient failure.
export function goalDecision(goal, observation, {checkpoint=false,retries=0}={}) {
  if (!goal) return {phase:'attention',detail:'任务 Goal 不可用，请核对原会话'}
  if (checkpoint || observation.phase==='waiting') return {phase:'waiting',hold:true,detail:observation.detail||'等待人工确认'}
  if (goal.phase==='paused') return {phase:'stopped',detail:'Goal 已暂停，需明确点击继续开发'}
  if (goal.phase==='blocked') return {phase:'attention',detail:goal.blockedReason?.message||'Goal 已阻塞或达到轮次上限，请处理后继续'}
  if (goal.phase==='complete') return {phase:'verify',detail:'正在核对开发交付证据'}
  if (observation.phase==='stopped') return {phase:'stopped',hold:true,detail:'会话已停止，不自动恢复人工取消'}
  if (observation.phase==='retrying' && goal.activation==='disarmed') {
    if(retries>=2)return {phase:'attention',hold:true,detail:'临时错误自动恢复已达 2 次，请处理后继续'}
    return {phase:'retrying',recover:true,retryAt:observation.retryAt,detail:'临时错误后等待恢复原 Goal'}
  }
  if (observation.phase==='attention') return {phase:'attention',hold:true,detail:observation.detail||'错误无法自动恢复，请核对原会话'}
  if (goal.activation==='armed') return {phase:observation.phase==='queued'?'queued':'running',detail:'原生 Goal 持续推进任务'}
  return {phase:'attention',detail:'Goal 自动续跑已停用；无法确认可安全恢复，请点击继续开发'}
}
