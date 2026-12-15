import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { isIPv4 } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readFile, writeFile, mkdtemp, open, rm, realpath, rename, lstat } from 'node:fs/promises'
import { pinyin } from 'pinyin-pro'
import { LocalSelftest } from './local-selftest.mjs'

const exec = promisify(execFile)
const slug = value => typeof value==='string' && /^[a-zA-Z0-9][\w.-]{0,63}$/.test(value)
const b64 = text => Buffer.from(text).toString('base64')
const script = new URL('./selftest-host.py',import.meta.url)

export function deploymentUser(identity) {
  if(!identity?.openId || !identity.name) return ''
  const name=pinyin(identity.name,{toneType:'none',type:'array',nonZh:'consecutive'}).join('').replace(/\s+/g,'').toLowerCase()
  return slug(name)&&name!=='base'?name:''
}

export function serverSettings(input, identity) {
  const host = String(input.host || '192.168.106.118').trim()
  const user=deploymentUser(identity)
  if (!isIPv4(host) || !slug(input.login)) throw Error('请填写服务器 IPv4 和 SSH 用户名')
  if(!user)throw Error('请先完成飞书授权，获取部署用户名')
  return {host,login:input.login,user}
}

export function githubProjectName(github) {
  const match=/^https:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/?$/i.exec(github||'')
  const name=match?.[1].replace(/\.git$/i,'')
  if(!slug(name))throw Error('请先绑定有效的 GitHub 仓库')
  return name
}

export function projectSettings(input, github) {
  const project=githubProjectName(github)
  const compose = String(input.compose || 'compose.selftest.yml').trim()
  if (!compose.split('/').every(slug) || !/\.ya?ml$/i.test(compose)) throw Error('Compose 文件须为仓库内的相对 YAML 路径')
  const health = String(input.health || '/health').trim()
  if (!/^\/(?!\/)[a-zA-Z0-9_./?=&%-]*$/.test(health)) throw Error('健康检查须为 HTTP 路径')
  const envName = String(input.envName || '').trim(), frontend = String(input.frontend || '').trim()
  if ((envName || frontend) && (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName) || !/^[\w][\w:-]*$/.test(frontend))) throw Error('本机前端需要环境变量名和 npm script 名称')
  const backendUrl=String(input.backendUrl||'').trim()
  if(backendUrl){
    let url
    try{url=new URL(backendUrl)}catch{throw Error('已有后端地址无效')}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('已有后端须为不含凭据和查询参数的 HTTP(S) 地址')
  }
  const sharedNetwork=String(input.sharedNetwork||'').trim()
  if(sharedNetwork&&!slug(sharedNetwork))throw Error('共享 Docker 网络名称无效')
  const appServices=String(input.appServices||'backend frontend').split(/[\s,]+/).filter(Boolean)
  if(!appServices.length||appServices.some(name=>!slug(name)))throw Error('请填写当前仓库的 Compose 服务名称')
  return {project,compose,health,frontend,envName,backendUrl,sharedNetwork,appServices,auto:input.auto===true}
}

const account = s => s.login+'@'+s.host
const service = 'DSH personal workbench selftest'
export async function savePassword(settings,password) {
  if (!password) return
  if (process.platform!=='darwin') throw Error('当前平台请使用 SSH 密钥认证')
  // Pass hex on stdin; the password never enters argv, environment, logs or project state.
  await new Promise((ok,fail)=>{
    const proc=spawn('/usr/bin/security',['-i'],{stdio:['pipe','ignore','pipe']})
    let stderr=''
    proc.stderr.on('data',chunk=>{stderr+=chunk})
    proc.stdin.on('error',()=>{})
    proc.once('error',fail)
    proc.once('close',code=>code===0&&!/SecKeychain|error/i.test(stderr)?ok():fail(Error('写入系统钥匙串失败')))
    proc.stdin.end('add-generic-password -U -s "'+service+'" -a '+account(settings)+' -X '+Buffer.from(password).toString('hex')+'\n')
  })
}

async function remote(settings, request, dir, archive) {
  const helper=join(dir,'askpass')
  await writeFile(helper,'#!/bin/sh\nexec /usr/bin/security find-generic-password -w -s "DSH personal workbench selftest" -a "$SELFTEST_ACCOUNT"\n',{mode:0o700})
  const body=await readFile(script)
  const command='python3 -c "import base64;exec(base64.b64decode(\''+body.toString('base64')+'\'))" '+b64(JSON.stringify(request))
  const args=['-T','-o','StrictHostKeyChecking=accept-new','-o','ConnectTimeout=8','-o','NumberOfPasswordPrompts=1',
    '-o','ClearAllForwardings=yes','-o','ForwardAgent=no','--',account(settings),command]
  const file=archive && await open(archive,'r')
  try {
    return await new Promise((ok,fail)=>{
      const proc=spawn('ssh',args,{stdio:[file?file.fd:'ignore','pipe','pipe'],timeout:900000,
        env:{...process.env,SSH_ASKPASS:helper,SSH_ASKPASS_REQUIRE:'force',DISPLAY:':0',SELFTEST_ACCOUNT:account(settings)}})
      let out='',err=''
      proc.stdout.on('data',s=>{out=(out+s).slice(-150000)})
      proc.stderr.on('data',s=>{err=(err+s).slice(-4000)})
      proc.once('error',fail)
      proc.once('close',code=>{
        if(code!==0)return fail(Error(err.trim() || 'SSH 部署连接中断，请刷新服务器状态'))
        try{ok(JSON.parse(out))}catch{fail(Error('服务器响应无效'))}
      })
    })
  } finally {await file?.close()}
}

export class Selftest {
  constructor(store){this.store=store;this.jobs=new Map();this.frontends=new Map();this.local=new LocalSelftest({root:store.root})}
  async run(action) {
    const state=await this.store.read()
    const task=state.tasks.find(t=>t.id===action.taskId)
    const project=state.projects.find(p=>p.id===task?.projectId)
    if(action.operation==='plan'){
      if(!task||!project)throw Error('任务不存在')
      let local
      try{local=await this.local.run(task,project,{operation:'local.inspect'})}
      catch(error){local={scripts:[],state:'stopped',logs:'',url:'',error:error.message}}
      const preferred=local.script||project.selftest?.frontend||
        ['dev','start','preview'].find(name=>local.scripts.some(s=>s.name===name))||''
      return {local,script:preferred,mode:project.selftest?.server?(project.selftest.frontend?'full':'server'):'local'}
    }
    if(action.operation?.startsWith('local.')){
      if(!task||!project)throw Error('任务不存在')
      if(['local.start','local.restart'].includes(action.operation)&&project.selftest?.backendUrl&&project.selftest.envName){
        const config=projectSettings(project.selftest,project.github)
        action={...action,environment:{[config.envName]:config.backendUrl}}
      }
      return this.local.run(task,project,action)
    }
    if(!task || !project?.selftest?.server)throw Error('请先在项目设置中配置自测环境')
    const config=projectSettings(project.selftest,project.github), server=serverSettings(project.selftest.server,state.feishu)
    const key=[server.host,config.project,server.user].join('/')
    const op=action.operation
    if(!['status','logs','deploy','rollback','frontend','stopFrontend'].includes(op))throw Error('未知自测操作')
    if(op==='stopFrontend'){this.stop(key);return {}}
    if(this.jobs.has(key))throw Error('该环境正在执行部署操作')
    this.jobs.set(key,true)
    let dir
    try {
      dir=await mkdtemp(join(tmpdir(),'dsh-selftest-'))
      const request={project:config.project,user:server.user,task:task.id,title:task.title,compose:config.compose,
        health:config.health,appServices:config.appServices,operation:op==='frontend'?'status':op,expected:action.expected}
      let archive, cwd
      if(op==='deploy'||op==='frontend'){
        if(!task.environment?.path)throw Error('请先创建任务开发环境')
        cwd=await realpath(task.environment.path)
        const git=async(...args)=>(await exec('git',['-C',cwd,...args])).stdout.trim()
        if(await git('rev-parse','--show-toplevel')!==cwd || await git('branch','--show-current')!==task.environment.branch)throw Error('任务 worktree 或分支已变化')
        request.sha=await git('rev-parse','HEAD')
        if(action.sha && action.sha!==request.sha)throw Error('任务提交已变化，请重新提交自测请求')
        if(op==='deploy'){
          archive=join(dir,'code.tar.gz')
          await git('cat-file','-e',request.sha+':'+config.compose).catch(()=>{throw Error('当前提交缺少 '+config.compose)})
          await git('archive','--format=tar.gz','-o',archive,request.sha)
        }
      }
      const result=await remote(server,request,dir,archive)
      const url=result.port?'http://'+server.host+':'+result.port:''
      if(op==='frontend'){
        if(result.pending || result.healthStatus!=='正常' || result.current?.task!==task.id || result.current?.sha!==request.sha)throw Error('请先部署当前任务的提交并确认服务健康')
        if(!config.frontend)throw Error('请在项目设置里填写前端 npm script 和环境变量名')
        this.stop(key)
        const child=spawn('npm',['run',config.frontend],{cwd,detached:true,stdio:'ignore',env:{...process.env,[config.envName]:url}})
        await new Promise((ok,fail)=>{child.once('spawn',ok);child.once('error',fail)})
        this.frontends.set(key,child)
        child.once('exit',()=>{if(this.frontends.get(key)===child)this.frontends.delete(key)})
      }
      return {...result,url,home:'/opt/selftest/'+config.project+'/'+server.user,frontendRunning:this.frontends.has(key)}
    } finally {this.jobs.delete(key);if(dir)await rm(dir,{recursive:true,force:true})}
  }
  stop(key){const child=this.frontends.get(key);if(child){try{process.kill(-child.pid,'SIGTERM')}catch{}this.frontends.delete(key)}}
  dispose(){for(const key of this.frontends.keys())this.stop(key);return this.local.dispose()}
  async poll(){
    const state=await this.store.read()
    if(!deploymentUser(state.feishu))return
    for(const task of state.tasks){
      const project=state.projects.find(p=>p.id===task.projectId)
      if(!(project?.selftest?.auto || task.selftestRequest?.state==='requested') || !project.selftest.server || !task.environment || !task.run || task.stage==='已完成')continue
      const path=resolve(task.environment.path,'.dsh-selftest-ready.json')
      try {
        const stat=await lstat(path)
        if(!stat.isFile() || stat.size>4096)continue
        const marker=JSON.parse(await readFile(path,'utf8'))
        if(marker.task!==task.id || marker.run!==task.run.id || !/^[0-9a-f]{40,64}$/.test(marker.sha))continue
        if(task.selftestRequest?.state==='requested'&&marker.request!==task.selftestRequest.id)continue
        if(this.jobs.has([project.selftest.server.host,githubProjectName(project.github),deploymentUser(state.feishu)].join('/')))continue
        await rename(path,path+'.submitted')
        await this.store.action({type:'selftest.record',taskId:task.id,message:'正在检查 base 并部署应用…',state:'deploying'})
        let message
        let result,phase
        try{
          result=await this.run({taskId:task.id,operation:'deploy',sha:marker.sha})
          if(task.selftestRequest?.frontendScript){
            await this.store.action({type:'selftest.record',taskId:task.id,message:'后端部署成功，正在启动本机前端…',state:'deploying',result})
            result.local=await this.local.run(task,project,{operation:task.selftestRequest.redeploy?'local.restart':'local.start',script:task.selftestRequest.frontendScript,reuseExisting:true,
              environment:{[task.selftestRequest.frontendEnv]:result.url}})
          }
          message=task.selftestRequest?.frontendScript?'后端已部署，本机前端已启动；访问地址请查看运行状态':'AI 自测部署完成 '+result.url
          phase='ready'
        }
        catch(error){message='AI 自测部署失败：'+error.message;phase='failed'}
        await this.store.action({type:'selftest.record',taskId:task.id,message,state:phase,result})
      } catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error}
    }
  }
}
