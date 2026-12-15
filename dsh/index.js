import Schema from '@deepseek-ai/schemastery'
import { Workbench } from './workbench.mjs'
import { readFile } from 'node:fs/promises'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { renderSkillContent } from '@deepseek-ai/dsh-skill'
import { createExecutor, SKILL_NAME } from './executor.mjs'
import { Feishu } from './feishu.mjs'
import { FeishuSetup, managedCli } from './feishu-setup.mjs'
import { Selftest } from './selftest.mjs'

export const name = 'rd-ai-workbench'
export const inject = ['connection', 'agents', 'skills', 'desktopWorkbenchOwnership', 'agentPresets']
export const Config = Schema.object({ root: Schema.string().required() })

// Both the UI and persistence use the authenticated local DSH connection.
export async function apply(ctx, config) {
  const path = new URL('./skills/rd-task-execute/SKILL.md', import.meta.url)
  const content = (await readFile(path, 'utf8')).replace(/^---\n[\s\S]*?\n---\n/, '')
  ctx.skills.register({ name: SKILL_NAME, description: '直接执行个人研发工作台提交的任务', source: 'runtime', provider: 'rd-ai-workbench', content })
  const feishu = new Feishu({ managedBin: managedCli(config.root) })
  const setup = new FeishuSetup(config.root, feishu)
  let attachments
  void ctx.inject(['attachments'], scope => {
    attachments = scope.attachments
    return () => { attachments = undefined }
  })
  let restoreAgent
  void ctx.inject(['sessionController'], (scope) => {
    if (typeof scope.sessionController.resolveAgent !== 'function') return
    restoreAgent = async id => (await scope.sessionController.resolveAgent(id)).agent
    return () => { restoreAgent = undefined }
  })
  let goals
  void ctx.inject(['goals'], scope => {
    goals=scope.goals
    return () => { goals=undefined }
  })
  let permissionPresets
  void ctx.inject(['permissionPresets'], scope => {
    permissionPresets = scope.permissionPresets
    return () => { permissionPresets = undefined }
  })
  const store = new Workbench(config.root, {
    feishu, executor:createExecutor(ctx, {createUserMessage, renderSkillContent, restoreAgent:id=>restoreAgent?.(id), imageRoot:config.root, getAttachments:()=>attachments,getGoals:()=>goals,getPermissionPresets:()=>permissionPresets}),
  })
  let monitoring = false
  const selftest=new Selftest(store)
  let scanning=false
  const deployTimer=setInterval(async()=>{
    if(scanning)return
    scanning=true
    try{await selftest.poll()}catch(error){ctx.logger?.warn?.('自测部署检查失败：%s',error.message)}finally{scanning=false}
  },10000)
  deployTimer.unref?.()
  ctx.on('dispose',()=>{clearInterval(deployTimer);return selftest.dispose()})
  const timer = setInterval(async () => {
    if (monitoring) return
    monitoring = true
    try { await store.monitorRuns() } catch (error) {
      ctx.logger?.warn?.('无法更新开发任务状态：%s', error.message)
    } finally { monitoring = false }
  }, 2500)
  timer.unref?.()
  let notifying=false
  const notifyTimer=setInterval(async()=>{
    if(notifying)return
    notifying=true
    try{await store.flushNotifications()}catch(error){ctx.logger?.warn?.('飞书通知检查失败：%s',error.message)}finally{notifying=false}
  },10000)
  notifyTimer.unref?.()
  ctx.on('dispose',()=>clearInterval(notifyTimer))
  ctx.on('dispose', () => clearInterval(timer))
  ctx.on('dispose', () => setup.dispose())
  ctx.connection.fetch.register({ path: '/api/rd-ai-workbench/feishu-setup', methods: ['GET'], requestBody: 'buffered', async fetch() {
    if (setup.snapshot().phase === 'unchecked' && !setup.snapshot().error) setup.start('check')
    return Response.json(setup.snapshot(), { headers: { 'cache-control': 'no-store' } })
  } })
  ctx.connection.fetch.register({ path: '/api/rd-ai-workbench/state', methods: ['GET'], requestBody: 'buffered', async fetch() {
    return Response.json(await store.read(), { headers: { 'cache-control': 'no-store' } })
  } })
  ctx.connection.fetch.register({ path: '/api/rd-ai-workbench/action', methods: ['POST'], requestBody: 'buffered', async fetch(request) {
    try {
      const reader = request.body?.getReader(), chunks = []; let length = 0
      if (!reader) throw new Error('缺少请求内容')
      for (;;) { const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > 262144) { await reader.cancel(); throw new Error('请求过大') }; chunks.push(value) }
      const action = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if(action.type==='selftest.run')return Response.json(await selftest.run(action),{headers:{'cache-control':'no-store'}})
      if (action.type === 'feishu.setup') {
        return Response.json(setup.start(action.step), { headers: { 'cache-control': 'no-store' } })
      }
      return Response.json(await store.action(action))
    } catch (e) { return Response.json({ error: e.message }, { status: 400 }) }
  } })
}
