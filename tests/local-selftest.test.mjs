import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {LocalSelftest} from '../dsh/local-selftest.mjs'
import {proxyEnvironment} from '../dsh/local-proxy.mjs'
import {projectNodeEnvironment} from '../dsh/local-node.mjs'

test('local npm selftest starts a task script, reports its address, rejects duplicates and stops its process tree',async t=>{
 const root=await mkdtemp(join(tmpdir(),'local-npm-test-'))
 const runner=new LocalSelftest()
 t.after(async()=>{await runner.dispose();await rm(root,{recursive:true,force:true})})
 await writeFile(join(root,'package.json'),JSON.stringify({scripts:{dev:'node server.cjs',fail:'node -e "process.exit(3)"'}}))
 await writeFile(join(root,'server.cjs'),"const http=require('node:http');const s=http.createServer((q,r)=>r.end('ok'));s.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+s.address().port));")
 const task={environment:{path:root}},project={repo:'/unused'}
 const run=(operation,script)=>runner.run(task,project,{operation,script})
 assert.equal((await run('local.inspect')).scripts.length,2)
 await assert.rejects(run('local.start','missing'),/请选择/)
 await run('local.start','dev')
 await assert.rejects(run('local.start','dev'),/已有/)
 let status
 for(let i=0;i<60;i++){status=await run('local.status');if(status.phase==='ready')break;await delay(100)}
 assert.ok(status.url)
 assert.equal(status.phase,'ready')
 assert.equal(await (await fetch(status.url)).text(),'ok')
 const oldUrl=status.url,oldStarted=status.startedAt
 const restarting=run('local.restart','dev')
 await delay(50)
 await assert.rejects(run('local.restart','dev'),/正在启动或重新部署/)
 await restarting
 for(let i=0;i<60;i++){status=await run('local.status');if(status.phase==='ready')break;await delay(100)}
 assert.equal(status.phase,'ready')
 assert.ok(status.startedAt>oldStarted)
 assert.equal(await (await fetch(status.url)).text(),'ok')
 if(oldUrl!==status.url)await assert.rejects(fetch(oldUrl))
 await run('local.stop')
 for(let i=0;i<60;i++){status=await run('local.status');if(status.state==='stopped')break;await delay(100)}
 assert.equal(status.state,'stopped')
 await assert.rejects(fetch(status.url))
 await run('local.start','fail')
 for(let i=0;i<60;i++){status=await run('local.status');if(status.state==='failed')break;await delay(100)}
 assert.equal(status.state,'failed')
 assert.ok(status.logs.includes('fail'))
})

test('an alive process is not ready until the advertised address responds; failed logs survive reload',async t=>{
 const root=await mkdtemp(join(tmpdir(),'local-progress-'))
 const state=join(root,'state'),runner=new LocalSelftest({root:state})
 t.after(async()=>{await await runner.dispose();await rm(root,{recursive:true,force:true})})
 await writeFile(join(root,'package.json'),JSON.stringify({scripts:{dev:'node server.cjs'}}))
 await writeFile(join(root,'server.cjs'),"console.log('http://127.0.0.1:1');console.log('> app@1.0.0 prepare');setTimeout(()=>{console.error('Error: dependency download timed out');process.exit(7)},150);")
 const task={environment:{path:root}},project={repo:root}
 await runner.run(task,project,{operation:'local.start',script:'dev'})
 let failed
 for(let i=0;i<30;i++){
  const current=await runner.run(task,project,{operation:'local.status'})
  assert.notEqual(current.phase,'ready')
  if(current.state==='failed'){failed=current;break}
  await delay(100)
 }
 assert.equal(failed.exitCode,7)
 assert.match(failed.error,/dependency download timed out/)
 assert.ok(failed.startedAt)
 await runner.writes
 const restored=await new LocalSelftest({root:state}).run(task,project,{operation:'local.inspect'})
 assert.equal(restored.state,'failed')
 assert.match(restored.logs,/dependency download timed out/)
})
test('system proxy inheritance is child-local and never replaces explicit proxy settings',()=>{
 const source='HTTPSEnable : 1\nHTTPSProxy : 127.0.0.1\nHTTPSPort : 7890\nHTTPEnable : 1\nHTTPProxy : 127.0.0.1\nHTTPPort : 7890'
 const original={PATH:'/bin'}
 const result=proxyEnvironment(source,original)
 assert.equal(result.HTTPS_PROXY,'http://127.0.0.1:7890')
 assert.equal(result.NODE_USE_ENV_PROXY,'1')
 assert.match(result.NO_PROXY,/localhost/)
 assert.equal(original.HTTPS_PROXY,undefined)
 assert.equal(proxyEnvironment(source,{HTTPS_PROXY:'http://custom:8080'}).HTTPS_PROXY,'http://custom:8080')
 assert.equal(proxyEnvironment('HTTPSEnable : 0\nHTTPSProxy : host\nHTTPSPort : 7890',{}).HTTPS_PROXY,undefined)
})

test('project startup uses genuine Node without leaking Electron-as-Node into desktop children',async()=>{
 const original={...process.env,ELECTRON_RUN_AS_NODE:'1'}
 const runtime=await projectNodeEnvironment(original)
 assert.ok(runtime.node)
 assert.equal(runtime.env.ELECTRON_RUN_AS_NODE,undefined)
 assert.equal(original.ELECTRON_RUN_AS_NODE,'1')
})

test('desktop readiness uses renderer completion evidence even without a browser URL',async t=>{
 const root=await mkdtemp(join(tmpdir(),'desktop-ready-')),runner=new LocalSelftest()
 t.after(async()=>{await await runner.dispose();await rm(root,{recursive:true,force:true})})
 await writeFile(join(root,'package.json'),JSON.stringify({devDependencies:{electron:'test'},scripts:{dev:'node desktop.cjs'}}))
 await writeFile(join(root,'desktop.cjs'),"console.log('[desktop] renderer recovery: load-completed reload=0');setInterval(()=>{},1000)")
 const task={environment:{path:root}},project={repo:root}
 await runner.run(task,project,{operation:'local.start',script:'dev'})
 let status
 for(let i=0;i<30;i++){status=await runner.run(task,project,{operation:'local.status'});if(status.phase==='ready')break;await delay(100)}
 assert.equal(status.kind,'desktop');assert.equal(status.readiness,'window-log');assert.equal(status.phase,'ready');assert.equal(status.url,'')
})
