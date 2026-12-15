import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {goalDecision} from '../dsh/goal-supervisor.mjs'
import {createExecutor,WORKBENCH_ID} from '../dsh/executor.mjs'
import {Workbench} from '../dsh/workbench.mjs'
import {observeDevelopment} from '../dsh/run-monitor.mjs'

const active={id:'g',revision:1,phase:'active',activation:'disarmed',roundsStarted:1,maxGoalRounds:10}
test('supervisor rearms only transient active goals, respecting human and round-limit holds',()=>{
 const error={phase:'retrying',retryAt:0}
 assert.equal(goalDecision(active,error).recover,true)
 assert.equal(goalDecision(active,error,{retries:2}).phase,'attention')
 for(const goal of [{...active,phase:'paused'},{...active,phase:'blocked',blockedReason:{code:'round-limit',message:'已达轮次上限'}}])assert.notEqual(goalDecision(goal,error).recover,true)
 assert.equal(goalDecision(active,{phase:'stopped'}).hold,true)
 assert.equal(goalDecision(active,{phase:'waiting'}).hold,true)
 assert.notEqual(goalDecision(active,error,{checkpoint:true}).recover,true)
 assert.notEqual(goalDecision(active,{phase:'finished'}).recover,true)
 assert.equal(goalDecision({...active,activation:'armed'},error).phase,'running')
 assert.equal(goalDecision({...active,phase:'complete'},{phase:'finished'}).phase,'verify')
})

function fixture(){
 let current,seq=0
 const events=[],queued=[]
 const agent={status:'idle',inbox:{nextTurn:[],nextStep:[]},session:{header:{cwd:process.cwd()},get seq(){return seq},eventAt:i=>events[i]},inject:()=>{},followup:m=>queued.push(m)}
 const goals={get:()=>current,create:(target,request)=>{assert.equal(queued.length,1,'queue initial message before arming');current={...active,objective:request.objective,activation:'armed'};return current},resume:(target,ref)=>{assert.equal(ref.revision,current.revision);current={...current,phase:'active',activation:'armed',revision:current.revision+1};return current},disarm:()=>{current={...current,activation:'disarmed'}}}
 const ctx={goals,desktopWorkbenchOwnership:{read:async()=>({added:[WORKBENCH_ID],sessionBindings:{s:WORKBENCH_ID}})},agents:{get:()=>agent},skills:{get:async()=>({provider:'rd-ai-workbench',invocation:{userInvocable:true},content:'skill'})}}
 const executor=createExecutor(ctx,{createUserMessage:m=>Object.freeze({...m,id:'m',content:Object.freeze(m.content)}),renderSkillContent:s=>s.content})
 const task={id:'t',title:'实现目标',environment:{path:process.cwd()},run:{id:'r',objective:'目标',sessionId:'s',watch:{messageId:'m',startSeq:0}}}
 return {agent,goals,executor,task,queued,events,setGoal:g=>{current=g},setSeq:n=>{seq=n}}
}
test('native goal binds after initial delivery and recovery checks identity, revision and inbox',async()=>{
 const {executor,task,queued,setGoal,agent}=fixture()
 const submitted=await executor.submit({task,project:{name:'P'},sessionId:'s'})
 assert.equal(submitted.goal.id,'g');assert.equal(queued.length,1)
 task.run.goal=submitted.goal
 setGoal(active)
 await executor.resumeGoal({task,goal:active,automatic:true})
 assert.equal(queued.length,1,'rearm does not send an extra development message')
 setGoal({...active,phase:'paused'})
 await assert.rejects(executor.resumeGoal({task,goal:{...active,phase:'paused'},automatic:true}),/仅自动恢复/)
 await executor.resumeGoal({task})
 setGoal({...active,revision:2})
 await assert.rejects(executor.resumeGoal({task,goal:active,automatic:true}),/已变化/)
 setGoal({...active,id:'other'})
 await assert.rejects(executor.resumeGoal({task,automatic:true}),/绑定不一致/)
 setGoal(active);agent.inbox.nextTurn.push({id:'human'})
 await assert.rejects(executor.resumeGoal({task,automatic:true}),/待处理消息/)
})

test('observes transient failures from owned native goal rounds but not other goals',()=>{
 const {agent,task,events,setSeq}=fixture();task.run.goal={id:'g'}
 const add=(type,data)=>events.push({type,data,time:Date.now()-60000,seq:events.length})
 add('turn/start',{turn:1});add('user/message',{id:'m'});add('turn/end',{turn:1,reason:{kind:'completed'}})
 add('turn/start',{turn:2});add('user/message',{id:'round',source:{kind:'goal',goalId:'g'}});add('turn/end',{turn:2,reason:{kind:'error',error:{code:'TIMEOUT'}}})
 setSeq(events.length)
 assert.equal(observeDevelopment(agent,task.run).phase,'retrying')
 events[4].data.source.goalId='other'
 assert.equal(observeDevelopment(agent,task.run).phase,'attention')
})

test('durable supervision never uses legacy continuation and verifies completed goals',async t=>{
 const root=await mkdtemp(join(tmpdir(),'goal-supervisor-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const path=join(root,'work');await mkdir(join(path,'.dsh','runs'),{recursive:true})
 let goal={...active},resumed=0,verified=0
 const executor={observeRun:async()=>({phase:'retrying',retryAt:0,endSeq:8,goal}),resumeGoal:async()=>{resumed++;goal={...goal,revision:2,activation:'armed'}},continueRun:async()=>{throw Error('must not schedule a second driver')},verifyDelivery:async()=>{verified++}}
 const store=new Workbench(join(root,'state'),{executor})
 await store.save({schema:1,projects:[{id:'p'}],tasks:[{id:'t',projectId:'p',stage:'开发中',sessions:[],environment:{path},run:{id:'r',sessionId:'s',state:'submitted',goal:{id:'g'},watch:{messageId:'m',startSeq:0,retries:0}}}]})
 await Promise.all([store.monitorRuns(),store.monitorRuns()]);assert.equal(resumed,1)
 assert.equal((await store.read()).tasks[0].run.goal.recovery.state,'resumed')
 goal={...active,phase:'paused'}
 await new Workbench(join(root,'state'),{executor}).monitorRuns();assert.equal(resumed,1)
 assert.equal((await store.read()).tasks[0].run.watch.phase,'stopped')
 goal={...active,phase:'complete'}
 await store.monitorRuns();assert.match((await store.read()).tasks[0].run.watch.detail,/交付核对未通过/)
 await writeFile(join(path,'.dsh','runs','r.json'),JSON.stringify({run:'r',messageId:'m',status:'ready',sha:'a'.repeat(40),acceptance:[{criterion:'功能',status:'passed',evidence:'测试通过'}]}))
 await store.monitorRuns();assert.equal(verified,1)
 assert.equal((await store.read()).tasks[0].run.watch.phase,'finished')
 goal={...active,phase:'blocked',blockedReason:{code:'round-limit',message:'轮次用完'}}
 await store.monitorRuns()
 assert.equal((await store.read()).tasks[0].run.watch.phase,'finished')

})

test('delivery verifier rejects stale HEAD, dirty code and failed acceptance records',async t=>{
 const root=await mkdtemp(join(tmpdir(),'goal-evidence-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
 git('init');git('-c','user.name=Test','-c','user.email=test@example.com','commit','--allow-empty','-m','initial')
 const {executor}=fixture()
 const task={environment:{path:root,branch:git('branch','--show-current')}}
 const result={sha:git('rev-parse','HEAD'),acceptance:[{criterion:'功能',status:'passed',evidence:'运行测试，退出码0'}]}
 await executor.verifyDelivery({task,result})
 await assert.rejects(executor.verifyDelivery({task,result:{...result,sha:'0'.repeat(40)}}),/当前 HEAD/)
 await assert.rejects(executor.verifyDelivery({task,result:{...result,acceptance:[{criterion:'功能',status:'failed',evidence:'失败'}]}}),/逐项验收/)
 await writeFile(join(root,'uncommitted.txt'),'dirty')
 await assert.rejects(executor.verifyDelivery({task,result}),/未提交/)
})

test('explicit resume ignores an old cancellation until the new goal round starts',async()=>{
 const {agent,events,task,executor,setGoal,setSeq}=fixture()
 task.run.goal={id:'g'}
 events.push({type:'turn/start',data:{turn:1},seq:0,time:0},{type:'user/message',data:{id:'m'},seq:1,time:0},{type:'turn/end',data:{turn:1,reason:{kind:'aborted'}},seq:2,time:0})
 setSeq(3);setGoal({...active,phase:'paused'})
 const goal=await executor.resumeGoal({task})
 task.run.goal={id:'g',resumeSeq:goal.resumeSeq,resumedAt:Date.now()}
 assert.equal((await executor.observeRun({task,sessionId:'s'})).phase,'queued')
 events.push({type:'turn/start',data:{turn:2},seq:3,time:0},{type:'user/message',data:{id:'g2',source:{kind:'goal',goalId:'g'}},seq:4,time:0},{type:'turn/end',data:{turn:2,reason:{kind:'aborted'}},seq:5,time:0})
 setSeq(6)
 assert.equal((await executor.observeRun({task,sessionId:'s'})).phase,'stopped')
})

test('recovers only a native goal created for the exact task and run after a crash',async()=>{
 const {executor,task,setGoal}=fixture()
 const submitted=await executor.submit({task,project:{name:'P'},sessionId:'s'})
 assert.equal(submitted.goal.id,'g')
 assert.equal((await executor.observeRun({task,sessionId:'s'})).adoptedGoal.id,'g')
 setGoal({...active,objective:'另一个用户目标'})
 assert.equal((await executor.observeRun({task,sessionId:'s'})).adoptedGoal,undefined)
})

test('a native answer rearms a held active goal, while rejected approvals do not',async()=>{
 const {executor,task,setGoal,events,setSeq}=fixture()
 task.run.goal={id:'g',holdSeq:0}
 setGoal(active)
 events.push({type:'approval/decided',data:{outcome:'rejected'},seq:0});setSeq(1)
 assert.equal((await executor.observeRun({task,sessionId:'s'})).humanAnswered,false)
 events.push({type:'approval/decided',data:{outcome:'allowed-once'},seq:1});setSeq(2)
 assert.equal((await executor.observeRun({task,sessionId:'s'})).humanAnswered,true)
})

test('inactive workspace context stays visible while old messages are queued',()=>{
 const {agent,task,events,setSeq}=fixture()
 task.run.goal={id:'g'}
 const add=(type,data)=>events.push({type,data,time:Date.now(),seq:events.length})
 add('turn/start',{turn:1})
 add('user/message',{id:'m'})
 add('turn/end',{turn:1,reason:{kind:'error',error:{code:'UNKNOWN',message:'cannot get required service "workspaceRegistry" in inactive context'}}})
 setSeq(events.length)
 agent.inbox.nextTurn.push({id:'pending'})
 const observation=observeDevelopment(agent,task.run)
 assert.equal(observation.phase,'attention')
 assert.match(observation.detail,/工作区服务已失效/)
 assert.equal(goalDecision(active,observation).recover,undefined)
 assert.equal(agent.inbox.nextTurn.length,1)
})
