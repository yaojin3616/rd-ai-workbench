import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {versionKey,normalizeVersions,versionConflict} from '../dsh/versions.mjs'
import {Workbench} from '../dsh/workbench.mjs'

test('stable version keys drop release notes, preserve custom and ambiguous labels',()=>{
 for(const label of ['BS 1.4.0 12.3开发完成，12.4提测','V1.4.0','1.4.0（延期）'])assert.equal(versionKey(label),'1.4.0')
 assert.equal(versionKey('v1.4.0-rc.2'),'1.4.0-rc.2')
 assert.equal(versionKey('共同版本 1'),'共同版本 1')
 assert.equal(versionKey('1.4.0 / 1.5.0'),'1.4.0 / 1.5.0')
 const state=normalizeVersions({projects:[{versions:[{name:'V1.4.0'},{name:'BS 1.4.0 12.3提测'}]}],tasks:[{version:'BS 1.4.0 12.3提测',source:{},environment:{version:'V1.4.0'}}]})
 assert.equal(state.projects[0].versions.length,1)
 assert.deepEqual(state.tasks[0].source.versionLabels,['BS 1.4.0 12.3提测'])
 assert.equal(state.tasks[0].versionConflict,undefined)
 assert.equal(versionConflict({versions:['1.5.0'],environment:{version:'1.4.0'},run:{state:'submitted'}}).locked,true)
})
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'version-align-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const repo=join(root,'repo');await mkdir(repo)
 const git=(cwd,...args)=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
 git(repo,'init','-b','main');git(repo,'config','user.name','Test');git(repo,'config','user.email','test@example.com');git(repo,'commit','--allow-empty','-m','initial')
 const store=new Workbench(join(root,'state'),{executor:{discuss:async()=>{},validateDesignIdle:async()=>{}}})
 let state=await store.action({type:'project.save',name:'项目',repo})
 state=await store.action({type:'task.create',projectId:state.projects[0].id,title:'迁移版本',version:'1.4.0'})
 const id=state.tasks[0].id
 state=await store.action({type:'design.prepare',taskId:id})
 return {root,repo,store,id,git,path:state.tasks[0].environment.path}
}
async function move(store){const state=await store.read();state.tasks[0].versions=['BS 1.5.0 12.5提测'];state.tasks[0].version=state.tasks[0].versions[0];await store.save(state)}

test('unsubmitted design moves to new base in the same worktree without dropping design commits',async t=>{
 const {store,id,path,repo,git}=await fixture(t)
 let state=await store.action({type:'design.save',taskId:id,design:'## 设计结论\n保留结论'})
 state=await store.action({type:'design.archive',taskId:id})
 const archive=state.tasks[0].archive.path
 git(path,'add','docs');git(path,'commit','-m','docs: design')
 await writeFile(join(repo,'new-release.txt'),'new release')
 git(repo,'add','.');git(repo,'commit','-m','next release')
 const target=git(repo,'rev-parse','HEAD')
 await move(store)
 state=await store.action({type:'task.version.align',taskId:id})
 assert.equal(state.tasks[0].environment.path,path)
 assert.equal(state.tasks[0].environment.base,target)
 assert.equal(state.tasks[0].environment.version,'1.5.0')
 assert.equal(state.tasks[0].design,'## 设计结论\n保留结论')
 assert.equal(state.tasks[0].archive,undefined)
 assert.match(await readFile(archive,'utf8'),/保留结论/)
 assert.equal(await readFile(join(path,'new-release.txt'),'utf8'),'new release')
 assert.equal(git(path,'status','--porcelain'),'')
 assert.equal(state.tasks[0].versionConflict,undefined)
})

test('uncommitted code and business commits prevent automatic migration without losing work',async t=>{
 const {store,id,path,git}=await fixture(t)
 await move(store)
 await writeFile(join(path,'business.txt'),'keep me')
 await assert.rejects(store.action({type:'task.version.align',taskId:id}),/未提交改动/)
 assert.equal(await readFile(join(path,'business.txt'),'utf8'),'keep me')
 git(path,'add','.');git(path,'commit','-m','business work')
 const head=git(path,'rev-parse','HEAD')
 await assert.rejects(store.action({type:'task.version.align',taskId:id}),/业务代码提交/)
 assert.equal(git(path,'rev-parse','HEAD'),head)
 assert.equal((await store.read()).tasks[0].environment.version,'1.4.0')
})

test('submitted runs and PRs remain bound and cannot be resumed onto a moved version',async t=>{
 const {store,id}=await fixture(t)
 await move(store)
 const state=await store.read()
 state.tasks[0].run={id:'r',state:'submitted',sessionId:'s',draftPR:'https://github.com/example/repo/pull/1',watch:{phase:'attention'}}
 await store.save(state)
 await assert.rejects(store.action({type:'task.version.align',taskId:id}),/已提交开发/)
 await assert.rejects(store.action({type:'task.resume',taskId:id}),/目标不一致/)
 let resumed=0
 store.executor.observeRun=async()=>{resumed++;return {phase:'finished'}}
 await store.monitorRuns()
 assert.equal(resumed,0)
 assert.match((await store.read()).tasks[0].run.watch.detail,/版本已变更/)
})

test('prepared runs keep their session but require a fresh archive before dispatch after migration',async t=>{
 const {store,id}=await fixture(t)
 let state=await store.action({type:'task.prepare',taskId:id})
 const runId=state.tasks[0].run.id
 state.tasks[0].run.sessionId='same-session';await store.save(state)
 await move(store)
 state=await store.action({type:'task.version.align',taskId:id})
 assert.equal(state.tasks[0].run.sessionId,'same-session')
 assert.equal(state.tasks[0].run.needsPrepare,true)
 await assert.rejects(store.action({type:'task.dispatch',taskId:id,runId,sessionId:'same-session'}),/重新准备/)
 state=await store.action({type:'task.prepare',taskId:id})
 assert.equal(state.tasks[0].run.id,runId)
 assert.equal(state.tasks[0].run.version,'1.5.0')
 assert.equal(state.tasks[0].run.needsPrepare,undefined)
})
