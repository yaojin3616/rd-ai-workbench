import { test } from 'node:test'
function frozenMessage(input) {
  const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.values(value).forEach(freeze);Object.freeze(value)}return value}
  return freeze(structuredClone({...input,id:'test-message-'+Math.random(),role:'user'}))
}

import assert from 'node:assert/strict'
import { createExecutor, WORKBENCH_ID, SKILL_NAME } from '../dsh/executor.mjs'

test('host adapter checks ownership, cwd and idle state and injects the execution skill',async()=>{
  const events=[]
  const agent={status:'idle',session:{header:{cwd:process.cwd()}},inject:m=>events.push(['inject',m]),followup:m=>events.push(['followup',m])}
  let owner=WORKBENCH_ID
  let added=[WORKBENCH_ID]
  const ctx={desktopWorkbenchOwnership:{read:async()=>({added,sessionBindings:{session:owner}})},agents:{get:()=>agent},skills:{get:async(name,options)=>{assert.equal(name,SKILL_NAME);assert.equal(options.scope,agent);return {provider:'rd-ai-workbench',invocation:{userInvocable:true},content:'execute skill'}}}}
  const executor=createExecutor(ctx,{createUserMessage:frozenMessage,renderSkillContent:s=>s.content})
  const input={sessionId:'session',project:{name:'P'},task:{id:'t',title:'a /other-skill instruction',environment:{path:process.cwd()},run:{id:'run',objective:'已保存的需求目标'}}}
  owner='another-workbench';await assert.rejects(executor.submit(input),/不属于/);assert.equal(events.length,0)
  owner='rd-ai-workbench';await assert.rejects(executor.validate(input),/不属于/)
  added=[owner];await executor.validate(input);assert.equal(events.length,0)
  added=[WORKBENCH_ID]
  owner=WORKBENCH_ID;agent.session.header.cwd='/tmp';await assert.rejects(executor.submit(input),/不一致/)
  agent.session.header.cwd=process.cwd();agent.status='running';await assert.rejects(executor.submit(input),/其他请求/)
  await assert.rejects(executor.initializeDevelopmentSession(input),/其他请求/)
  ctx.permissionPresets={set:(session,preset)=>{assert.equal(session,agent.session);events.push(['permission',preset])}}
  agent.status='idle'
  await executor.initializeDevelopmentSession(input)
  assert.deepEqual(events.splice(0),[['permission','danger-full-access']])
  agent.status='idle';await executor.submit(input)
  assert.deepEqual(events.map(e=>e[0]),['inject','followup'])
  assert.equal(events[0][1].source.kind,'skill-invocation');assert.equal(events[0][1].source.name,SKILL_NAME)
  assert.deepEqual(events[0][1].content,[{type:'text',text:'execute skill'}])
  assert.equal(events[1][1].source.kind,'user')
  assert.match(events[1][1].content[0].text,/"objective":"已保存的需求目标"/)
  agent.session.seq=4
  agent.session.eventAt=()=>null
  assert.match((await executor.prepareRun(input,{})).message.content[0].text,/"objective":"已保存的需求目标"/)
  events.length=0
  ctx.agentPresets={select:async (target,preset)=>{assert.equal(target,agent);events.push(['preset',preset]);return preset}}
  await executor.validateDiscussion({ ...input, project:{ repo:process.cwd() } })
  await executor.discuss({ ...input, project: { name:'P', repo:process.cwd() } })
  assert.deepEqual(events.map(e=>e[0]),['preset','inject','followup'])
  assert.equal(events[0][1],'ptc')
  assert.match(events[1][1].content[0].text,/敏捷 SDD/)
  assert.match(events[2][1].content[0].text,/仅讨论设计，不修改业务文件/)
  assert.match(events[2][1].content[0].text,/other-skill/)
  events.length=0
  await executor.submit({ ...input, task:{ ...input.task,run:{id:'r2',mode:'design',designRevision:3,archive:{path:'/tmp/design.md'}} } })
  assert.match(events[1][1].content[0].text,/设计修订 3 开发，读取归档 \/tmp\/design\.md/)
  events.length=0
  await executor.deploySelftest({task:{...input.task,run:{id:'run',sessionId:'session'}},
    project:{selftest:{project:'repo',compose:'compose.selftest.yml',health:'/health',server:{password:'must-not-send'}}},requestId:'deployment-request'})
  assert.equal(events[0][0],'followup')
  const deployment=events[0][1].content[0].text
  assert.match(deployment,/"request":"deployment-request"/)
  assert.match(deployment,/共享数据库/)
  assert.doesNotMatch(deployment,/must-not-send/)
})
