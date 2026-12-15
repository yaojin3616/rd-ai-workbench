const transient = new Set(['TIMEOUT', 'TRANSPORT', 'SERVER', 'RATE_LIMIT'])
const delays = [5000, 15000]

function isPending(content) {
  const block = content?.find(item => item.type === 'text')
  try { return JSON.parse(block?.text)?.pending === true } catch { return false }
}

export function observeDevelopment(agent, run) {
  const session = agent.session
  if (!Number.isInteger(session.seq) || typeof session.eventAt !== 'function') return { phase: 'unavailable' }
  const start = run.watch.startSeq
  if (session.seq < start) return { phase: 'uncertain' }
  let turn, ending, seen = false, ownedTurn = false
  const questions = new Map(), approvals = new Set()
  for (let seq = start; seq < session.seq; seq++) {
    const event = session.eventAt(seq)
    if (!event) return { phase: 'uncertain' }
    const data = event.data
    if (event.type === 'turn/start') {
      turn = data.turn
      ending = undefined
      ownedTurn = false
    } else if (event.type === 'user/message') {
      if (data.id === run.watch.messageId || (seen&&run.goal?.id&&data.source?.kind==='goal'&&data.source.goalId===run.goal.id)) seen = ownedTurn = true
      if (seen && data.source?.kind === 'user-question-reply' && questions.delete(data.source.callId)) ownedTurn = true
    }
    if (!seen) continue
    if (event.type === 'turn/end' && turn === data.turn) {
      ending = event
      for (const [id, state] of questions) if (state === 'open') questions.delete(id)
      approvals.clear()
    }
    if (event.type === 'approval/asked') approvals.add(data.id)
    if (event.type === 'approval/decided') approvals.delete(data.id)
    if (event.type === 'tool/call' && data.name === 'ask_user_question') questions.set(data.callId, 'open')
    if (event.type === 'tool/result' && questions.has(data.message.toolCallId)) {
      if (isPending(data.message.content)) questions.set(data.message.toolCallId, 'continued')
      else questions.delete(data.message.toolCallId)
    }
    if (event.type === 'tool/ptc-dispatch-start' && data.name === 'ask_user_question') questions.set(data.subCallId, 'open')
    if (event.type === 'tool/ptc-dispatch' && data.name === 'ask_user_question') {
      if (!data.isError && isPending(data.content)) questions.set(data.subCallId, 'continued')
      else questions.delete(data.subCallId)
    }
  }
  const queued = [...(agent.inbox?.nextTurn || []), ...(agent.inbox?.nextStep || [])]
  if (!seen) return { phase: queued.some(item => item.id === run.watch.messageId) ? 'queued' : 'uncertain' }
  if (agent.status === 'running' && approvals.size) return { phase: 'waiting', detail: '需要在开发会话中审批' }
  if ([...questions.values()].some(state => state === 'continued' || agent.status === 'running')) {
    return { phase: 'waiting', detail: '需要在开发会话中回答问题' }
  }
  // A stale host context can leave messages queued even though the run has
  // already failed. Preserve the original queue and show the host failure.
  const errorMessage = ending?.data.reason?.error?.message
  if (agent.status !== 'running' && ownedTurn && ending?.data.reason?.kind === 'error' &&
      typeof errorMessage === 'string' && /required service ["']workspaceRegistry["'] in inactive context/.test(errorMessage)) {
    return {
      phase: 'attention',
      detail: 'DSH 工作区服务已失效。请重开原开发会话，检查排队消息后继续。',
    }
  }
  if (agent.status === 'running' || queued.length) return { phase: 'running' }
  if (!ending) return { phase: 'uncertain' }
  const reason = ending.data.reason
  if (reason.kind === 'completed') return { phase: 'finished', endSeq:ending.seq }
  const code = reason.error?.code
  const attempt = run.watch.retries || 0
  if (ownedTurn && reason.kind === 'error' && transient.has(code) && attempt < delays.length) {
    return { phase: 'retrying', code, retryAt: ending.time + delays[attempt], endSeq: ending.seq }
  }
  if (reason.kind === 'aborted') return { phase: 'stopped' }
  return { phase: 'attention', detail: code || reason.kind }
}
