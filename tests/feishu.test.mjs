import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { Feishu, rowsFrom } from '../dsh/feishu.mjs'
import { Workbench } from '../dsh/workbench.mjs'

const fields = [
  { id:'title',name:'事项',type:'text' }, { id:'owner',name:'负责人',type:'user' },
  { id:'status',name:'状态',type:'select',multiple:false,options:[{name:'未开始'},{name:'进行中'},{name:'完成'}] },
  { id:'version',name:'版本',type:'select',multiple:true }
]
const mapping = { title:'title',owner:'owner',status:'status',versions:'version' }
const binding = { baseToken:'base1',tableId:'tbl1',mapping,fields }
const matrix = (ids, rows, has_more=false) => ({ record_id_list:ids, field_id_list:['title','owner','status','version'],data:rows,has_more,rev:1 })
test('a direct table link works without directory scope and home links explain missing scopes', async()=>{
  const calls=[]
  const feishu=new Feishu({run:async args=>{
    calls.push(args[1])
    if(args[1]==='+url-resolve'){
      const direct=args[args.indexOf('--url')+1].includes('?table=')
      return {ok:true,data:{base_token:'base1',...(direct?{block_type:'table',table_id:'tbl1',block_name:'任务'}:{})}}
    }
    return {ok:false,error:{subtype:'missing_scope',missing_scopes:['base:block:read']}}
  }})
  const home='https://example.feishu.cn/base/base1'
  const url=home+'?table=tbl1'
  assert.deepEqual(await feishu.listTables(url),{selectedId:'tbl1',tables:[{id:'tbl1',name:'任务',url}]})
  assert.deepEqual(calls,['+url-resolve'])
  await assert.rejects(feishu.listTables(home),/读取飞书数据表目录失败。.*base:block:read/)
})
test('inspect verifies neutral block IDs and rejects links without a selected table', async()=>{
  let resolved={base_token:'base1',block_id:'tbl1'}
  const calls=[]
  const feishu=new Feishu({run:async args=>{
    calls.push(args[1])
    if(args[1]==='+url-resolve')return {ok:true,data:resolved}
    if(args[1]==='+base-block-list')return {ok:true,data:{blocks:[{id:'tbl1',name:'任务',type:'table'}]}}
    assert.equal(args[args.indexOf('--table-id')+1],'tbl1')
    return {ok:true,data:{fields}}
  }})
  assert.equal((await feishu.inspect('https://example.feishu.cn/base/base1?table=tbl1')).tableName,'任务')
  assert.deepEqual(calls,['+url-resolve','+base-block-list','+field-list'])
  resolved={base_token:'base1'}
  await assert.rejects(feishu.inspect('https://example.feishu.cn/base/base1'),/链接未指定任务数据表/)
  resolved={base_token:'base1',block_type:'dashboard',block_id:'dash1'}
  await assert.rejects(feishu.inspect('https://example.feishu.cn/base/base1?table=dash1'),/资源不是数据表/)
})
test('uses explicit user identity, server owner filtering and full pagination',async()=>{
  const calls=[]
  const f=new Feishu({run:async args=>{
    calls.push(args)
    return {ok:true,data:args.includes('0')?matrix(['rec1'],[['A',[{id:'ou_me'}],['未开始'],['v1']]],true):matrix(['rec2'],[['B',[{id:'ou_me'}],['进行中'],['v2']]])}
  }})
  const r=await f.mine(binding,'ou_me')
  assert.equal(r.records.length,2);assert.equal(r.complete,true)
  assert.equal(calls[1][calls[1].indexOf('--offset')+1],'1')
  const filter=JSON.parse(calls[0][calls[0].indexOf('--filter-json')+1])
  assert.deepEqual(filter.conditions,[['owner','intersects',[{id:'ou_me'}]]])
  assert.equal(calls[0][calls[0].indexOf('--as')+1],'user')
})
test('rejects malformed rows and changing page revisions',async()=>{
  assert.throws(()=>rowsFrom({data:[['x']],record_id_list:[],field_id_list:['title']}))
  let count=0
  const f=new Feishu({run:async()=>({ok:true,data:{...matrix(['rec'+count],[['A',[],['未开始'],[]]],count===0),rev:++count}})})
  await assert.rejects(f.mine(binding,'ou_me'),/发生变化/)
})
test('projects can reuse product field without duplicate CLI projections',async()=>{
  const calls=[]
  const f=new Feishu({run:async args=>{
    calls.push(args)
    return {ok:true,data:matrix(['rec1'],[['A',[{id:'ou_me'}],['未开始'],['v1']]])}
  }})
  const shared={...binding,mapping:{...mapping,products:'product',project:'product'}}
  await f.mine(shared,'ou_me')
  await f.record(shared,'rec1')
  for(const args of calls){const ids=args.flatMap((x,i)=>x==='--field-id'?[args[i+1]]:[]);assert.equal(ids.length,new Set(ids).size);assert.equal(ids.filter(x=>x==='product').length,1)}
})
test('refuses stale remote status and verifies writes by reading back',async()=>{
  let state='未开始',writes=0
  const f=new Feishu({run:async args=>{
    if(args[1]==='+record-batch-update'){
      writes++;const payload=JSON.parse(args[args.indexOf('--json')+1]);assert.deepEqual(payload,{update_records:{rec1:{status:'进行中'}}});state='进行中';return {ok:true,data:{}}
    }
    return {ok:true,data:matrix(['rec1'],[['A',[],[state],[]]])}
  }})
  await assert.rejects(f.updateStatus(binding,'rec1','进行中','完成'),/重新预览/)
  assert.equal(writes,0)
  assert.equal((await f.updateStatus(binding,'rec1','进行中','未开始')).after,'进行中')
  assert.equal(writes,1)
  assert.equal((await f.updateStatus(binding,'rec1','进行中','未开始')).unchanged,true)
  assert.equal(writes,1)
})
test('deduplicates imports, keeps multi-versions and local collaboration; audits failed remote writes',async t=>{
  const root=await mkdtemp(join(tmpdir(),'feishu-store-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const repo=join(root,'repo');await mkdir(repo);execFileSync('git',['init',repo],{stdio:'ignore'})
  execFileSync('git',['-C',repo,'-c','user.name=Test','-c','user.email=test@example.com','commit','--allow-empty','-m','initial'],{stdio:'ignore'})
  let records=[{id:'rec1',fields:{title:'真实结构任务',owner:[{id:'ou_me',name:'我'}],status:['未开始'],version:['BS 1.3.0（提代码11.12）','v2']}}]
  const adapter={identity:async()=>({openId:'ou_me',name:'我',status:'connected'}),inspect:async()=>binding,mine:async()=>({records,owner:'ou_me',complete:true}),record:async()=>records[0],updateStatus:async()=>{throw new Error('网络结果不确定')}}
  const store=new Workbench(join(root,'data'),{feishu:adapter})
  let s=await store.action({type:'project.save',name:'测试',repo,tableUrl:'https://example.feishu.cn/base/base1'})
  const projectId=s.projects[0].id
  s=await store.action({type:'feishu.sync',projectId});const taskId=s.tasks[0].id
  await store.action({type:'design.save',taskId,design:'已讨论结论'})
  await store.action({type:'task.stage',taskId,stage:'设计中'})
  s=await store.action({type:'feishu.sync',projectId})
  assert.equal(s.tasks.length,1);assert.deepEqual(s.tasks[0].versions,['1.3.0','v2']);assert.deepEqual(s.tasks[0].source.versionLabels,['BS 1.3.0（提代码11.12）','v2'])
  assert.equal(s.tasks[0].design,'已讨论结论');assert.equal(s.tasks[0].stage,'设计中')
  s=await store.action({type:'design.archive',taskId});assert.match(s.tasks[0].archive.path,/docs\/1\.3\.0\//)
  s=await store.action({type:'feishu.preview',taskId,status:'进行中'})
  await assert.rejects(store.action({type:'feishu.write',taskId,previewId:'stale'}),/失效/)
  await assert.rejects(store.action({type:'feishu.write',taskId,previewId:s.tasks[0].remotePreview.id}),/网络结果不确定/)
  const reloaded=await new Workbench(store.root).read()
  assert.equal(reloaded.tasks[0].remoteWrites[0].state,'needs_review');assert.equal(reloaded.tasks[0].remotePreview,undefined)
  records=[]
  s=await store.action({type:'feishu.sync',projectId})
  assert.equal(s.tasks[0].source.inCurrentQuery,false);assert.equal(s.tasks[0].design,'已讨论结论')
})
test('my tasks always use the authorized identity, ignoring legacy and supplied owner overrides',async t=>{
  const root=await mkdtemp(join(tmpdir(),'feishu-identity-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const repo=join(root,'repo');await mkdir(repo);execFileSync('git',['init',repo],{stdio:'ignore'})
  let identity='ou_me'
  const owners=[]
  const adapter={identity:async()=>({openId:identity,name:'授权用户'}),inspect:async()=>binding,mine:async(_,owner)=>{owners.push(owner);return {records:[],owner,complete:true}}}
  const store=new Workbench(join(root,'data'),{feishu:adapter})
  let state=await store.action({type:'project.save',name:'测试',repo,tableUrl:'https://example.feishu.cn/base/base1',owner:'ou_other'})
  const projectId=state.projects[0].id
  assert.equal(state.projects[0].feishu.owner,undefined)
  state.projects[0].feishu.owner='ou_legacy';await store.save(state)
  state=await store.action({type:'feishu.sync',projectId})
  assert.equal(state.projects[0].feishu.owner,undefined)
  identity='ou_switched'
  await store.action({type:'feishu.sync',projectId})
  assert.deepEqual(owners,['ou_me','ou_switched'])
})
test('shared table is scoped by project value and preserves out-of-scope history',async t=>{
  const root=await mkdtemp(join(tmpdir(),'feishu-projects-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const repo=join(root,'repo');await mkdir(repo);execFileSync('git',['init',repo],{stdio:'ignore'})
  const projectFields=[...fields,{id:'product',name:'涉及产品线',type:'select',multiple:true}]
  const records=[['desktop',['桌面']],['web',['网页']],['shared',['桌面','网页']]].map(([id,product])=>({id,fields:{title:id,owner:[{id:'ou_me'}],status:['未开始'],version:['v1'],product}}))
  const adapter={identity:async()=>({openId:'ou_me',name:'我'}),inspect:async()=>({...binding,mapping:{...mapping},fields:projectFields}),mine:async b=>{assert.equal(b.mapping.project,'product');return {records:[...records],owner:'ou_me',complete:true}}}
  const store=new Workbench(join(root,'data'),{feishu:adapter})
  const save=(name,projectValue)=>store.action({type:'project.save',name,repo,tableUrl:'https://example.feishu.cn/base/base1',projectField:'涉及产品线',projectValue})
  await save('桌面','桌面');let s=await save('网页','网页')
  const [desktop,web]=s.projects
  await store.action({type:'feishu.sync',projectId:desktop.id})
  s=await store.action({type:'feishu.sync',projectId:web.id})
  assert.deepEqual(s.tasks.filter(t=>t.projectId===desktop.id).map(t=>t.title),['desktop','shared'])
  assert.deepEqual(s.tasks.filter(t=>t.projectId===web.id).map(t=>t.title),['web','shared'])
  const task=s.tasks.find(t=>t.title==='desktop')
  await store.action({type:'design.save',taskId:task.id,design:'保留已有设计'})
  records[0].fields.product=['网页']
  s=await store.action({type:'feishu.sync',projectId:desktop.id})
  assert.equal(s.tasks.find(t=>t.id===task.id).source.inCurrentQuery,false)
  assert.equal(s.tasks.find(t=>t.id===task.id).design,'保留已有设计')
  await assert.rejects(store.action({type:'project.save',name:'缺少匹配值',repo,projectField:'项目',projectValue:''}),/同时填写/)
  await store.action({type:'project.save',id:web.id,name:'网页',repo,tableUrl:'https://example.feishu.cn/base/base1',projectField:'不存在',projectValue:'网页'})
  await assert.rejects(store.action({type:'feishu.sync',projectId:web.id}),/筛选字段不存在/)
  await store.action({type:'project.save',id:web.id,name:'网页',repo,tableUrl:'https://example.feishu.cn/base/base1',projectField:'涉及产品线',projectOperator:'contains',projectValue:'网'})
  s=await store.action({type:'feishu.sync',projectId:web.id})
  assert.equal(s.tasks.filter(t=>t.projectId===web.id&&t.source.inCurrentQuery).length,3)
  await store.action({type:'project.save',id:web.id,name:'网页',repo,tableUrl:'https://example.feishu.cn/base/base1',projectField:'涉及产品线',projectOperator:'equals',projectValue:'网'})
  s=await store.action({type:'feishu.sync',projectId:web.id})
  assert.equal(s.tasks.filter(t=>t.projectId===web.id&&t.source.inCurrentQuery).length,0)
})

test('global sync includes all bound projects, continues failures and deduplicates concurrent refreshes',async t=>{
 const root=await mkdtemp(join(tmpdir(),'global-feishu-'))
 t.after(()=>rm(root,{recursive:true,force:true}))
 let calls=0
 const store=new Workbench(root,{feishu:{
  identity:async()=>({openId:'ou_me',name:'测试'}),
  inspect:async url=>{calls++;if(url.includes('bad'))throw Error('权限不足');return binding},
  mine:async()=>({records:[],owner:'ou_me',complete:true}),
 }})
 await store.save({schema:1,feishu:{},projects:[
  {id:'one',name:'一',feishu:{tableUrl:'https://example.feishu.cn/base/good'}},
  {id:'bad',name:'失败项目',feishu:{tableUrl:'https://example.feishu.cn/base/bad'}},
  {id:'two',name:'二',feishu:{tableUrl:'https://example.feishu.cn/base/good'}},
  {id:'local',name:'本地',feishu:{}},
 ],tasks:[]})
 const [a,b]=await Promise.all([store.action({type:'feishu.syncAll'}),store.action({type:'feishu.syncAll'})])
 assert.equal(calls,3)
 assert.equal(a,b)
 assert.deepEqual(a.syncSummary.results.map(r=>r.ok),[true,false,true])
 assert.equal(a.syncSummary.results[1].error,'权限不足')
 assert.ok(a.projects.find(p=>p.id==='two').feishu.lastSync)
})

test('version equality filters match the stable release number while preserving original Feishu labels',async t=>{
 const root=await mkdtemp(join(tmpdir(),'feishu-version-'));t.after(()=>rm(root,{recursive:true,force:true}))
 let version='BS 1.4.0 12.3开发完成，12.4提测'
 const store=new Workbench(root,{feishu:{identity:async()=>({openId:'me'}),inspect:async()=>structuredClone(binding),mine:async()=>({records:[{id:'r',fields:{title:'版本任务',status:['未开始'],version:[version]}}]})}})
 await store.save({schema:1,projects:[{id:'p',feishu:{tableUrl:'https://example.feishu.cn/base/base1',projectField:'版本',projectOperator:'equals',projectValue:'1.4.0'}}],tasks:[]})
 const state=await store.action({type:'feishu.sync',projectId:'p'})
 assert.equal(state.tasks.length,1)
 assert.equal(state.tasks[0].version,'1.4.0')
 assert.equal(state.tasks[0].source.versionLabels[0],'BS 1.4.0 12.3开发完成，12.4提测')
 version='BS 1.5.0 12.5提测'
 const moved=await store.action({type:'feishu.sync',projectId:'p'})
 assert.equal(moved.tasks[0].version,'1.5.0')
 assert.equal(moved.tasks[0].source.inCurrentQuery,false)
 assert.equal(moved.tasks.length,1)
})

test('task stages sync in both directions and conflicting writes preserve the remote status', async t => {
  const root = await mkdtemp(join(tmpdir(),'feishu-stage-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const repo = join(root,'repo')
  execFileSync('git',['init',repo],{stdio:'ignore'})
  const statusField = {...fields[2], options:['未开始','进行中','待讨论','设计已完成','待自测','待评审','待生产验证','完成'].map(name=>({name}))}
  const table = {...binding,fields:fields.map(field=>field.id==='status'?statusField:field)}
  let remote = '未开始'
  const record = () => ({id:'rec1',fields:{title:'状态联调',owner:[{id:'ou_me'}],status:[remote],version:['1.0.0']}})
  const writes = []
  const feishu = {
    identity:async()=>({openId:'ou_me',name:'我',status:'connected'}),
    inspect:async()=>table,
    mine:async()=>({records:[record()],owner:'ou_me',complete:true}),
    record:async()=>record(),
    updateStatus:async(_,id,target,expected)=>{
      assert.equal(id,'rec1')
      if (expected!==remote) {
        throw Object.assign(Error('远端状态已变化'),{code:'STATUS_CONFLICT',currentStatus:remote})
      }
      writes.push(target)
      remote=target
      return {after:target}
    },
  }
  const store=new Workbench(join(root,'data'),{feishu})
  const created=await store.action({type:'project.save',name:'同步测试',repo,tableUrl:'https://example.feishu.cn/base/base1'})
  const projectId=created.projects[0].id
  const pull=()=>store.action({type:'feishu.sync',projectId})
  const taskId=(await pull()).tasks[0].id
  await store.action({type:'design.save',taskId,design:'保留设计文档'})
  let state=await store.action({type:'task.stage',taskId,stage:'开发中'})
  assert.equal(state.tasks[0].source.status,'进行中')
  assert.equal(state.tasks[0].statusSync.state,'verified')
  remote='待评审'
  state=await pull()
  assert.equal(state.tasks[0].stage,'待评审')
  remote='完成'
  state=await store.action({type:'task.stage',taskId,stage:'待生产验证'})
  assert.equal(state.tasks[0].stage,'待生产验证')
  assert.equal(state.tasks[0].source.status,'完成')
  assert.equal(state.tasks[0].statusSync.state,'conflict')
  assert.equal((await pull()).tasks[0].statusSync.state,'conflict')
  state=await store.action({type:'task.status.acceptFeishu',taskId})
  assert.equal(state.tasks[0].stage,'已完成')
  assert.equal(state.tasks[0].design,'保留设计文档')
  assert.deepEqual(writes,['进行中'])
})
