import { test } from 'node:test'
import assert from 'node:assert/strict'
import { observeDevelopment } from '../dsh/run-monitor.mjs'
import { createExecutor, WORKBENCH_ID, SKILL_NAME } from '../dsh/executor.mjs'
import { Workbench } from '../dsh/workbench.mjs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

function sessionFixture() {
  const events = []
  const agent = {
    status:'idle', inbox:{nextTurn:[],nextStep:[]},
    session:{header:{cwd:process.cwd()},get seq(){return events.length},eventAt:i=>events[i]},
  }
  const append = (type,data) => events.push({type,data,seq:events.length,time:Date.now()-60000})
  const start = (id,turn,source) => {
    append('turn/start',{turn})
    append('user/message',{id,source})
  }
  const end = (turn,reason) => append('turn/end',{turn,reason})
  return {agent,append,start,end}
}

test('observes native input and approvals and follows the answer in the original turn stream', () => {
  const {agent,append,start,end}=sessionFixture()
  const run={watch:{startSeq:0,messageId:'task-start',retries:0}}
  start('task-start',1)
  agent.status='running'
  append('approval/asked',{id:'approval-1'})
  assert.equal(observeDevelopment(agent,run).detail,'需要在开发会话中审批')
  append('approval/decided',{id:'approval-1'})
  append('tool/call',{name:'ask_user_question',callId:'q'})
  assert.equal(observeDevelopment(agent,run).detail,'需要在开发会话中回答问题')
  append('tool/result',{message:{toolCallId:'q',content:[{type:'text',text:'{"pending":true}'}]}})
  end(1,{kind:'completed'})
  agent.status='idle'
  assert.equal(observeDevelopment(agent,run).phase,'waiting')
  start('reply',2,{kind:'user-question-reply',callId:'q'})
  end(2,{kind:'error',error:{code:'TIMEOUT'}})
  assert.equal(observeDevelopment(agent,run).phase,'retrying')
  start('manual',3)
  end(3,{kind:'error',error:{code:'TIMEOUT'}})
  assert.equal(observeDevelopment(agent,run).phase,'attention')
  start('stopped',4)
  end(4,{kind:'aborted'})
  assert.equal(observeDevelopment(agent,run).phase,'stopped')
})

test('monitor resumes confirmed timeouts at most twice and persists each attempt', async t => {
  const root = await mkdtemp(join(tmpdir(),'workbench-monitor-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const {agent,start,end}=sessionFixture()
  const id='session-1'
  const resumed=[]
  let issued=0
  agent.followup=message=>resumed.push(message)
  const ctx={
    desktopWorkbenchOwnership:{read:async()=>({added:[WORKBENCH_ID],sessionBindings:{[id]:WORKBENCH_ID}})},
    agents:{get:key=>key===id?agent:null},
    skills:{get:async name=>({provider:'rd-ai-workbench',invocation:{userInvocable:name===SKILL_NAME}})},
  }
  const executor=createExecutor(ctx,{createUserMessage:message=>({...message,id:'retry-'+(++issued)})})
  const store=new Workbench(root,{executor})
  await store.save({schema:1,projects:[{id:'p'}],tasks:[{
    id:'t',projectId:'p',stage:'开发中',environment:{path:process.cwd()},sessions:[],
    run:{id:'r',state:'submitted',sessionId:id,watch:{startSeq:0,messageId:'initial',phase:'queued',retries:0}},
  }]})
  const fail=(messageId,turn)=>{start(messageId,turn);end(turn,{kind:'error',error:{code:'TIMEOUT'}})}
  fail('initial',1)
  await Promise.all([store.monitorRuns(),store.monitorRuns()])
  assert.equal(resumed.length,1)
  assert.equal((await store.read()).tasks[0].run.watch.messageId,resumed[0].id)
  fail(resumed[0].id,2)
  await new Workbench(root,{executor}).monitorRuns()
  assert.equal(resumed.length,2)
  fail(resumed[1].id,3)
  await store.monitorRuns()
  const task=(await store.read()).tasks[0]
  assert.equal(resumed.length,2)
  assert.equal(task.run.watch.phase,'attention')
  assert.equal(task.stage,'开发中')
})

test('completed turns continue only current needs_work results and stop at the continuation limit',async t=>{
 const root=await mkdtemp(join(tmpdir(),'workbench-results-'))
 t.after(()=>rm(root,{recursive:true,force:true}))
 const {mkdir,writeFile}=await import('node:fs/promises')
 const path=join(root,'worktree')
 await mkdir(join(path,'.dsh','runs'),{recursive:true})
 let issued=0,resumed=0
 const store=new Workbench(join(root,'state'),{executor:{
  observeRun:async()=>({phase:'finished',endSeq:10}),
  prepareRun:async()=>({message:{id:'next-'+(++issued)},startSeq:11}),
  continueRun:async()=>{resumed++;return true},
 }})
 await store.save({schema:1,projects:[{id:'p'}],tasks:[{id:'t',projectId:'p',stage:'开发中',sessions:[],environment:{path},run:{id:'run',sessionId:'session',state:'submitted',watch:{messageId:'initial',startSeq:0,continuations:0,retries:0}}}]})
 const report=async(status,messageId)=>writeFile(join(path,'.dsh','runs','run.json'),JSON.stringify({run:'run',messageId,status}))
 await report('needs_work','stale')
 await store.monitorRuns()
 assert.equal(resumed,0)
 const pending=await store.read()
 pending.tasks[0].history=[]
 await store.save(pending)
 const answer=await store.action({type:'checkpoint.create',taskId:'t',question:'确认开发范围',resume:'继续未完成工作'})
 assert.equal(answer.tasks[0].checkpoint.sessionId,'session')
 await store.action({type:'checkpoint.resolve',taskId:'t',checkpointId:answer.tasks[0].checkpoint.id,answer:'按原目标继续'})
 assert.equal(resumed,1)
 for(let i=0;i<3;i++){
  await report('needs_work',(await store.read()).tasks[0].run.watch.messageId)
  await store.monitorRuns()
 }
 assert.equal(resumed,4)
 assert.equal((await store.read()).tasks[0].run.watch.retries,0)
 await report('needs_work',(await store.read()).tasks[0].run.watch.messageId)
 await store.monitorRuns()
 assert.equal(resumed,4)
 assert.equal((await store.read()).tasks[0].run.watch.phase,'attention')
 await report('ready',(await store.read()).tasks[0].run.watch.messageId)
 await store.monitorRuns()
 assert.equal((await store.read()).tasks[0].run.watch.phase,'finished')
 assert.equal((await store.read()).tasks[0].stage,'待自测')
})
