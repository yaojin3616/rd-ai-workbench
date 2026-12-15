import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm, realpath, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { execFileSync } from 'node:child_process'
import { Workbench, resolveVersionBranch, checkoutRepository, taskWorktreePath } from '../dsh/workbench.mjs'
import { Selftest } from '../dsh/selftest.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'dsh-workbench-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const repo = join(root,'repo'); await mkdir(repo)
  const git = (...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
  git('init'); git('config','user.email','test@example.com'); git('config','user.name','Test'); git('commit','--allow-empty','-m','initial')
  const store = new Workbench(join(root,'data'))
  const s = await store.action({type:'project.save',name:'测试',repo,tableUrl:'https://example.feishu.cn/base/abc'})
  return {root,repo,git,store,projectId:s.projects[0].id}
}
test('one-click deployment dispatches AI once and consumes only its matching deployment marker',async t=>{
  const {store,projectId}=await fixture(t)
  let state=await store.action({type:'task.create',projectId,title:'部署测试',version:'v1'})
  const id=state.tasks[0].id
  const sent=[]
  store.executor={validate:async()=>{},submit:async()=>{},deploySelftest:async input=>sent.push(input)}
  await store.action({type:'task.prepare',taskId:id})
  state=await store.action({type:'task.dispatch',taskId:id,runId:(await store.read()).tasks[0].run.id,sessionId:'deploy-session'})
  state.feishu={openId:'test',name:'姚劲'}
  state.projects[0].github='https://github.com/example/repo'
  state.projects[0].selftest={server:{host:'192.168.106.118',login:'deploy'},compose:'compose.selftest.yml',health:'/health'}
  await store.save(state)
  state=await store.action({type:'selftest.request',taskId:id})
  assert.equal(sent.length,1)
  await assert.rejects(store.action({type:'selftest.request',taskId:id}),/正在处理中/)
  const task=state.tasks[0], marker=join(task.environment.path,'.dsh-selftest-ready.json')
  const selftest=new Selftest(store)
  let deployments=0
  selftest.run=async()=>{deployments++;return {url:'http://192.168.106.118:20000'}}
  const input={task:id,run:task.run.id,request:'stale',sha:'a'.repeat(40)}
  await writeFile(marker,JSON.stringify(input))
  await selftest.poll()
  assert.equal(deployments,0)
  input.request=task.selftestRequest.id
  await writeFile(marker,JSON.stringify(input))
  await selftest.poll()
  await selftest.poll()
  const saved=(await store.read()).tasks[0]
  assert.equal(deployments,1)
  assert.equal(saved.selftestRequest.state,'ready')
  assert.equal(saved.selftestResult.url,'http://192.168.106.118:20000')
  const full=await store.read()
  full.projects[0].selftest.frontend='dev'
  full.projects[0].selftest.envName='VITE_API_URL'
  await store.save(full)
  const requested=await store.action({type:'selftest.request',taskId:id,mode:'full',redeploy:true})
  assert.notEqual(requested.tasks[0].selftestRequest.id,saved.selftestRequest.id)
  let frontendStarts=0
  selftest.local.run=async(current,project,action)=>{
    frontendStarts++
    assert.equal(deployments,2)
    assert.equal(action.operation,'local.restart')
    assert.equal(action.script,'dev')
    assert.equal(action.environment.VITE_API_URL,'http://192.168.106.118:20000')
    return {state:'running'}
  }
  input.request=requested.tasks[0].selftestRequest.id
  await writeFile(marker,JSON.stringify(input))
  await selftest.poll()
  assert.equal(frontendStarts,1)
  assert.equal((await store.read()).tasks[0].selftestResult.local.state,'running')
  const failed=await store.action({type:'selftest.request',taskId:id,mode:'full'})
  input.request=failed.tasks[0].selftestRequest.id
  selftest.run=async()=>{throw Error('backend failed')}
  await writeFile(marker,JSON.stringify(input))
  await selftest.poll()
  assert.equal(frontendStarts,1)
  assert.equal((await store.read()).tasks[0].selftestRequest.state,'failed')
})
test('repository remote is detected and cannot be overridden by project settings',async t=>{
  const {store,projectId,repo,git}=await fixture(t)
  git('remote','add','origin','git@github.com:example/local-source.git')
  let result=await store.action({type:'project.inspect',repo})
  assert.equal(result.repository.remoteUrl,'git@github.com:example/local-source.git')
  assert.equal(result.repository.url,'https://github.com/example/local-source')
  let state=await store.action({type:'project.save',id:projectId,name:'测试',repo,github:'https://github.com/wrong/override',tableUrl:''})
  assert.equal(state.projects[0].github,'https://github.com/example/local-source')
  git('remote','set-url','origin','https://secret:password@github.com/example/changed.git?token=hidden')
  result=await store.action({type:'project.inspect',repo})
  assert.equal(result.repository.remoteUrl,'https://github.com/example/changed.git')
  state=await store.action({type:'project.save',id:projectId,name:'测试',repo,tableUrl:''})
  assert.equal(state.projects[0].github,'https://github.com/example/changed')
  git('remote','remove','origin')
  state=await store.action({type:'project.save',id:projectId,name:'测试',repo,github:'https://github.com/manual/repo',tableUrl:''})
  assert.equal(state.projects[0].github,'https://github.com/manual/repo')
})
test('serialized writes survive reload and reject unsafe versions',async t=>{
  const {store,projectId}=await fixture(t)
  await Promise.all(Array.from({length:12},(_,i)=>store.action({type:'task.create',projectId,title:`任务 ${i}`,version:'v1.0'})))
  assert.equal((await new Workbench(store.root).read()).tasks.length,12)
  await assert.rejects(store.action({type:'task.create',projectId,title:'bad',version:'../../escape'}))
  assert.equal((await store.read()).tasks.length,12)
})

for (const mapping of ['default', 'manual']) test('ending WIP syncs Feishu after all linked PRs are ready ('+mapping+')', async t => {
  const { store, projectId, repo } = await fixture(t)
  let state = await store.action({type:'task.create',projectId,title:'PR 交付',version:'v1'})
  const taskId = state.tasks[0].id
  const urls = ['https://github.com/org/main/pull/1','https://github.com/org/api/pull/2']
  const prs = urls.map(url => ({url,state:'OPEN',isDraft:true}))
  const binding = {baseToken:'base',tableId:'table',mapping:{status:'status'},
    fields:[{id:'status',options:[{name:'待自测'},...(mapping==='default'?[{name:'待评审'}]:[])]}]}
  Object.assign(state.projects[0].feishu,binding)
  state.tasks[0].source = {baseToken:'base',tableId:'table',recordId:'rec',status:'进行中',inCurrentQuery:true}
  state.tasks[0].run={watch:{phase:'attention',detail:'缺少自测环境'}}
  state.tasks[0].stage='开发中'
  await store.save(state)
  await store.action({type:'task.prs.save',taskId,links:urls.join('\n')})
  store.delivery = async () => ({pullRequests:prs})
  let writes = 0
  let readyCalls = 0
  store.ready = async url => { readyCalls++; prs.find(pr=>pr.url===url).isDraft = false }
  store.feishu = {
    inspect:async()=>binding,
    updateStatus:async(_,id,target,expected)=>{
      assert.deepEqual([id,target,expected],['rec','待评审','待自测'])
      writes++
      return {after:target}
    },
  }
  state = await store.action({type:'task.pr.ready',taskId,url:urls[0]})
  assert.equal(state.tasks[0].prHandoff.state,'waiting')
  assert.equal(writes,0)
  state = await store.action({type:'task.pr.ready',taskId,url:urls[1]})
  assert.ok(state.tasks[0].prHandoff.allReadyAt)
  assert.equal(state.tasks[0].stage,'待评审')
  assert.equal(state.tasks[0].intervention,undefined)
  if(mapping==='manual'){
    assert.equal(writes,0)
    assert.equal(state.tasks[0].prHandoff.state,'needs_review')
    assert.equal(state.tasks[0].prHandoff.reason,'status_mapping')
    binding.fields[0].options.push({name:'待评审'})
    state = await store.action({type:'task.pr.syncReady',taskId,selfTestStatus:'待评审'})
    assert.equal(state.projects[0].feishu.selfTestStatus,'待评审')
  }
  assert.equal(state.tasks[0].source.status,'待评审')
  assert.equal(state.tasks[0].prHandoff.state,'verified')
  assert.equal(readyCalls,2)
  assert.equal(writes,1)
  await assert.rejects(store.action({type:'task.pr.syncReady',taskId}),/没有待同步/)
})
test('direct start skips design, persists isolated worktree and submits only once',async t=>{
  const {store,projectId,repo}=await fixture(t)
  const submissions=[]
  const initialized=[]
  store.executor={
    validate:async()=>{},
    initializeDevelopmentSession:async({sessionId})=>{initialized.push(sessionId)},
    submit:async input=>{submissions.push(structuredClone(input));assert.equal((await store.read()).tasks[0].run.state,'dispatching')},
  }
  let s=await store.action({type:'task.create',projectId,title:'直接修复',version:'v1'})
  s.tasks[0].description='以原始任务描述为准'
  await store.save(s)
  const taskId=s.tasks[0].id
  await store.action({type:'design.save',taskId,design:'未提交的设计草稿'})
  await assert.rejects(store.action({type:'environment.create',taskId}),/归档/)
  s=await store.action({type:'task.prepare',taskId})
  assert.equal(s.tasks[0].design,'未提交的设计草稿');assert.equal(s.tasks[0].archive,undefined)
  assert.equal(s.tasks[0].run.objective,'以原始任务描述为准')
  assert.notEqual(s.tasks[0].environment.path,repo)
  assert.match(s.tasks[0].environment.path,/直接修复-[a-f0-9]{8}$/)
  assert.equal(execFileSync('git',['-C',s.tasks[0].environment.path,'branch','--show-current'],{encoding:'utf8'}).trim(),s.tasks[0].environment.branch)
  const runId=s.tasks[0].run.id
  const dispatch={type:'task.dispatch',taskId,runId,sessionId:'session-one'}
  await Promise.all([store.action(dispatch),store.action(dispatch)])
  assert.deepEqual(initialized,['session-one'])
  assert.equal(submissions[0].task.design,'')
  s=await new Workbench(store.root).read()
  assert.equal(submissions.length,1);assert.equal(s.tasks[0].run.state,'submitted');assert.equal(s.tasks[0].sessions[0].id,'session-one');assert.equal(s.tasks[0].stage,'开发中')
  await store.action({type:'task.prepare',taskId})
  assert.equal((await store.read()).tasks[0].run.id,runId)
})
test('missing version branches start at remote main and concurrent requests reuse them',async t=>{
  const {root,repo,git}=await fixture(t)
  const origin=join(root,'remote.git')
  execFileSync('git',['init','--bare',origin],{stdio:'ignore'})
  git('remote','add','origin',origin)
  await assert.rejects(resolveVersionBranch(repo,'origin','BS 1.4.0'),/远端没有 main/)
  git('push','origin','HEAD:refs/heads/main')
  const main=git('rev-parse','HEAD')
  git('commit','--allow-empty','-m','local only')
  const results=await Promise.all([
    resolveVersionBranch(repo,'origin','BS 1.4.0'),
    resolveVersionBranch(repo,'origin','BS 1.4.0'),
  ])
  assert.deepEqual(results,[{base:main,baseBranch:'V1.4.0'},{base:main,baseBranch:'V1.4.0'}])
  assert.equal(git('ls-remote','--heads','origin','V1.4.0'),`${main}\trefs/heads/V1.4.0`)
  const next=git('rev-parse','HEAD')
  git('push','origin','HEAD:refs/heads/V1.4.0')
  assert.deepEqual(await resolveVersionBranch(repo,'origin','BS 1.4.0'),{base:next,baseBranch:'V1.4.0'})
  assert.deepEqual(await resolveVersionBranch(repo,'origin','BS 1.4.1','release/1.4.1'),{base:main,baseBranch:'release/1.4.1'})
  await assert.rejects(resolveVersionBranch(repo,'origin','未分配版本'),/确定唯一分支/)
})
test('draft PR is linked before the model starts and reused after a dispatch retry',async t=>{
  const {root,repo,store,projectId,git}=await fixture(t)
  const origin=join(root,'remote.git')
  execFileSync('git',['init','--bare',origin],{stdio:'ignore'})
  git('remote','add','origin',origin)
  git('push','origin','HEAD:refs/heads/V1.4.0')
  let drafts=0, ready=false, submissions=0
  const initialized=[]
  store.draftPR=async({task,push})=>{
    drafts++
    assert.equal(task.environment.baseBranch,'V1.4.0')
    await push()
    return 'https://github.com/example/repo/pull/12'
  }
  store.executor={
    validate:async()=>{},validateSession:async()=>{},
    initializeDevelopmentSession:async({sessionId})=>{initialized.push(sessionId)},
    prepareRun:async()=>{if(!ready)throw Error('模型不可用');return null},
    submit:async({task})=>{submissions++;assert.equal(task.run.draftPR,'https://github.com/example/repo/pull/12')},
  }
  await store.action({type:'version.create',projectId,name:'BS 1.4.0'})
  let s=await store.action({type:'task.create',projectId,title:'发布验证',version:'BS 1.4.0'})
  const taskId=s.tasks[0].id
  s=await store.action({type:'task.prepare',taskId})
  const task=s.tasks[0]
  Object.assign(task.environment,{github:'https://github.com/example/repo',baseBranch:'V1.4.0',remote:'origin'})
  await store.save(s)
  await store.action({type:'task.session.prepare',taskId,sessionId:'native-model-session'})
  assert.deepEqual(initialized,['native-model-session'])
  const action={type:'task.dispatch',taskId,runId:task.run.id,sessionId:'native-model-session'}
  await assert.rejects(store.action(action),/模型不可用/)
  const saved=(await store.read()).tasks[0]
  assert.equal(saved.run.state,'prepared')
  assert.equal(saved.run.startError,'模型不可用')
  assert.deepEqual(saved.pullRequests,['https://github.com/example/repo/pull/12'])
  assert.ok(git('ls-remote','--heads','origin',task.environment.branch))
  ready=true
  await store.action(action)
  assert.equal(drafts,1)
  assert.equal(submissions,1)
  assert.deepEqual(initialized,['native-model-session'])
  assert.equal((await store.read()).tasks[0].run.startError,undefined)
})
test('design submission archives in worktree and dispatches the fixed revision exactly once',async t=>{
  const {store,projectId,repo,git}=await fixture(t)
  const sent=[]
  store.executor={validate:async()=>{},submit:async input=>sent.push(structuredClone(input))}
  let s=await store.action({type:'task.create',projectId,title:'设计驱动开发',version:'v2'})
  const taskId=s.tasks[0].id
  await assert.rejects(store.action({type:'task.prepare',taskId,mode:'design',design:' '}),/设计结论/)
  s=await store.action({type:'task.prepare',taskId,mode:'design',design:'## 设计结论\n实现筛选和验收标准'})
  const task=s.tasks[0]
  assert.equal(task.run.mode,'design');assert.equal(task.run.designRevision,1)
  assert.ok(task.archive.path.startsWith(task.environment.path+'/docs/v2/'))
  assert.ok(task.archive.path.endsWith('/'+task.docsDirectory+'/design.r1.md'))
  assert.ok(!task.archive.path.startsWith(repo+'/'))
  assert.match(await readFile(task.archive.path,'utf8'),/实现筛选和验收标准/)
  assert.equal(git('status','--porcelain'),'')
  await store.action({type:'design.save',taskId,design:'后续草稿不应改变本次运行'})
  const dispatch={type:'task.dispatch',taskId,runId:task.run.id,sessionId:'design-session'}
  await Promise.all([store.action(dispatch),store.action(dispatch)])
  assert.equal(sent.length,1);assert.equal(sent[0].task.design,task.run.design)
  assert.equal((await store.read()).tasks[0].design,'后续草稿不应改变本次运行')
})
test('design discussion validates before binding and never repeats a delivered context',async t=>{
  const {store,projectId}=await fixture(t)
  let allowed=false, count=0
  store.executor={validateDiscussion:async()=>{if(!allowed)throw Error('busy')},discuss:async()=>count++}
  const s=await store.action({type:'task.create',projectId,title:'讨论方案',version:'v1'})
  const request={type:'session.design',taskId:s.tasks[0].id,sessionId:'design-only'}
  const prepared=await store.action({type:'design.prepare',taskId:s.tasks[0].id})
  const path=prepared.tasks[0].environment.path
  await assert.rejects(store.action(request),/busy/)
  assert.equal((await store.read()).tasks[0].sessions.length,0)
  allowed=true
  await store.action(request);await store.action(request)
  assert.equal(count,1);assert.equal((await store.read()).tasks[0].sessions[0].phase,'设计')
  assert.equal((await store.read()).tasks[0].environment.path,path)
  store.executor.validate=async()=>{}
  store.executor.submit=async()=>{}
  const ready=await store.action({type:'task.prepare',taskId:s.tasks[0].id,mode:'design',design:'## 设计结论\n共享目录'})
  assert.equal(ready.tasks[0].environment.path,path)
  assert.ok(ready.tasks[0].archive.path.startsWith(path+'/'))
  await assert.rejects(store.action({type:'task.dispatch',taskId:s.tasks[0].id,runId:ready.tasks[0].run.id,sessionId:'design-only'}),/独立/)
  const started=await store.action({type:'task.dispatch',taskId:s.tasks[0].id,runId:ready.tasks[0].run.id,sessionId:'development-only'})
  assert.equal(started.tasks[0].environment.path,path)
  assert.deepEqual(started.tasks[0].sessions.map(s=>s.id),['design-only','development-only'])
})

test('case-gen writes an artifact and creates a human review notification',async t=>{
  const {store,projectId}=await fixture(t)
  const s=await store.action({type:'task.create',projectId,title:'生成用例',version:'v1'})
  const taskId=s.tasks[0].id
  const task=s.tasks[0]
  task.environment={path:store.root+'/case-worktree',branch:'workbench/test',base:'0'.repeat(40)}
  task.run={id:'run-case',state:'submitted',sessionId:'case-session',mode:'direct'}
  task.prHandoff={state:'verified'}
  await mkdir(task.environment.path,{recursive:true})
  await store.save(s)
  store.executor={caseGenerate:async({outputPath})=>{
    await mkdir(join(outputPath,'..'),{recursive:true})
    await writeFile(outputPath,'| 编号 | 场景 |\n| --- | --- |\n| 1 | 登录成功 |')
    return {skillPath:'/repo/.agents/skills/case-gen/SKILL.md'}
  }}
  let next=await store.action({type:'task.case.generate',taskId})
  assert.equal(next.tasks[0].caseGeneration.state,'running')
  next=await store.action({type:'task.case.poll',taskId})
  assert.equal(next.tasks[0].caseGeneration.state,'completed')
  assert.match(next.tasks[0].testCases,/登录成功/)
  assert.equal(next.tasks[0].checkpoint.kind,'case-review')
})
test('direct start validation failures retry safely; uncertain delivery never resubmits',async t=>{
  const {store,projectId}=await fixture(t)
  let allowed=false, submissions=0
  store.executor={validate:async()=>{if(!allowed)throw Error('wrong owner')},submit:async()=>{submissions++;throw Error('delivery uncertain')}}
  let s=await store.action({type:'task.create',projectId,title:'重试',version:'v1'})
  const taskId=s.tasks[0].id
  s=await store.action({type:'task.prepare',taskId})
  const request={type:'task.dispatch',taskId,runId:s.tasks[0].run.id,sessionId:'session-two'}
  await assert.rejects(store.action(request),/wrong owner/)
  assert.equal((await store.read()).tasks[0].run.state,'prepared');assert.equal(submissions,0)
  allowed=true
  await assert.rejects(store.action(request),/delivery uncertain/)
  s=await store.action(request)
  assert.equal(s.tasks[0].run.state,'dispatching');assert.equal(s.tasks[0].run.error,'delivery uncertain');assert.equal(submissions,1)
  const restarted=new Workbench(store.root,{executor:store.executor})
  await restarted.action(request);assert.equal(submissions,1)
})
test('project settings and explicit versions persist independently',async t=>{
  const {store,repo,projectId}=await fixture(t)
  await store.action({type:'project.save',id:projectId,name:'项目一',repo,github:'https://github.com/dataelem/bisheng',description:'个人研发',tableUrl:''})
  let s=await store.action({type:'project.save',name:'项目二',repo,tableUrl:''})
  const second=s.projects[1].id
  for(const id of [projectId,second])await store.action({type:'version.create',projectId:id,name:'版本 1（设计）',targetDate:'2026-12-01'})
  await assert.rejects(store.action({type:'version.create',projectId,name:'版本 1（设计）'}),/已存在/)
  await store.action({type:'task.create',projectId,title:'设计任务',version:'版本 1（设计）'})
  await store.action({type:'design.save',taskId:(await store.read()).tasks[0].id,design:'## 设计结论\n项目内归档'})
  s=await new Workbench(store.root).read()
  assert.equal(s.projects[0].github,'https://github.com/dataelem/bisheng')
  assert.equal(s.projects[0].description,'个人研发')
  assert.equal(s.projects[1].versions.length,1)
  assert.equal(s.tasks.filter(x=>x.projectId===second).length,0)
  await assert.rejects(store.action({type:'project.save',id:projectId,name:'项目一',repo,github:'javascript:alert(1)',tableUrl:''}))
})
test('design archive, worktree preservation and cleanup',async t=>{
  const {store,projectId,git}=await fixture(t)
  let s=await store.action({type:'task.create',projectId,title:'开发任务',version:'v1'})
  const taskId=s.tasks[0].id
  await store.action({type:'design.save',taskId,design:'## 设计结论\n已确认'})
  s=await store.action({type:'design.archive',taskId})
  assert.match(await readFile(s.tasks[0].archive.path,'utf8'),/已确认/)
  execFileSync('git',['-C',s.tasks[0].environment.path,'add','.'])
  execFileSync('git',['-C',s.tasks[0].environment.path,'commit','-m','design'])
  git('merge',s.tasks[0].environment.branch)
  await writeFile(join(s.projects[0].repo,'unrelated-local-change'),'keep me')
  s=await store.action({type:'environment.create',taskId})
  const env=s.tasks[0].environment
  await store.action({type:'task.stage',taskId,stage:'已完成'})
  await writeFile(join(env.path,'dirty'),'keep me')
  await assert.rejects(store.action({type:'environment.clean',taskId}),/未提交/)
  await rm(join(env.path,'dirty'))
  s=await store.action({type:'environment.clean',taskId})
  assert.equal(s.tasks[0].environment,undefined)
  assert.equal(s.tasks[0].previousEnvironments.length,1)
})
test('checkpoints reject stale replies and leave other tasks usable',async t=>{
  const {store,projectId}=await fixture(t)
  let s=await store.action({type:'task.create',projectId,title:'确认任务',version:'v1'})
  const taskId=s.tasks[0].id
  s=await store.action({type:'checkpoint.create',taskId,question:'方案 A？',resume:'实现接口'})
  const checkpointId=s.tasks[0].checkpoint.id
  await assert.rejects(store.action({type:'checkpoint.resolve',taskId,checkpointId:'stale',answer:'是'}),/已变化/)
  await assert.rejects(store.action({type:'task.stage',taskId,stage:'开发中'}),/待确认/)
  await store.action({type:'task.create',projectId,title:'另一个任务',version:'v1'})
  s=await store.action({type:'checkpoint.resolve',taskId,checkpointId,answer:'采用 A'})
  assert.equal(s.tasks.length,2); assert.equal(s.tasks[0].decisions[0].resume,'实现接口')
  await assert.rejects(store.action({type:'checkpoint.resolve',taskId,checkpointId,answer:'重复'}))
})
test('archive refuses repository symlink escapes',async t=>{
  const {store,projectId,repo,root}=await fixture(t)
  await mkdir(join(root,'outside'))
  store.executor={discuss:async()=>{}}
  const s=await store.action({type:'task.create',projectId,title:'安全归档',version:'v1'})
  const taskId=s.tasks[0].id
  const prepared=await store.action({type:'design.prepare',taskId})
  await symlink(join(root,'outside'),join(prepared.tasks[0].environment.path,'docs'))
  await store.action({type:'design.save',taskId,design:'内容'})
  await assert.rejects(store.action({type:'design.archive',taskId}),/符号链接/)
})

test('AI design proposals are imported without overwriting edits and archived revisions are committed independently',async t=>{
  const {store,repo,projectId}=await fixture(t)
  store.executor={validateDiscussion:async()=>{},discuss:async()=>{},validate:async()=>{},submit:async()=>{}}
  let state=await store.action({type:'task.create',projectId,title:'设计闭环',version:'v1'})
  const id=state.tasks[0].id
  await store.action({type:'design.prepare',taskId:id})
  state=await store.action({type:'session.design',taskId:id,sessionId:'proposal-session'})
  const path=state.tasks[0].sessions[0].outputPath
  await writeFile(path,'## 设计结论\nAI 草稿')
  await store.action({type:'design.save',taskId:id,design:'用户正在编辑'})
  await store.monitorRuns()
  state=await store.read()
  assert.equal(state.tasks[0].design,'用户正在编辑')
  const proposal=state.tasks[0].designProposal
  await assert.rejects(store.action({type:'design.accept',taskId:id,digest:proposal.digest,revision:0}),/已变化/)
  await store.action({type:'design.accept',taskId:id,digest:proposal.digest,revision:1})
  const workspace=(await store.read()).tasks[0].environment.path
  await writeFile(join(workspace,'unrelated.txt'),'keep staged')
  execFileSync('git',['-C',workspace,'add','unrelated.txt'])
  state=await store.action({type:'task.prepare',taskId:id,mode:'design',design:proposal.markdown})
  const task=state.tasks[0],archive=task.archive.path
  const git=(...args)=>execFileSync('git',['-C',task.environment.path,...args],{encoding:'utf8'}).trim()
  assert.equal(git('status','--porcelain'),'A  unrelated.txt')
  assert.equal(git('diff','--cached','--name-only'),'unrelated.txt')
  const committed=git('show',task.run.requirementCommit+':'+archive.slice(task.environment.path.length+1))
  assert.match(committed,/AI 草稿/)
  await store.action({type:'design.save',taskId:id,design:'新的修订'})
  state=await store.action({type:'design.archive',taskId:id})
  assert.notEqual(state.tasks[0].archive.path,archive)
  assert.match(await readFile(archive,'utf8'),/AI 草稿/)
  assert.equal(execFileSync('git',['-C',repo,'status','--porcelain'],{encoding:'utf8'}).trim(),'')
})

test('cleanup verifies the remote target version including a squash merge',async t=>{
  const {store,projectId,repo,root,git}=await fixture(t)
  store.executor={validate:async()=>{},submit:async()=>{}}
  let state=await store.action({type:'task.create',projectId,title:'合并清理',version:'v1'})
  const id=state.tasks[0].id
  state=await store.action({type:'task.prepare',taskId:id})
  const env=state.tasks[0].environment
  const remote=join(root,'remote.git')
  execFileSync('git',['init','--bare',remote],{stdio:'ignore'})
  git('remote','add','origin',remote)
  git('checkout','-b','release')
  git('merge','--squash',env.branch)
  git('commit','-m','squashed')
  const mergeCommit=git('rev-parse','HEAD')
  git('push','origin','HEAD:refs/heads/V1')
  git('checkout','-')
  Object.assign(env,{remote:'origin',baseBranch:'V1',github:'https://github.com/example/repo'})
  state.tasks[0].stage='已完成'
  await store.save(state)
  store.mergedPR=async(task,head)=>{assert.equal(head,task.run.requirementCommit);return mergeCommit}
  state=await store.action({type:'environment.clean',taskId:id})
  assert.equal(state.tasks[0].environment,undefined)
})

test('adopt document requests AI in the design session and protects edits made while generating',async t=>{
 const {store,projectId}=await fixture(t)
 let output
 store.executor={validateDiscussion:async()=>{},discuss:async()=>{},finalizeDesign:async input=>{output=input.outputPath}}
 let s=await store.action({type:'task.create',projectId,title:'采纳文档',version:'v1'})
 const taskId=s.tasks[0].id
 await store.action({type:'design.prepare',taskId})
 await store.action({type:'session.design',taskId,sessionId:'design'})
 await store.action({type:'design.finalize',taskId,sessionId:'design'})
 await assert.rejects(store.action({type:'design.finalize',taskId,sessionId:'design'}),/正在整理/)
 await writeFile(output,'## 设计结论\n已确认 SDD')
 await store.monitorRuns()
 s=await store.read()
 assert.equal(s.tasks[0].design,'## 设计结论\n已确认 SDD')
 assert.equal(s.tasks[0].designAdoption.state,'adopted')
 await store.action({type:'design.finalize',taskId,sessionId:'design'})
 await store.action({type:'design.save',taskId,design:'用户新编辑'})
 await writeFile(output,'## 设计结论\nAI 新版')
 await store.monitorRuns()
 s=await store.read()
 assert.equal(s.tasks[0].design,'用户新编辑')
 assert.equal(s.tasks[0].designAdoption.state,'needs_review')
 assert.equal(s.tasks[0].designProposal.markdown,'## 设计结论\nAI 新版')
})

test('checkout clones into selected parent, identifies remote and preserves existing directories',async t=>{
  const {root,repo}=await fixture(t)
  const parent=join(root,'checkout');await mkdir(parent)
  const config=join(root,'gitconfig')
  execFileSync('git',['config','--file',config,`url.${repo}.insteadOf`,'https://github.com/checkout-test/repo.git'])
  const previous=process.env.GIT_CONFIG_GLOBAL
  process.env.GIT_CONFIG_GLOBAL=config
  t.after(()=>{if(previous===undefined)delete process.env.GIT_CONFIG_GLOBAL;else process.env.GIT_CONFIG_GLOBAL=previous})
  const result=await checkoutRepository(parent,'https://github.com/checkout-test/repo.git')
  assert.equal(result.repo,await realpath(join(parent,'repo')))
  assert.equal(result.remoteName,'origin')
  assert.equal(execFileSync('git',['-C',result.repo,'config','remote.origin.url'],{encoding:'utf8'}).trim(),'https://github.com/checkout-test/repo.git')
  await assert.rejects(checkoutRepository(parent,'https://github.com/checkout-test/repo.git'),/已存在/)
  assert.equal((await readFile(join(result.repo,'.git','HEAD'),'utf8')).startsWith('ref:'),true)
  await assert.rejects(checkoutRepository(repo,'https://github.com/checkout-test/other'),/已在 Git 仓库/)
  await assert.rejects(checkoutRepository(parent,'https://github.com/checkout-test/..'),/有效/)
  execFileSync('git',['config','--file',config,`url.${join(root,'missing-source')}.insteadOf`,'https://github.com/checkout-test/failed.git'])
  await assert.rejects(checkoutRepository(parent,'https://github.com/checkout-test/failed.git'),/Checkout 失败/)
  await assert.rejects(lstat(join(parent,'failed')),error=>error.code==='ENOENT')
  await assert.rejects(checkoutRepository(parent,'https://evil.example/owner/repo'),/有效/)
  await assert.rejects(checkoutRepository(parent,'https://github.com/checkout-test/repo.git/extra'),/有效/)
})

test('worktree names stay short and unique with a bounded absolute path',()=>{
  const task={title:'将企业插件市场入口移到官方插件市场并优化所有界面'.repeat(5),id:'abcd1234-rest'}
  const path=taskWorktreePath('/code/repo',task)
  assert.equal(basename(path),'将企业插件市场入口移到官-abcd1234')
  assert.ok(basename(path).length<=21)
  assert.notEqual(path,taskWorktreePath('/code/repo',{...task,id:'efgh5678-rest'}))
  assert.equal(basename(taskWorktreePath('/code/repo',{...task,title:'CON:<>/\\?*'})),'CON-abcd1234')
  const deep='/'+ 'a'.repeat(150)+'/repo'
  assert.ok(taskWorktreePath(deep,task).length<=180)
  assert.throws(()=>taskWorktreePath('/'+ 'a'.repeat(180)+'/repo',task),/父目录路径过长/)
})

test('failed design dispatch retries the same session only after proving it received no message',async t=>{
 const {store,projectId}=await fixture(t)
 let calls=0
 store.executor={validateDiscussion:async()=>{},discuss:async()=>{calls++;if(calls===1)throw Error('attachment failure');return {watch:{messageId:'design-message',startSeq:0}}}}
 let state=await store.action({type:'task.create',projectId,title:'设计重试',version:'v1'})
 const taskId=state.tasks[0].id
 await store.action({type:'design.prepare',taskId})
 await assert.rejects(store.action({type:'session.design',taskId,sessionId:'design-session'}),/attachment failure/)
 assert.equal((await store.read()).tasks[0].sessions[0].state,'failed')
 store.executor.canRetryDiscussion=async()=>false
 await assert.rejects(store.action({type:'session.design',taskId,sessionId:'design-session'}),/发送状态待核对/)
 assert.equal(calls,1)
 store.executor.canRetryDiscussion=async()=>true
 state=await store.action({type:'session.design',taskId,sessionId:'design-session'})
 assert.equal(state.tasks[0].sessions.length,1)
 assert.equal(state.tasks[0].sessions[0].state,'submitted')
 await store.action({type:'session.design',taskId,sessionId:'design-session'})
 assert.equal(calls,2)
})

test('design confirmation resumes the original session and retries the same answer after a transient failure',async t=>{
  const {store,projectId,repo}=await fixture(t)
  const state=await store.action({type:'task.create',projectId,title:'设计续聊',version:'v1'})
  const task=state.tasks[0]
  task.environment={path:repo}
  task.stage='设计中'
  task.sessions=[{id:'design-session',phase:'设计',cwd:repo,artifactName:'draft.md'}]
  await store.save(state)
  const received=[]
  let retryAt=Date.now()+60000
  store.executor={
    resumeDiscussion:async ({sessionId,answer})=>{
      received.push({sessionId,answer})
      return {watch:{messageId:'answer-'+received.length,startSeq:1,retries:0}}
    },
    observeDiscussion:async()=>({phase:'retrying',retryAt,code:'TIMEOUT'}),
  }
  const pending=await store.action({type:'checkpoint.create',taskId:task.id,question:'保留旧入口？',resume:'更新方案'})
  const checkpointId=pending.tasks[0].checkpoint.id
  const resolved=await store.action({type:'checkpoint.resolve',taskId:task.id,checkpointId,answer:'移除旧入口'})
  assert.equal(resolved.tasks[0].designWatch.phase,'queued')
  assert.equal(resolved.tasks[0].sessions[0].watch.messageId,'answer-1')
  await store.monitorRuns()
  assert.equal((await store.read()).tasks[0].designWatch.phase,'retrying')
  retryAt=0
  await store.monitorRuns()
  assert.deepEqual(received,Array(2).fill({sessionId:'design-session',answer:'移除旧入口'}))
  assert.equal((await store.read()).tasks[0].sessions[0].watch.retries,1)
})
