import http from 'node:http'
import { promises as fs } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'
import { listAssignedTasks, askHuman, pollHuman } from './feishu.mjs'
import { runCodex, runDsh } from './runners.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const dataFile = process.env.RD_DATA_FILE || resolve(root, '../.runtime/tasks.json')
const port = Number(process.env.RD_PORT || 18410)
const pollMs = Number(process.env.RD_POLL_MS || 30_000)
const states = ['待分析', '等待人工确认', '执行中', '测试中', '已完成', '失败']
const now = () => new Date().toISOString()
async function load() { try { return JSON.parse(await fs.readFile(dataFile, 'utf8')) } catch { return { tasks: [], events: [] } } }
async function save(db) { await fs.mkdir(dirname(dataFile), { recursive: true }); await fs.writeFile(dataFile, JSON.stringify(db, null, 2)) }
function json(res, status, body) { const out = JSON.stringify(body); res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(out), 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type,x-hub-signature-256,x-github-event,x-github-delivery' }); res.end(out) }
async function body(req) { let s = ''; for await (const chunk of req) s += chunk; return s ? JSON.parse(s) : {} }
async function rawBody(req) { let s = ''; for await (const chunk of req) s += chunk; return s }
function validGithubSignature(raw, signature) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET
  if (!secret) return process.env.GITHUB_WEBHOOK_ALLOW_UNSIGNED === 'true'
  if (!signature?.startsWith('sha256=')) return false
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`
  return signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
}
function validWebhookSignature(raw, signature, secretEnv, allowUnsignedEnv) {
  const secret = process.env[secretEnv]
  if (!secret) return process.env[allowUnsignedEnv] === 'true'
  if (!signature?.startsWith('sha256=')) return false
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`
  return signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
}
function transition(task, state, checkpoint, reason) { task.state = state; task.checkpoint = checkpoint; task.updatedAt = now(); task.timeline.push({ at: now(), state, reason }) }
function assessTriage(task, input) {
  const difficulty = String(input.difficulty || '').toLowerCase() || 'unknown'
  const explicitRisk = String(input.risk || '').toLowerCase()
  const risk = explicitRisk || (task.priority === 'P0' ? 'high' : 'unknown')
  const flags = []
  if (!input.difficulty) flags.push('缺少难度评估')
  if (task.priority === 'P0') flags.push('P0 任务')
  if (['high', 'critical'].includes(risk)) flags.push(`风险=${risk}`)
  if (['hard', 'complex'].includes(difficulty)) flags.push(`难度=${difficulty}`)
  if (input.production || input.requiresProduction) flags.push('涉及生产环境')
  if (input.requiresDataWrite || input.migration || input.database) flags.push('涉及数据写入或迁移')
  if (input.requiresAuth || input.security) flags.push('涉及权限或安全')
  if (input.missingInformation) flags.push('信息不足')
  if (input.tests === false || input.testPlan === false) flags.push('缺少可执行测试')
  const needsHuman = Boolean(input.needsHuman) || flags.length > 0
  const reason = input.reason || (needsHuman ? `人工 checkpoint：${flags.join('、')}` : '低风险且有测试计划，可自动执行')
  return { difficulty, risk, needsHuman, reason, flags }
}
async function importFeishuTasks(db) {
  if (process.env.FEISHU_SYNC_ENABLED !== 'true') return { added: 0, updated: 0 }
  const items = await listAssignedTasks(); let added = 0; let updated = 0
  for (const item of items) {
    const externalId = String(item.id); const existing = db.tasks.find(t => t.externalId === externalId)
    if (!existing) { db.tasks.push({ id: crypto.randomUUID(), externalId, feishuRecordId: item.record_id, kind: item.kind, title: item.title, priority: item.priority, feishuState: item.state, state: '待分析', checkpoint: 'AI 预分析', owner: item.owner, attempts: 0, createdAt: now(), updatedAt: now(), timeline: [{ at: now(), state: '待分析', reason: 'Feishu read-only sync' }] }); added++; continue }
    const before = JSON.stringify({ kind: existing.kind, title: existing.title, priority: existing.priority, owner: existing.owner, feishuState: existing.feishuState })
    Object.assign(existing, { feishuRecordId: item.record_id, kind: item.kind, title: item.title, priority: item.priority, owner: item.owner, feishuState: item.state, sourceUpdatedAt: now() })
    if (before !== JSON.stringify({ kind: existing.kind, title: existing.title, priority: existing.priority, owner: existing.owner, feishuState: existing.feishuState })) { existing.updatedAt = now(); updated++ }
  }
  if (added || updated) await save(db); return { added, updated }
}
async function requestHumanCheckpoint(task) {
  const previous = task.checkpointRequest || {}; const attempt = Number(previous.attempts || 0) + 1
  try {
    const result = await askHuman({ externalId: task.externalId, text: `任务“${task.title}”被 AI 判定为 ${task.analysis?.difficulty || 'unknown'}/${task.analysis?.risk || 'unknown'}，需要人工评审。\n原因：${task.analysis?.reason || 'checkpoint'}` })
    task.checkpointRequest = { ...result, attempts: attempt, status: 'sent' }
  } catch (error) {
    const delay = Math.min(60 * 60 * 1000, Math.max(30_000, 2 ** Math.min(attempt, 6) * 1000))
    task.checkpointRequest = { ...previous, attempts: attempt, status: 'send_failed', error: error.message, nextAttemptAt: Date.now() + delay }
  }
}
async function pollCheckpoints() {
  try {
    const db = await load(); let changed = false
    for (const task of db.tasks.filter(t => t.state === '等待人工确认')) {
      if (process.env.FEISHU_SYNC_ENABLED === 'true' && task.checkpointRequest?.chatId) {
        const answer = await pollHuman(task.checkpointRequest); if (answer) { transition(task, answer.approved ? '执行中' : '失败', answer.approved ? '执行计划' : '人工拒绝', `Feishu human reply: ${answer.content}`); task.checkpointRequest.answer = answer; changed = true }
      } else if (process.env.FEISHU_SYNC_ENABLED === 'true' && (!task.checkpointRequest || task.checkpointRequest.status === 'send_failed') && Number(task.checkpointRequest?.nextAttemptAt || 0) <= Date.now()) {
        await requestHumanCheckpoint(task); changed = true
      }
    }
    if (changed) await save(db)
  } catch (error) { console.error(`checkpoint poll failed: ${error.message}`) }
}
setInterval(() => { load().then(db => importFeishuTasks(db)).catch(error => console.error(`Feishu sync failed: ${error.message}`)); pollCheckpoints() }, pollMs).unref()
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
    if (req.method === 'OPTIONS') return json(res, 204, {})
    if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true, service: 'rd-ai-orchestrator', now: now() })
    if (req.method === 'GET' && url.pathname === '/api/status') return json(res, 200, {
      service: 'rd-ai-orchestrator', now: now(),
      integrations: {
        feishuSync: process.env.FEISHU_SYNC_ENABLED === 'true' && Boolean(process.env.FEISHU_APP_ID && process.env.FEISHU_APP_SECRET),
        execution: process.env.RD_EXECUTION_ENABLED === 'true',
        githubWebhook: Boolean(process.env.GITHUB_WEBHOOK_SECRET) || process.env.GITHUB_WEBHOOK_ALLOW_UNSIGNED === 'true',
        computerUseWebhook: Boolean(process.env.COMPUTER_USE_WEBHOOK_SECRET) || process.env.COMPUTER_USE_WEBHOOK_ALLOW_UNSIGNED === 'true'
      },
      runners: { dsh: process.env.DSH_SSH_HOST ? `${process.env.DSH_SSH_HOST}${process.env.DSH_DOCKER_CONTAINER ? `/${process.env.DSH_DOCKER_CONTAINER}` : ''}` : 'local', codex: process.env.CODEX_SSH_HOST || 'local' }
    })
    const db = await load()
    if (req.method === 'GET' && url.pathname === '/api/tasks') return json(res, 200, { tasks: db.tasks, states })
    if (req.method === 'GET' && url.pathname.startsWith('/api/tasks/')) {
      const task = db.tasks.find(t => t.id === url.pathname.split('/').pop()); return task ? json(res, 200, task) : json(res, 404, { error: 'task_not_found' })
    }
    if (req.method === 'POST' && url.pathname === '/api/webhooks/feishu') {
      const payload = await body(req)
      if (payload.type === 'url_verification') {
        const expected = process.env.FEISHU_VERIFICATION_TOKEN
        if (expected && payload.token !== expected) return json(res, 401, { error: 'invalid_feishu_verification_token' })
        return json(res, 200, { challenge: payload.challenge })
      }
      const event = payload.event || payload.data?.event || payload.data || payload
      const record = event.record || event
      const fields = record.fields || {}
      const value = (name, fallback = '') => Array.isArray(fields[name]) ? fields[name][0] : (fields[name] ?? fallback)
      const externalId = String(payload.id || event.id || record.record_id || payload.record_id || crypto.randomUUID())
      let task = db.tasks.find(t => t.externalId === externalId)
      if (!task) { task = { id: crypto.randomUUID(), externalId, feishuRecordId: record.record_id, kind: payload.kind || value('类型', '需求'), title: payload.title || value('事项', payload.name || '未命名任务'), priority: payload.priority || value('优先级', 'P2'), state: '待分析', checkpoint: 'AI 预分析', owner: payload.owner || value('负责人', '我'), attempts: 0, createdAt: now(), updatedAt: now(), timeline: [{ at: now(), state: '待分析', reason: 'Feishu webhook' }] }; db.tasks.push(task) }
      await save(db); return json(res, 202, { accepted: true, task })
    }
    if (req.method === 'POST' && url.pathname.match(/^\/api\/tasks\/[^/]+\/triage$/)) {
      const id = url.pathname.split('/')[3]; const task = db.tasks.find(t => t.id === id); if (!task) return json(res, 404, { error: 'task_not_found' })
      const input = await body(req); const assessment = assessTriage(task, input)
      task.analysis = assessment
      task.session = task.session || { id: crypto.randomUUID(), mode: 'rd-ai', messages: [], evidence: [] }
      task.session.messages.push({ at: now(), role: 'system', content: `triage: ${assessment.reason}` })
      transition(task, assessment.needsHuman ? '等待人工确认' : '执行中', assessment.needsHuman ? '人工评审' : '执行计划', assessment.reason)
      if (assessment.needsHuman && process.env.FEISHU_SYNC_ENABLED === 'true') await requestHumanCheckpoint(task)
      await save(db); return json(res, 200, task)
    }
    if (req.method === 'POST' && url.pathname.match(/^\/api\/tasks\/[^/]+\/bug-retry$/)) {
      const id = url.pathname.split('/')[3]; const task = db.tasks.find(t => t.id === id); if (!task) return json(res, 404, { error: 'task_not_found' })
      if (task.kind !== 'Bug') return json(res, 409, { error: 'only_bug_can_retry' }); task.attempts = Number(task.attempts || 0) + 1
      const input = await body(req); const exhausted = task.attempts > 2; transition(task, exhausted ? '等待人工确认' : '执行中', exhausted ? '超过自动修复轮次' : `自动修复第 ${task.attempts} 轮`, input.reason || task.checkpoint); await save(db); return json(res, 200, task)
    }
    if (req.method === 'POST' && url.pathname.match(/^\/api\/tasks\/[^/]+\/plan$/)) {
      const id = url.pathname.split('/')[3]; const task = db.tasks.find(t => t.id === id); if (!task) return json(res, 404, { error: 'task_not_found' })
      const input = await body(req); task.session = task.session || { id: crypto.randomUUID(), mode: 'rd-ai', messages: [], evidence: [] }
      if (input.plan !== undefined) task.session.plan = String(input.plan)
      if (Array.isArray(input.evidence)) task.session.evidence.push(...input.evidence.map(item => ({ at: now(), kind: 'plan', value: item })))
      task.session.messages.push({ at: now(), role: 'assistant', content: task.session.plan || '' }); task.updatedAt = now(); await save(db); return json(res, 200, task)
    }
    if (req.method === 'POST' && url.pathname.match(/^\/api\/tasks\/[^/]+\/approve$/)) {
      const id = url.pathname.split('/')[3]; const task = db.tasks.find(t => t.id === id); if (!task) return json(res, 404, { error: 'task_not_found' })
      const input = await body(req); if (task.state !== '等待人工确认') return json(res, 409, { error: 'checkpoint_not_waiting' })
      transition(task, input.approved ? '执行中' : '失败', input.approved ? '执行计划' : '人工拒绝', input.reason || 'human checkpoint'); await save(db); return json(res, 200, task)
    }
    if (req.method === 'POST' && url.pathname.match(/^\/api\/tasks\/[^/]+\/run$/)) {
      const id = url.pathname.split('/')[3]; const task = db.tasks.find(t => t.id === id); if (!task) return json(res, 404, { error: 'task_not_found' })
      if (task.state !== '执行中') return json(res, 409, { error: 'execution_checkpoint_required', state: task.state })
      const input = await body(req); const runner = input.runner === 'dsh' ? runDsh : runCodex; transition(task, '执行中', 'AI 会话执行中', `runner=${input.runner || 'codex'}`); await save(db)
      try { const result = await runner({ prompt: input.prompt || `处理任务：${task.title}`, cwd: input.cwd }); task.lastRun = { at: now(), result }; transition(task, '测试中', '等待测试', 'AI runner completed'); await save(db); return json(res, 202, { task, result }) } catch (error) { task.lastRun = { at: now(), error: error.message }; transition(task, '失败', 'AI 会话失败', error.message); await save(db); return json(res, 502, { error: 'runner_failed', message: error.message, task }) }
    }
    if (req.method === 'POST' && url.pathname === '/api/sync/feishu') { try { const result = await importFeishuTasks(db); return json(res, 200, result) } catch (error) { return json(res, 502, { error: 'feishu_sync_failed', message: error.message }) } }
    if (req.method === 'POST' && url.pathname === '/api/webhooks/github') {
      const raw = await rawBody(req); if (!validGithubSignature(raw, req.headers['x-hub-signature-256'])) return json(res, 401, { error: 'invalid_github_signature' })
      const payload = raw ? JSON.parse(raw) : {}; const event = req.headers['x-github-event'] || 'unknown'; const taskId = payload.task_id || payload.client_payload?.task_id || payload.pull_request?.body?.match(/rd-task:([\w-]+)/)?.[1] || ''
      const task = taskId ? db.tasks.find(t => t.id === taskId || t.externalId === taskId) : null
      if (task && event === 'pull_request') { task.prUrl = payload.pull_request?.html_url || task.prUrl; const merged = payload.action === 'closed' && payload.pull_request?.merged; transition(task, merged ? '测试中' : task.state, merged ? '集成测试' : 'WIP PR', `GitHub pull_request ${payload.action}`) }
      if (task && event === 'workflow_run' && payload.action === 'completed') { const ok = payload.workflow_run?.conclusion === 'success'; transition(task, ok ? '测试中' : '失败', ok ? 'computer use 测试' : 'CI 失败', `GitHub workflow_run ${payload.workflow_run?.conclusion}`) }
      db.events.push({ at: now(), source: 'github', event, action: payload.action, delivery: req.headers['x-github-delivery'] || '', taskId: task?.id || null }); await save(db); return json(res, 202, { accepted: true, event, taskId: task?.id || null })
    }
    if (req.method === 'POST' && url.pathname === '/api/webhooks/computer-use') {
      const raw = await rawBody(req)
      if (!validWebhookSignature(raw, req.headers['x-computer-use-signature'] || req.headers['x-hub-signature-256'], 'COMPUTER_USE_WEBHOOK_SECRET', 'COMPUTER_USE_WEBHOOK_ALLOW_UNSIGNED')) return json(res, 401, { error: 'invalid_computer_use_signature' })
      const payload = raw ? JSON.parse(raw) : {}; const taskId = payload.task_id || payload.external_id || ''; const task = db.tasks.find(item => item.id === taskId || item.externalId === taskId)
      if (!task) return json(res, 404, { error: 'task_not_found' })
      const passed = ['passed', 'success', 'succeeded'].includes(String(payload.status || payload.conclusion || '').toLowerCase())
      task.computerUse = { at: now(), status: payload.status || payload.conclusion || 'unknown', evidence: payload.evidence || payload.artifacts || [], url: payload.url || '' }
      task.session = task.session || { id: crypto.randomUUID(), mode: 'rd-ai', messages: [], evidence: [] }
      task.session.evidence.push({ at: now(), kind: 'computer-use', ...task.computerUse })
      transition(task, passed ? '已完成' : '失败', passed ? '负责人确认' : 'computer use 失败', payload.reason || `computer-use=${task.computerUse.status}`)
      db.events.push({ at: now(), source: 'computer-use', status: task.computerUse.status, taskId: task.id }); await save(db); return json(res, 202, { accepted: true, task })
    }
    return json(res, 404, { error: 'not_found' })
  } catch (error) { console.error(error); return json(res, 500, { error: 'internal_error' }) }
})
server.listen(port, '0.0.0.0', () => console.log(`rd-ai-orchestrator listening on :${port}`))
