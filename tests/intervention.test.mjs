import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {Workbench} from '../dsh/workbench.mjs'
import {Feishu} from '../dsh/feishu.mjs'
import {refreshInterventions} from '../dsh/intervention.mjs'

test('human intervention is explicit without losing design/development stage',()=>{
 const state={projects:[],tasks:[{id:'t',stage:'开发中',run:{id:'r',sessionId:'s',watch:{phase:'waiting',detail:'请确认入口位置'}}}]}
 refreshInterventions(state)
 assert.equal(state.tasks[0].displayStatus,'需人工介入')
 assert.equal(state.tasks[0].stage,'开发中')
 const id=state.tasks[0].intervention.id
 refreshInterventions(state);assert.equal(state.tasks[0].intervention.id,id)
 state.tasks[0].run.watch.phase='running'
 refreshInterventions(state);assert.equal(state.tasks[0].intervention,undefined)
 assert.equal(state.tasks[0].displayStatus,'开发中')
 state.tasks[0].run.watch.phase='waiting'
 refreshInterventions(state);assert.notEqual(state.tasks[0].intervention.id,id,'a new waiting episode can notify again')
})
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'intervention-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const sent=[]
 const store=new Workbench(root,{feishu:{identity:async()=>({openId:'me',name:'我'}),notifySelf:async message=>{sent.push(message);return {message_id:'om_sent'}}}})
 await store.save({schema:1,projects:[{id:'p',name:'项目'}],tasks:[{id:'t',projectId:'p',title:'任务',version:'1.0.0',stage:'开发中',run:{id:'r',sessionId:'s',watch:{phase:'running',messageId:'m'}}}]})
 return {store,sent}
}
async function wait(store,detail='请确认设计'){
 const state=await store.read();state.tasks[0].run.watch={phase:'waiting',detail,messageId:'m'};await store.save(state)
}
test('self notification is opt-in, durable, deduplicated and cancelled after resolution',async t=>{
 const {store,sent}=await fixture(t)
 await wait(store);await store.flushNotifications();assert.equal(sent.length,0)
 await store.action({type:'notifications.settings',enabled:true})
 await store.flushNotifications();assert.equal(sent.length,0,'existing interventions are not backfilled')
 let state=await store.read();state.tasks[0].run.watch.phase='running';await store.save(state)
 await wait(store,'新的确认点')
 await Promise.all([store.flushNotifications(),store.flushNotifications()])
 assert.equal(sent.length,1);assert.equal(sent[0].openId,'me')
 assert.match(sent[0].text,/新的确认点/)
 await new Workbench(store.root,{feishu:store.feishu}).flushNotifications();assert.equal(sent.length,1)
 await wait(store,'已经解决')
 state=await store.read();state.tasks[0].run.watch.phase='running';await store.save(state)
 await store.flushNotifications();assert.equal(sent.length,1)
})
test('notification failures retain receipts and stop after bounded retries; disabling cancels backlog',async t=>{
 const {store}=await fixture(t)
 await store.action({type:'notifications.settings',enabled:true})
 let calls=0
 store.feishu.notifySelf=async()=>{calls++;throw Error('机器人缺少权限')}
 await wait(store)
 for(let i=0;i<3;i++){
  await store.flushNotifications()
  const state=await store.read();for(const item of Object.values(state.notifications.ledger))item.retryAt=0;await store.save(state)
 }
 await store.flushNotifications();assert.equal(calls,3)
 assert.equal(Object.values((await store.read()).notifications.ledger)[0].state,'failed')
 await wait(store,'另一个事项')
 await store.action({type:'notifications.settings',enabled:false})
 await store.action({type:'notifications.settings',enabled:true})
 await store.flushNotifications();assert.equal(calls,3)
})
test('Feishu sender verifies live identity and sends as bot only to that same identity',async()=>{
 const calls=[]
 const client=new Feishu({run:async args=>{calls.push(args);return args[0]==='auth'?{verified:true,identities:{user:{verified:true,openId:'self',userName:'我'}}}:{ok:true,data:{message_id:'om_1'}}}})
 await assert.rejects(client.notifySelf({openId:'other',text:'通知',id:'key'}),/登录用户已变化/)
 assert.equal(calls.filter(a=>a[0]==='im').length,0)
 await client.notifySelf({openId:'self',text:'通知',id:'key'})
 const send=calls.at(-1)
 assert.equal(send[send.indexOf('--as')+1],'bot')
 assert.equal(send[send.indexOf('--user-id')+1],'self')
 assert.equal(send[send.indexOf('--idempotency-key')+1],'key')
})
