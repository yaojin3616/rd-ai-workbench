import { spawn } from 'node:child_process'
import { readFile, realpath, mkdir, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {projectNodeEnvironment} from './local-node.mjs'
import {localRuntimeEnvironment} from './local-proxy.mjs'
const live=record=>['running','stopping'].includes(record?.state)
export class LocalSelftest {
  constructor({root}={}){this.root=root;this.processes=new Map();this.writes=Promise.resolve();this.stops=new Set();this.operations=new Map()}
  public(record,cwd,scripts){return {cwd,scripts,script:record?.script||'',state:record?.state||'stopped',phase:record?.phase||'idle',kind:record?.kind||'web',readiness:record?.readiness||'',step:record?.step||'',logs:record?.logs||'',url:record?.url||'',exitCode:record?.exitCode??null,error:record?.error||'',healthError:record?.healthError||'',startedAt:record?.startedAt,endedAt:record?.endedAt,lastOutputAt:record?.lastOutputAt,elapsedSeconds:record?.startedAt?Math.floor(((record.endedAt||Date.now())-record.startedAt)/1000):0,proxy:record?.proxy||false,node:record?.node||''}}
  file(cwd){return join(this.root,'local-selftest',createHash('sha256').update(cwd).digest('hex')+'.json')}
  persist(record,cwd,force=false){
    if(!this.root)return
    if(!force){if(record.persistenceTimer)return;record.persistenceTimer=setTimeout(()=>{record.persistenceTimer=null;this.persist(record,cwd,true)},200);record.persistenceTimer.unref();return}
    if(record.persistenceTimer){clearTimeout(record.persistenceTimer);record.persistenceTimer=null}
    const snapshot=this.public(record,cwd)
    this.writes=this.writes.catch(()=>{}).then(async()=>{
      await mkdir(join(this.root,'local-selftest'),{recursive:true,mode:0o700})
      const file=this.file(cwd),temp=file+'.'+randomUUID()+'.tmp'
      await writeFile(temp,JSON.stringify(snapshot),{mode:0o600});await rename(temp,file)
    }).catch(()=>{})
  }
  async run(task,project,action){
    if(!['local.start','local.restart','local.stop'].includes(action.operation))return this.execute(task,project,action)
    const cwd=await realpath(task.environment?.path||project.repo)
    if(this.operations.has(cwd))throw Error('当前目录正在启动或重新部署，请稍候')
    const operation=this.execute(task,project,action)
    this.operations.set(cwd,operation)
    try{return await operation}finally{this.operations.delete(cwd)}
  }
  async execute(task,project,action){
    const cwd=await realpath(task.environment?.path||project.repo)
    const manifest=JSON.parse(await readFile(join(cwd,'package.json'),'utf8').catch(()=>{throw Error('当前任务目录没有 package.json')}))
    const scripts=Object.entries(manifest.scripts||{}).filter(([,command])=>typeof command==='string').map(([name,command])=>({name,command}))
    let saved=this.processes.get(cwd)
    if(!saved&&this.root){
      try{saved=JSON.parse(await readFile(this.file(cwd),'utf8'));if(live(saved)){saved.state='stopped';saved.phase='interrupted';saved.error='上次启动被 DSH 重启中断，请重新启动';saved.endedAt=Date.now()}this.processes.set(cwd,saved)}catch(error){if(error.code!=='ENOENT')throw error}
    }
    const snapshot=()=>this.public(saved,cwd,scripts)
    if(action.operation==='local.inspect'||action.operation==='local.status'){
      if(saved?.state==='running'&&saved.url&&Date.now()-(saved.probedAt||0)>2000){
        saved.probedAt=Date.now()
        try{const response=await fetch(saved.url,{signal:AbortSignal.timeout(1200),redirect:'manual'});await response.body?.cancel();if(response.status<400||[401,403].includes(response.status)){saved.phase='ready';saved.readiness='http';saved.healthError=''}else{saved.phase='unhealthy';saved.healthError='服务响应 HTTP '+response.status}}
        catch{if(saved.phase==='ready')saved.phase='unhealthy';saved.healthError='已检测到地址，等待服务响应'}
        this.persist(saved,cwd)
      }
      return snapshot()
    }
    if(action.operation==='local.stop'){
      if(saved?.state==='running'){saved.state='stopping';saved.phase='stopping';this.terminate(saved);this.persist(saved,cwd)}
      return snapshot()
    }
    if(!['local.start','local.restart'].includes(action.operation))throw Error('未知本机自测操作')
    if(action.operation==='local.restart'){
      const script=String(action.script||'')
      if(!scripts.some(s=>s.name===script))throw Error('请选择 package.json 中已有的 npm script')
      if(live(saved)){saved.state='stopping';saved.phase='stopping';this.persist(saved,cwd);await this.terminate(saved)}
    }
    if(live(saved)){
      if(action.reuseExisting&&saved.state==='running'&&saved.script===action.script&&JSON.stringify(saved.environment||{})===JSON.stringify(action.environment||{}))return snapshot()
      throw Error('当前目录已有自测进程，请先停止')
    }
    const script=String(action.script||'')
    if(!/^[\w][\w:-]*$/.test(script)||!scripts.some(s=>s.name===script))throw Error('请选择 package.json 中已有的 npm script')
    const runtime=await projectNodeEnvironment(await localRuntimeEnvironment({...process.env,...action.environment,FORCE_COLOR:'0'}))
    const environment=runtime.env
    if((manifest.devDependencies?.electron||manifest.dependencies?.electron)&&(environment.HTTPS_PROXY||environment.https_proxy||environment.HTTP_PROXY||environment.http_proxy)){environment.ELECTRON_GET_USE_PROXY??='1';environment.GLOBAL_AGENT_HTTP_PROXY??=environment.HTTP_PROXY||environment.HTTPS_PROXY||environment.https_proxy;environment.GLOBAL_AGENT_HTTPS_PROXY??=environment.HTTPS_PROXY||environment.https_proxy||environment.HTTP_PROXY}
    if(!runtime.node&&(manifest.devDependencies?.electron||manifest.dependencies?.electron))throw Error('桌面项目自测需要独立的 Node.js，请安装 Node.js 后重试，不能使用 DSH 的 Electron-as-Node 包装器启动另一桌面进程')
    try{const host=new URL(project.selftest?.backendUrl).hostname;if(/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host))environment.NO_PROXY=[environment.NO_PROXY,host].filter(Boolean).join(',')}catch{}
    saved={script,kind:manifest.devDependencies?.electron||manifest.dependencies?.electron?'desktop':'web',state:'running',phase:'starting',step:script,logs:'',url:'',exitCode:null,startedAt:Date.now(),environment:action.environment||{},proxy:!!(environment.HTTPS_PROXY||environment.https_proxy),node:runtime.node}
    const record=saved
    this.processes.set(cwd,record)
    const append=chunk=>{
      const text=chunk.toString().replace(/\x1b\[[0-9;]*m/g,'')
      record.logs=(record.logs+text).slice(-32000);record.lastOutputAt=Date.now()
      for(const line of record.logs.split(/\r?\n/)){
        const match=/^>\s+[^\s]+@[^\s]+\s+([\w:-]+)\s*$/.exec(line)
        if(match){record.step=match[1];if(record.phase!=='ready')record.phase=match[1]===script?'starting':'preparing'}
      }
      if(/vite.*building|built in|start electron app/i.test(text)&&record.phase!=='ready'){record.phase='starting';record.step='编译并启动应用'}
      if(record.kind==='desktop'){
        const markers=[...record.logs.matchAll(/renderer[^\r\n]*(load-completed|load-failed|load-started)/gi)]
        const marker=markers.at(-1)?.[1]
        if(marker==='load-completed'){record.phase='ready';record.readiness='window-log';record.step='桌面窗口已加载';record.healthError=''}
        else if(marker==='load-failed'){record.phase='unhealthy';record.healthError='桌面窗口加载失败，请查看运行日志'}
      }
      for(const match of record.logs.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d+(?:\/[^\s]*)?/g)){
        try{const url=new URL(match[0]);if(url.hostname==='0.0.0.0')url.hostname='127.0.0.1';record.url=url.href}catch{}
      }
      this.persist(record,cwd)
    }
    append('$ npm run '+script+'\n'+(record.node?'Node.js: '+record.node+'\n':'')+(record.proxy?'已为自测子进程继承代理；本机回环地址直连\n':''))
    const child=spawn(process.platform==='win32'?'npm.cmd':'npm',['run',script],{cwd,detached:process.platform!=='win32',shell:process.platform==='win32',windowsHide:true,env:environment,stdio:['ignore','pipe','pipe']})
    record.child=child
    child.stdout.on('data',append);child.stderr.on('data',append)
    child.once('exit',(code,signal)=>{
      const stopped=code===0||signal==='SIGTERM'||record.state==='stopping'
      record.state=stopped?(record.stoppingUntil>Date.now()?'stopping':'stopped'):'failed';record.phase=record.state;record.exitCode=code;record.endedAt=Date.now()
      if(!stopped)record.error=record.logs.split(/\r?\n/).filter(line=>/Error|ERR_|failed|ENOENT|超时|失败/i.test(line)&&!/^\s*(?:throw|at)\b/.test(line)).slice(-3).join('\n').slice(-900)||'启动脚本退出，退出码 '+code
      append('\n'+(stopped?'自测进程已结束':'启动失败，退出码 '+code)+'\n');this.persist(record,cwd,true)
    })
    child.once('error',error=>{record.state='failed';record.phase='failed';record.error=error.message;record.endedAt=Date.now();append(error.message)})
    await new Promise((ok,fail)=>{child.once('spawn',ok);child.once('error',()=>fail(Error('无法启动 npm，请检查本机 Node.js 环境')))})
    this.persist(record,cwd,true)
    return snapshot()
  }
  terminate(record){
    if(record.stopPromise)return record.stopPromise
    if(!record.child?.pid)return Promise.resolve()
    const done=new Promise((resolve,reject)=>{
      const finish=()=>{
        if(record.state==='stopping'){record.state='stopped';record.phase='stopped';for(const [cwd,item] of this.processes)if(item===record)this.persist(record,cwd,true)}
        resolve()
      }
      if(process.platform==='win32'){
        const killer=spawn('taskkill',['/pid',String(record.child.pid),'/T','/F'],{windowsHide:true})
        killer.once('error',reject);killer.once('exit',code=>code===0||code===128?finish():reject(Error('停止自测进程失败，请重试')))
      }else{
        try{process.kill(-record.child.pid,'SIGTERM')}catch{}
        record.stoppingUntil=Date.now()+3000
        setTimeout(()=>{try{process.kill(-record.child.pid,'SIGKILL')}catch{}finish()},3000)
      }
    })
    record.stopPromise=done
    this.stops.add(done);done.then(()=>this.stops.delete(done),()=>this.stops.delete(done))
    return done
  }
  async dispose(){for(const [cwd,record] of this.processes)if(live(record)){record.state='stopping';record.phase='interrupted';record.error='DSH 已退出，自测进程已停止，请重新启动';this.terminate(record);this.persist(record,cwd,true)}await Promise.all([...this.stops]);await this.writes}
}
