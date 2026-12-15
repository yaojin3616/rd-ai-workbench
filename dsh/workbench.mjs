import { syncTaskImages, taskImage } from './task-images.mjs'
import { mkdir, readFile, writeFile, rename, realpath, lstat, rm } from 'node:fs/promises'
import { resolve, join, dirname, isAbsolute, relative } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { Feishu, cellText, parseFeishuUrl } from './feishu.mjs'
import { pullRequestLinks, taskPullRequests, readDelivery, readyPullRequest, ensureDraftPullRequest, mergedTaskPullRequest } from './delivery.mjs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { serverSettings, projectSettings, savePassword, deploymentUser } from './selftest.mjs'
import {artifactDirectory,readArtifact} from './task-artifacts.mjs'
import {goalDecision} from './goal-supervisor.mjs'
import {refreshInterventions,selftestConfirmed} from './intervention.mjs'
import {versionKey,taskVersions,versionConflict,normalizeVersions} from './versions.mjs'
import {syncTargetBranch} from './branch-sync.mjs'
import {stages, stageFromFeishu, feishuStatusFor, setLocalStage, acceptFeishuStage} from './task-status.mjs'
export {stages}
const exec = promisify(execFile)
const git = async (cwd, ...args) => (await exec('git', ['-C', cwd, ...args], { timeout: 30000, maxBuffer: 1048576 })).stdout.trim()
async function ignoreRuntimeArtifacts(cwd){
  const path=await git(cwd,'rev-parse','--path-format=absolute','--git-path','info/exclude')
  await mkdir(dirname(path),{recursive:true})
  const current=await readFile(path,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;return ''})
  const additions=['/.dsh/design/','/.dsh/runs/'].filter(pattern=>!current.split('\n').includes(pattern))
  if(additions.length)await writeFile(path,current+'\n'+additions.join('\n')+'\n')
}
const required = (v, name) => { if (typeof v !== 'string' || !v.trim() || v.length > 80000) throw new Error(`${name}不能为空或过长`); return v.trim() }
const segment = v => { if (!/^[\p{L}\p{N}_.-]{1,100}$/u.test(v) || v === '.' || v === '..') throw new Error('版本只能包含文字、数字、点、横线及下划线'); return v }
const fresh = () => ({ schema: 1, projects: [], tasks: [], feishu: { status: 'paused' } })
const versionDirectory = t => /^[\p{L}\p{N}_.-]{1,100}$/u.test(t.version) && t.version !== '.' && t.version !== '..' ? segment(t.version) : (t.version.replace(/[^\p{L}\p{N}_.-]+/gu, '-').slice(0,65) || 'unversioned') + '-' + createHash('sha256').update(t.version).digest('hex').slice(0,8)
const taskDocumentDirectory = task => {
  if(task.docsDirectory)return segment(task.docsDirectory)
  let slug=''
  for(const char of (task.design?.match(/^#\s+(.+)$/m)?.[1]||task.title).normalize('NFC').replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-+|-+$/g,'')){if(slug.length+char.length>12)break;slug+=char}
  task.docsDirectory=(slug.replace(/-+$/,'')||'task')+'-'+task.id.slice(0,8)
  return task.docsDirectory
}
const documentParts = task => ['docs',versionDirectory({version:task.environment?.version||task.version}),taskDocumentDirectory(task)]
const githubRepository = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/i

async function taskBase(project, version, targetBranch) {
  const repo = await inspectRepository(project.repo)
  if (!repo.remoteName || !githubRepository.test(repo.url)) {
    if (githubRepository.test(project.github)) throw new Error('请先给本地 Git 仓库配置对应的 GitHub remote')
    const base = await git(repo.repo, 'rev-parse', '--verify', 'refs/heads/main^{commit}')
      .catch(() => git(repo.repo, 'rev-parse', 'HEAD'))
    return {base, version}
  }
  const {base, baseBranch} = await resolveVersionBranch(repo.repo, repo.remoteName, version, targetBranch)
  return {base, baseBranch, version, remote:repo.remoteName, github:repo.url}
}

export async function resolveVersionBranch(cwd, remote, version, targetBranch) {
  const listing = await git(cwd, 'ls-remote', '--heads', '--', remote)
    .catch(() => { throw new Error('无法读取 GitHub 分支，请检查网络和 Git 凭据') })
  const heads = new Map(listing.split('\n').filter(Boolean).map(line => {
    const [sha, ref] = line.split('\t')
    return [ref.slice('refs/heads/'.length),sha]
  }))
  const numbers = [...new Set(version.match(/\b\d+\.\d+\.\d+(?:-[\da-z]+(?:[.-][\da-z]+)*)?\b/gi) || [])]
  const aliases = numbers.length === 1 ? ['','v','release/','release/v'].map(prefix => prefix+numbers[0].toLowerCase()) : []
  const candidates = new Set([version.toLowerCase(), ...aliases])
  const matching = [...heads.keys()].filter(name => candidates.has(name.toLowerCase()))
  let baseBranch = targetBranch || (heads.has(version)?version:matching.length===1?matching[0]:'')
  if (!baseBranch) {
    if (matching.length > 1 || numbers.length > 1 || version === '未分配版本') {
      throw new Error(`无法为版本「${version}」确定唯一分支，请在「开发与交付」填写 GitHub 目标分支`)
    }
    baseBranch = numbers.length === 1 ? `V${numbers[0]}` : version
  }
  const ref = `refs/heads/${baseBranch}`
  await git(cwd, 'check-ref-format', ref).catch(() => {
    throw new Error(`版本「${version}」无法用作 Git 分支名，请在「开发与交付」填写 GitHub 目标分支`)
  })
  const fetchCommit = async (branch, sha) => {
    await git(cwd, 'fetch', '--no-tags', '--', remote, branch)
    await git(cwd, 'cat-file', '-e', `${sha}^{commit}`).catch(() => {throw new Error('远端分支刚刚更新，请重试')})
    return sha
  }
  let base = heads.get(baseBranch)
  if (!base) {
    const main = heads.get('main')
    if (!main) throw new Error(`远端没有 main，无法创建版本分支「${baseBranch}」`)
    await fetchCommit('refs/heads/main', main)
    // An empty expected value makes the push succeed only if the branch is still absent.
    try {
      await git(cwd, 'push', '--no-follow-tags', `--force-with-lease=${ref}:`, '--', remote, `${main}:${ref}`)
    } catch {
      const concurrent = await git(cwd, 'ls-remote', '--heads', '--', remote, ref).catch(()=>'')
      if (!concurrent) throw new Error(`无法从远端 main 创建版本分支「${baseBranch}」，请检查 GitHub 写入权限或分支规则`)
    }
    const created = await git(cwd, 'ls-remote', '--heads', '--', remote, ref)
    base = created.split('\t')[0]
    if (!base) throw new Error(`未能确认远端版本分支「${baseBranch}」，请检查 Git remote 的推送地址`)
  }
  return {base:await fetchCommit(ref, base), baseBranch}
}

export function taskWorktreePath(repo, task) {
  const root = join(dirname(repo), '.dsh-worktrees')
  // Leave room for source files under Windows' traditional 260-character limit.
  const budget = Math.min(12, 180 - root.length - 1 - 9)
  if (budget < 4) throw new Error('项目父目录路径过长，请将仓库放到更短的目录后重试（例如 C:\\code）')
  const title = task.title.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-+|-+$/g,'')
  let slug = ''
  for (const char of title) { if (slug.length + char.length > budget) break; slug += char }
  slug = slug.replace(/-+$/,'') || 'task'
  return join(root, `${slug}-${task.id.slice(0,8)}`)
}
async function createTaskEnvironment(project, task, base, suffix = '') {
  const path = taskWorktreePath(project.repo, task)
  const branch = `workbench/${task.id}${suffix}`
  await mkdir(dirname(path), {recursive:true})
  await git(project.repo, 'worktree', 'add', '-b', branch, path, base.base)
  return {...base, path, branch}
}
export async function checkoutRepository(parentPath, github) {
  if (!isAbsolute(parentPath || '')) throw new Error('请先选择本地父目录')
  const parent = await realpath(parentPath)
  if (!(await lstat(parent)).isDirectory()) throw new Error('请选择文件夹')
  const url = required(github, 'GitHub 地址')
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url)
  if (!match || ['.', '..'].includes(match[1]) || ['.', '..'].includes(match[2])) throw new Error('请填写有效的 GitHub 仓库地址')
  const nested = await git(parent, 'rev-parse', '--show-toplevel').catch(() => '')
  if (nested) throw new Error('所选目录已在 Git 仓库中，请选择仓库外的父目录')
  const destination = join(parent, match[2])
  try { await mkdir(destination) }
  catch (error) { if (error.code === 'EEXIST') throw new Error('目标目录已存在，请直接选择该仓库目录，或更换父目录'); throw error }
  try {
    await exec('git', ['clone', '--', url, destination], {
      timeout:300000, maxBuffer:1048576, env:{...process.env,GIT_TERMINAL_PROMPT:'0'},
    })
    return await inspectRepository(destination)
  } catch {
    await rm(destination, {recursive:true,force:true})
    throw new Error('Checkout 失败，请检查 GitHub 地址、网络及本机 Git 凭据后重试')
  }
}
export async function inspectRepository(path) {
  if (!isAbsolute(path || '')) throw new Error('请输入仓库绝对路径')
  const repo = await realpath(path)
  let top
  try { top = await git(repo, 'rev-parse', '--show-toplevel') }
  catch { throw new Error('该目录不是 Git 仓库，无法自动识别 GitHub 地址；请选择包含 .git 的仓库目录') }
  if (top !== repo) throw new Error('请选择 Git 仓库根目录（当前目录不是仓库根目录）')
  const names = (await git(repo, 'remote')).split('\n').filter(Boolean)
  const remoteName = names.includes('origin') ? 'origin' : names[0]
  if (!remoteName) return { repo, remoteName:'', remoteUrl:'', url:'' }
  let remoteUrl = await git(repo, 'remote', 'get-url', remoteName), url = ''
  const scp = /^[^/@:]+@([^/:]+):(.+)$/.exec(remoteUrl)
  if (scp) url = `https://${scp[1]}/${scp[2].replace(/\.git$/, '')}`
  else {
    try {
      const parsed = new URL(remoteUrl)
      parsed.username = ''; parsed.password = ''; parsed.search = ''; parsed.hash = ''
      remoteUrl = parsed.href
      if (['http:', 'https:', 'ssh:'].includes(parsed.protocol)) url = `https://${parsed.host}${parsed.pathname.replace(/\.git$/, '')}`
    } catch {}
  }
  return { repo, remoteName, remoteUrl, url }
}
export class Workbench {
  constructor(root, { feishu = new Feishu(), executor, delivery = readDelivery, ready = readyPullRequest, draftPR = ensureDraftPullRequest, mergedPR = mergedTaskPullRequest } = {}) { this.root = resolve(root); this.file = join(this.root, 'personal-workbench.json'); this.queue = Promise.resolve(); this.feishu = feishu; this.executor = executor; this.delivery = delivery; this.ready = ready; this.draftPR = draftPR; this.mergedPR=mergedPR }
  async read() {
    try {
      const s = JSON.parse(await readFile(this.file, 'utf8'))
      if (s.schema !== 1) throw new Error('不支持的数据版本')
      s.feishu ||= {status:'paused'}
      s.feishu.deploymentUser=deploymentUser(s.feishu)
      for(const p of s.projects)if(p.selftest&&!p.selftest.server&&s.selftest)p.selftest.server={host:s.selftest.host,login:s.selftest.login}
      delete s.selftest
      for(const task of s.tasks){
        if(task.stage==='待验收'){
          const project=s.projects.find(project=>project.id===task.projectId)
          const remote=stageFromFeishu(task.source?.status,project)
          task.stage=['待评审','待生产验证','已完成'].includes(remote)?remote:selftestConfirmed(task)?'待评审':'待自测'
        }
      }
      return refreshInterventions(normalizeVersions(s))
    }
    catch (e) { if (e.code === 'ENOENT') return fresh(); throw e }
  }
  action(a) {
    if(typeof a.version==='string')a={...a,version:versionKey(a.version)}
    if(a.type==='feishu.syncAll'){
      if(this.globalSync)return this.globalSync
      const pending=(async()=>{
        const projects=(await this.read()).projects.filter(p=>p.feishu?.tableUrl)
        const results=[]
        for(const project of projects){
          try{await this.action({type:'feishu.sync',projectId:project.id});results.push({projectId:project.id,name:project.name,ok:true})}
          catch(error){results.push({projectId:project.id,name:project.name,ok:false,error:error.message})}
        }
        return {...await this.read(),syncSummary:{results,at:new Date().toISOString()}}
      })()
      this.globalSync=pending
      pending.finally(()=>{if(this.globalSync===pending)this.globalSync=null}).catch(()=>{})
      return pending
    }
    if (a.type === 'task.image') return this.read().then(async state => {
      const task=state.tasks.find(t=>t.id===a.taskId)
      if(!task)throw Error('任务不存在')
      const image=await taskImage(this.root,task,a.imageId)
      return {url:`data:${image.mediaType};base64,${image.data.toString('base64')}`}
    })
    if (a.type === 'project.checkout') return checkoutRepository(a.repo, a.github).then(repository => ({ repository }))
    if (a.type === 'project.inspect') return inspectRepository(a.repo).then(repository => ({ repository }))
    if (a.type === 'feishu.tables') return this.feishu.listTables(required(a.url, '飞书链接'))
    if (a.type === 'task.delivery') return this.read().then(state => {
      const task = state.tasks.find(task => task.id === a.taskId)
      if (!task) throw new Error('任务不存在')
      return this.delivery(task)
    })
    const run = this.queue.then(async () => {
      const s = await this.read()
      try { await this.mutate(s, a) }
      catch(e) {
        if (a.type?.startsWith('feishu.')) { s.feishu.lastError = e.message; await this.save(s) }
        if(a.type==='task.dispatch'){const task=s.tasks.find(t=>t.id===a.taskId);if(task?.run){task.run.startError=e.message;await this.save(s)}}
        throw e
      }
      normalizeVersions(s)
      await this.save(s)
      const task = s.tasks.find(task => task.id === a.taskId)
      if(task?.statusSync?.state==='pending' && !a.type.startsWith('feishu.'))
        await this.syncTaskStage(s, task)
      return s
    }); this.queue = run.catch(() => {}); return run
  }
  async syncTaskStage(state, task) {
    const sync = task.statusSync
    const project = state.projects.find(project => project.id === task.projectId)
    const source = task.source
    try {
      if (!source || source.inCurrentQuery === false) throw Error('任务已不在当前飞书查询范围')
      const binding = await this.feishu.inspect(project.feishu.tableUrl, project.feishu.mapping)
      if (binding.baseToken !== source.baseToken || binding.tableId !== source.tableId)
        throw Error('项目飞书表格已更换，请重新同步任务')
      const options = binding.fields.find(field => field.id === binding.mapping.status)?.options?.map(option => option.name) || []
      sync.target = feishuStatusFor(sync.stage, project, options)
      if (!sync.target) throw Error('飞书表缺少「'+sync.stage+'」对应的状态')
      await this.save(state)
      const result = await this.feishu.updateStatus(binding, source.recordId, sync.target, sync.expected)
      source.status = result.after
      source.syncedAt = new Date().toISOString()
      sync.state = 'verified'
      delete sync.message
    } catch (error) {
      sync.state = error.code==='STATUS_CONFLICT' ? 'conflict' : 'failed'
      sync.message = error.message
      if (error.code==='STATUS_CONFLICT') source.status = error.currentStatus
    }
    await this.save(state)
  }
  async save(s) {
    refreshInterventions(normalizeVersions(s))
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    const temp = `${this.file}.${randomUUID()}.tmp`
    await writeFile(temp, JSON.stringify(s, null, 2), { mode: 0o600 }); await rename(temp, this.file)
  }
  async flushNotifications(){
    let pending
    const reserve=this.queue.then(async()=>{
      const state=await this.read(), config=state.notifications
      if(!config?.enabled)return
      const entry=Object.values(config.ledger||{}).find(e=>['pending','sending'].includes(e.state)&&e.attempts<3&&(!e.retryAt||Date.now()>=e.retryAt))
      if(!entry)return
      const task=state.tasks.find(t=>t.id===entry.taskId)
      if(task?.intervention?.id!==entry.id||entry.openId!==config.openId){entry.state='cancelled';await this.save(state);return}
      if(entry.firstAttemptAt&&Date.now()-entry.firstAttemptAt>50*60000){entry.state='uncertain';config.lastError='通知投递状态不明确，请检查飞书；未自动重复发送';await this.save(state);return}
      entry.firstAttemptAt||=Date.now();entry.state='sending';entry.attempts++;entry.retryAt=Date.now()+60000
      await this.save(state);pending={...entry}
    })
    this.queue=reserve.catch(()=>{});await reserve
    if(!pending)return
    let receipt,error
    try{receipt=await this.feishu.notifySelf(pending)}catch(e){error=e.message}
    const commit=this.queue.then(async()=>{
      const state=await this.read(),config=state.notifications,entry=config?.ledger?.[pending.id]
      if(!entry)return
      if(error){entry.error=error;entry.state=entry.attempts>=3?'failed':'pending';config.lastError=error}
      else{entry.state='sent';entry.messageId=receipt.message_id;entry.sentAt=Date.now();delete config.lastError}
      await this.save(state)
    })
    this.queue=commit.catch(()=>{});await commit
  }
  async alignTaskVersion(state,task,project,requested) {
    const versions=taskVersions(task), bound=versionKey(task.environment?.version)
    const version=requested?versionKey(requested):versions.includes(bound)?bound:versions.length===1?versions[0]:''
    if(!task.environment)return
    if(!version)throw Error('任务关联多个版本，请从项目的具体版本下选择开发目标')
    if(!versions.includes(version))throw Error('目标版本已变化，请刷新后选择当前任务版本')
    if(!task.environment||versionKey(task.environment.version)===version)return
    const conflict=versionConflict(task)
    if(conflict?.locked||task.run?.draftPR||['submitted','dispatching'].includes(task.run?.state))throw Error('任务已提交开发或关联 PR，需先处理现有 PR 的目标版本，不能自动切换')
    if(this.executor?.validateDesignIdle)await this.executor.validateDesignIdle({task})
    if(task.run?.sessionId&&this.executor?.validateSession)await this.executor.validateSession({task,sessionId:task.run.sessionId})
    const env=task.environment
    if(await git(env.path,'branch','--show-current')!==env.branch)throw Error('任务 worktree 分支已变化')
    if(await git(env.path,'status','--porcelain'))throw Error('worktree 有未提交改动，请先处理后再对齐版本；改动已保留')
    const files=(await git(env.path,'diff','--no-ext-diff','--name-only','-z',env.base,'HEAD')).split('\0').filter(Boolean)
    if(files.some(path=>!path.startsWith('docs/requirements/')&&!(path.split('/')[0]==='docs'&&path.split('/')[2]===task.docsDirectory)))throw Error('任务已有业务代码提交，请人工迁移版本，避免重放其他版本代码')
    const target=await taskBase(project,version,'')
    if(env.github&&target.github!==env.github)throw Error('项目仓库已变化，请人工核对后迁移版本')
    const previous={...env}
    if(target.base!==env.base){
      try{await git(env.path,'-c','rebase.updateRefs=false','rebase','--onto',target.base,env.base)}
      catch{await git(env.path,'rebase','--abort').catch(()=>{});throw Error('设计提交无法自动迁移到新版本，已尝试恢复原 worktree，请核对后处理')}
    }
    task.versionHistory||=[];task.versionHistory.push({from:previous.version,to:version,at:new Date().toISOString(),baseBranch:previous.baseBranch})
    task.environment={...env,...target,version}
    task.targetBranch=''
    delete task.archive;delete task.branchSync
    if(task.run){task.run.needsPrepare=true;delete task.run.requirementCommit;task.run.archive=null}
    task.versionConflict=undefined
    task.history||=[]
    task.history.push({at:new Date().toISOString(),text:'未提交开发，已将共享 worktree 对齐到版本 '+version})
    await this.save(state)
  }
  async continueDevelopment(s, task, project, observation, answer) {
    const run = task.run
    if(versionConflict(task))throw Error('任务版本与开发目标不一致，请先处理版本迁移')
    await this.executor.validateSession?.({task,sessionId:run.sessionId})
    if(run.goal){
      const goal=await this.executor.resumeGoal({task,answer})
      run.goal={...run.goal,resumeSeq:goal.resumeSeq,resumedAt:Date.now()}
      delete run.goal.holdSeq
      run.watch.phase='queued';run.watch.detail='已明确恢复原 Goal，继续原任务'
      return true
    }
    task.branchSync=await syncTargetBranch(task.environment,{allowDirty:true})
    await this.save(s)
    const input = {task, project, sessionId:run.sessionId}
    const prepared = await this.executor.prepareRun(input, {answer})
    if (!prepared?.message?.id) throw new Error('当前宿主不支持续跑')
    const previousRun = {...run, watch:run.watch}
    run.watch = {
      messageId:prepared.message.id, startSeq:prepared.startSeq,
      retries:(run.watch?.retries || 0) + (observation?.phase==='retrying' ? 1 : 0),
      continuations:run.watch?.continuations||0,
      phase:'queued', submittedAt:Date.now(),
    }
    await this.save(s)
    const resumed=await this.executor.continueRun({...input, ...prepared, previousRun}, observation?.endSeq)
    if (!resumed) {
      run.watch = previousRun.watch
      await this.save(s)
      return false
    }
    if(resumed?.goal)run.goal=resumed.goal
    return true
  }
  async superviseGoal(state, task, observation) {
    const run=task.run, goal=observation.goal
    if(['detached','unavailable'].includes(observation.phase)){
      run.watch.phase=observation.phase;run.watch.detail='请打开原开发会话后继续';return
    }
    run.goal={...run.goal,phase:goal?.phase,activation:goal?.activation,roundsStarted:goal?.roundsStarted,maxGoalRounds:goal?.maxGoalRounds}
    let decision=goalDecision(goal,observation,{checkpoint:!!task.checkpoint,retries:run.watch.retries||0})
    if(decision.hold){
      const held=await this.executor.holdGoal({task})
      if(decision.phase==='waiting'&&run.goal.holdSeq===undefined)run.goal.holdSeq=held?.holdSeq
    }
    if(observation.humanAnswered&&!task.checkpoint&&goal?.phase==='active'&&goal.activation==='disarmed'&&!['running','queued','waiting','stopped'].includes(observation.phase)){
      const resumed=await this.executor.resumeGoal({task,goal,automatic:true})
      delete run.goal.holdSeq
      run.goal.resumeSeq=resumed.resumeSeq;run.goal.resumedAt=Date.now()
      decision={phase:'queued',detail:'已收到人工答复或批准，恢复原 Goal'}
    }
    const recoveryAt=Math.max(decision.retryAt||0,run.goal.recovery?.state==='failed'?run.goal.recovery.at+15000:0)
    if(decision.recover&&Date.now()>=recoveryAt){
      // Persist the attempt before rearming. The host uses a revision fence,
      // so a stale observation can never resume a replacement goal.
      run.watch.retries=(run.watch.retries||0)+1
      run.goal.recovery={id:goal.id,revision:goal.revision,endSeq:observation.endSeq,at:Date.now(),state:'pending'}
      await this.save(state)
      try{
        const resumed=await this.executor.resumeGoal({task,goal,automatic:true})
        if(resumed?.resumeSeq!==undefined){run.goal.resumeSeq=resumed.resumeSeq;run.goal.resumedAt=Date.now()}
        run.goal.recovery.state='resumed'
        decision={phase:'queued',detail:'临时错误已恢复原 Goal（'+run.watch.retries+'/2）'}
      }catch(error){
        run.goal.recovery.state='failed'
        decision={phase:'attention',detail:'Goal 未能恢复：'+error.message}
      }
    }
    const canVerifyBlocked = goal?.phase==='blocked' && !task.checkpoint &&
      !['running','queued','waiting','stopped'].includes(observation.phase)
    if(decision.phase==='verify'||canVerifyBlocked){
      try{
        const result=JSON.parse(await readArtifact(task.environment.path,['.dsh','runs'],run.id+'.json'))
        if(result.run!==run.id||result.messageId!==run.watch.messageId||result.status!=='ready')throw Error('Goal 已结束，但缺少匹配本次任务的 ready 交付结果')
        await this.executor.verifyDelivery({task,result})
        run.delivery={sha:result.sha,acceptance:result.acceptance,verifiedAt:run.delivery?.sha===result.sha?run.delivery.verifiedAt:new Date().toISOString()}
        decision={phase:'finished',detail:'代码版本与验收记录已核对，等待人工自测'}
      }catch(error){if(decision.phase==='verify')decision={phase:'attention',detail:'交付核对未通过：'+error.message}}
    }
    run.watch.phase=decision.phase;run.watch.detail=decision.detail
  }
  monitorRuns() {
    const next = this.queue.then(async () => {
      const state = await this.read()
      let changed = false
      for (const task of state.tasks) {
        const discussion=task.sessions?.findLast(s=>s.phase==='设计'&&s.artifactName)
        if(discussion&&task.environment&&task.stage!=='已完成'){
          if(discussion.watch&&this.executor?.observeDiscussion){
            try{
              const observation=await this.executor.observeDiscussion({task,session:discussion})
              if(observation.phase==='retrying'&&Date.now()>=observation.retryAt&&!discussion.retryDispatching&&!task.checkpoint){
                const project=state.projects.find(p=>p.id===task.projectId)
                if(project){
                  discussion.retryDispatching=true
                  await this.save(state)
                  const decision=task.decisions?.find(d=>d.id===discussion.watch.decisionId&&d.sessionId===discussion.id)
                  const retried=decision
                    ?await this.executor.resumeDiscussion({task,project,sessionId:discussion.id,answer:decision.answer})
                    :task.designAdoption?.state==='requested'
                      ?await this.executor.finalizeDesign({task,session:discussion,outputPath:discussion.outputPath})
                      :await this.executor.discuss({task,project,sessionId:discussion.id,outputPath:discussion.outputPath})
                  if(retried?.watch){
                    discussion.watch={...retried.watch,decisionId:decision?.id,retries:(discussion.watch.retries||0)+1}
                    discussion.retryDispatching=false
                    task.designWatch={phase:'queued',detail:'设计会话已自动重试'}
                    changed=true
                    await this.save(state)
                    continue
                  }
                }
              }
              const phase=observation.phase==='retrying'&&discussion.retryDispatching?'attention':observation.phase
              const detail=observation.detail||observation.code||''
              if(task.designWatch?.phase!==phase||task.designWatch?.detail!==detail){
                task.designWatch={phase,detail};changed=true
              }
            }catch{if(task.designWatch?.phase!=='uncertain'){task.designWatch={phase:'uncertain',detail:'设计会话状态待核对'};changed=true}}
          }
          try{
            const markdown=await readArtifact(task.environment.path,['.dsh','design'],discussion.artifactName)
            const digest=createHash('sha256').update(markdown).digest('hex')
            if(markdown&&digest!==discussion.artifactDigest){
              task.designProposal={markdown,digest,sessionId:discussion.id,at:new Date().toISOString()}
              const adoption=task.designAdoption
              if(adoption?.artifactName===discussion.artifactName&&adoption.state==='requested'){
                if((task.designRevision||0)===adoption.revision){
                  task.design=markdown
                  task.designRevision=(task.designRevision||0)+1
                  delete task.designProposal
                  adoption.state='adopted'
                  setLocalStage(task,'待开发',{forwardOnly:true})
                }else adoption.state='needs_review'
              }
              discussion.artifactDigest=digest
              changed=true
            }
          }catch(error){if(error.code!=='ENOENT'&&task.designArtifactError!==error.message){task.designArtifactError=error.message;changed=true}}
        }
        const run = task.run
        if (!run?.watch || !run.sessionId || !task.environment || task.stage === '已完成' || selftestConfirmed(task)) continue
        try {
          if(versionConflict(task)){
            if(run.goal)await this.executor.holdGoal({task})
            const detail='任务版本已变更，原开发目标保持不变，请先处理版本迁移'
            changed ||= run.watch.phase!=='attention'||run.watch.detail!==detail
            run.watch.phase='attention';run.watch.detail=detail;continue
          }
          let observation = await this.executor.observeRun({task, sessionId:run.sessionId})
          if(observation.adoptedGoal&&!run.goal){run.goal=observation.adoptedGoal;changed=true}
          if(run.goal){
            const before=JSON.stringify({goal:run.goal,watch:run.watch,delivery:run.delivery})
            await this.superviseGoal(state,task,observation)
            changed ||= before!==JSON.stringify({goal:run.goal,watch:run.watch,delivery:run.delivery})
            if(run.state==='dispatching'&&!['uncertain','unavailable','detached'].includes(observation.phase)){
              run.state='submitted';setLocalStage(task,'开发中',{forwardOnly:true});run.submittedAt||=new Date().toISOString()
              if(!task.sessions.some(s=>s.id===run.sessionId))task.sessions.push({id:run.sessionId,phase:'开发',at:run.submittedAt})
              changed=true
            }
            if(run.watch.phase==='finished'&&!run.readyStageReported){
              setLocalStage(task,'待自测',{forwardOnly:true})
              run.readyStageReported=true
              changed=true
            }
            continue
          }
          if(observation.phase==='finished'){
            try{
              const result=JSON.parse(await readArtifact(task.environment.path,['.dsh','runs'],run.id+'.json'))
              if(result.run!==run.id||result.messageId!==run.watch.messageId||!['ready','needs_work','waiting'].includes(result.status))throw Error('缺少本轮开发结果')
              if(result.status==='needs_work'&&!task.checkpoint&&(run.watch.continuations||0)<3){
                const project=state.projects.find(p=>p.id===task.projectId)
                if(project&&await this.continueDevelopment(state,task,project,observation)){
                  run.watch.continuations++
                  await this.save(state)
                  changed=true
                  continue
                }
              }
              observation={phase:result.status==='ready'?'finished':'attention',detail:result.status==='ready'?'开发结果已提交，等待自测':result.status==='waiting'?(result.question||result.summary||'开发结果需要人工确认'):'达到续跑次数，请核对剩余工作'}
            }catch{observation={phase:'attention',detail:'本轮结束但缺少有效交付结果，请在原会话核对'}}
          }
          if (observation.phase === 'uncertain' && Date.now() - run.watch.submittedAt < 15000) continue
          const project = state.projects.find(item => item.id === task.projectId)
          if (observation.phase === 'retrying' && Date.now() >= observation.retryAt && !task.checkpoint && project) {
            const resumed = await this.continueDevelopment(state, task, project, observation)
            changed ||= resumed
            if (resumed) continue
          }
          if(observation.phase==='finished'&&!run.readyStageReported){
            setLocalStage(task,'待自测',{forwardOnly:true})
            run.readyStageReported=true
            changed=true
          }
          if (run.watch.phase !== observation.phase || run.watch.detail !== (observation.detail || observation.code)) {
            run.watch.phase = observation.phase
            run.watch.detail = observation.detail || observation.code
            changed = true
          }
          if (run.state === 'dispatching' && ['running','waiting','finished','retrying','attention','stopped'].includes(observation.phase)) {
            run.state = 'submitted'
            setLocalStage(task,'开发中',{forwardOnly:true})
            run.submittedAt ||= new Date().toISOString()
            if (!task.sessions.some(item => item.id === run.sessionId)) task.sessions.push({id:run.sessionId,phase:'开发',at:run.submittedAt})
            changed = true
          }
        } catch(error) {
          if (run.goal) {run.watch.phase='attention';run.watch.detail='监督检查失败：'+error.message;changed=true;continue}
          if (run.watch.phase !== 'uncertain') {
            run.watch.phase = 'uncertain'
            run.watch.detail = undefined
            changed = true
          }
        }
      }
      if (changed) await this.save(state)
      for (const task of state.tasks) {
        if(task.statusSync?.state==='pending'&&task.source)await this.syncTaskStage(state,task)
      }
    })
    this.queue = next.catch(() => {})
    return next
  }
  async mutate(s, a) {
    if(a.type==='notifications.settings'){
      if(typeof a.enabled!=='boolean')throw Error('通知开关格式无效')
      const identity=a.enabled?await this.feishu.identity():null
      refreshInterventions(s)
      if(s.notifications?.ledger)for(const entry of Object.values(s.notifications.ledger))if(['pending','sending'].includes(entry.state))entry.state='cancelled'
      s.notifications={...s.notifications,enabled:a.enabled,...(identity?{openId:identity.openId,name:identity.name,baseline:s.tasks.filter(t=>t.intervention).map(t=>t.intervention.id)}:{})}
      return
    }
    if (a.type==='selftest.project') {
      const project=s.projects.find(p=>p.id===a.projectId)
      if(!project)throw Error('项目不存在')
      const config=projectSettings(a,project.github)
      const server=a.login?.trim()?serverSettings(a,s.feishu):null
      if(a.password&&!server)throw Error('保存 SSH 密码需要填写登录用户名')
      if(server)await savePassword(server,a.password)
      project.selftest={...config,...(server?{server:{host:server.host,login:server.login}}:{})}
      return
    }
    if (a.type === 'version.create') {
      const project = s.projects.find(p => p.id === a.projectId)
      if (!project) throw new Error('项目不存在')
      const name = versionKey(required(a.name, '版本名称'))
      if (name.length > 150) throw new Error('版本名称过长')
      project.versions ||= []
      if (project.versions.some(v => v.name === name)) throw new Error('该项目中版本已存在')
      const targetDate = a.targetDate || ''
      if (targetDate && !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) throw new Error('计划日期格式无效')
      project.versions.push({ id: randomUUID(), name, description: a.description?.trim() || '', targetDate, createdAt: new Date().toISOString() })
      return
    }
    if (a.type === 'feishu.status') {
      s.feishu = { ...s.feishu, ...await this.feishu.identity(), lastError: null }; s.feishu.deploymentUser=deploymentUser(s.feishu); return
    }
    if (a.type === 'feishu.inspect' || a.type === 'feishu.sync') {
      const p = s.projects.find(p => p.id === a.projectId)
      if (!p?.feishu.tableUrl) throw new Error('请先为项目绑定飞书任务表格')
      const identity = await this.feishu.identity()
      const binding = await this.feishu.inspect(p.feishu.tableUrl, p.feishu.mapping)
      let projectField
      if (p.feishu.projectField) {
        projectField = binding.fields.find(f => f.id === p.feishu.projectField || f.name === p.feishu.projectField)
        if (!projectField || !['text','select'].includes(projectField.type)) throw new Error('项目筛选字段不存在，或不是文本/选项字段；请检查项目设置')
        binding.mapping.project = projectField.id
      }
      p.feishu = { ...p.feishu, ...binding, sync: 'ready' }
      delete p.feishu.owner
      s.feishu = { ...s.feishu, ...identity, lastError: null }
      s.feishu.deploymentUser=deploymentUser(s.feishu)
      if (a.type === 'feishu.inspect') return
      const result = await this.feishu.mine(binding, identity.openId)
      const ownerRecords=[...result.records]
      // Filter only after complete owner pagination; never infer membership from title/version.
      if (projectField) result.records = result.records.filter(record => {
        const cell = record.fields[projectField.id]
        const matches = text => p.feishu.projectOperator === 'contains' ? String(text || '').includes(p.feishu.projectValue) : projectField.id===binding.mapping.versions ? versionKey(text)===versionKey(p.feishu.projectValue) : text === p.feishu.projectValue
        if (projectField.type === 'select') return (Array.isArray(cell) ? cell : [cell]).some(v => matches(typeof v === 'string' ? v : v?.name))
        const text = Array.isArray(cell) ? cell.map(v => typeof v === 'string' ? v : v?.text || '').join('') : cellText(cell)
        return matches(text)
      })
      const at = new Date().toISOString()
      // Refresh status alongside business fields and retain task work and session history.
      for (const t of s.tasks.filter(t => t.projectId === p.id && t.source)) t.source.inCurrentQuery = false
      let imported = 0, updated = 0
      const currentIds=new Set(result.records.map(record=>record.id))
      // Refresh known records even after they move out of a version filter;
      // retain local collaboration, but do not import unrelated new records.
      const records=[...result.records,...ownerRecords.filter(record=>!currentIds.has(record.id)&&s.tasks.some(t=>t.projectId===p.id&&t.source?.key===`${binding.baseToken}/${binding.tableId}/${record.id}`))]
      for (const record of records) {
        const value = key => record.fields[binding.mapping[key]]
        const sourceKey = `${binding.baseToken}/${binding.tableId}/${record.id}`
        let t = s.tasks.find(t => t.projectId === p.id && t.source?.key === sourceKey)
        const remoteStatus = cellText(value('status'))
        if (!t) { t = { id: randomUUID(), projectId: p.id, kind: '事项', stage: stageFromFeishu(remoteStatus,p) || '待分析', design: '', sessions: [], history: [{ at, text: '从飞书导入真实任务' }] }; s.tasks.push(t); imported++ } else updated++
        const awaitingReviewSync = selftestConfirmed(t) && t.stage==='待评审' &&
          ['waiting','needs_review'].includes(t.prHandoff?.state) && remoteStatus===t.source?.status
        if(currentIds.has(record.id) && !awaitingReviewSync) acceptFeishuStage(t,p,remoteStatus)
        const versionLabels = Array.isArray(value('versions')) ? value('versions').filter(v => typeof v === 'string' && v.trim()) : []
        const versions = [...new Set(versionLabels.map(versionKey))]
        t.images = await syncTaskImages(this.root, this.feishu, binding, record)
        Object.assign(t, { title: cellText(value('title')) || '（未命名事项）', versions, version: versions[0] || '未分配版本', priority: cellText(value('priority')) || '未设优先级', owners: value('owner') || [], products: value('products') || [], description: cellText(value('description')), pr: cellText(value('pr')), source: { versionLabels,key: sourceKey, baseToken: binding.baseToken, tableId: binding.tableId, recordId: record.id, status: remoteStatus, updatedAt: value('updatedAt') || null, syncedAt: at, inCurrentQuery: currentIds.has(record.id) } })
      }
      p.feishu.lastSync = { at, count: result.records.length, imported, updated, owner: result.owner, complete: result.complete, rev: result.rev }
      p.feishu.sync = 'connected'; return
    }
    if (a.type === 'project.save') {
      const name = required(a.name, '项目名称')
      const repository = await inspectRepository(a.repo), repo = repository.repo
      const tableUrl = a.tableUrl?.trim() || ''
      const previous = a.id && s.projects.find(p => p.id === a.id)?.feishu
      const projectField = a.projectField === undefined ? previous?.projectField || '' : a.projectField.trim()
      const projectValue = a.projectValue === undefined ? previous?.projectValue || '' : a.projectValue.trim()
      const projectOperator = a.projectOperator === undefined ? previous?.projectOperator || 'equals' : a.projectOperator
      if (!['equals', 'contains'].includes(projectOperator)) throw new Error('请选择包含或等于筛选')
      if (!!projectField !== !!projectValue) throw new Error('项目筛选字段和匹配值必须同时填写，或同时留空')
      const github = repository.remoteName ? repository.url : a.github === undefined ? null : a.github.trim()
      if (github && !repository.remoteName) { const u = new URL(github); if (u.protocol !== 'https:' || u.hostname !== 'github.com' || u.pathname.split('/').filter(Boolean).length !== 2 || u.search || u.hash) throw new Error('请输入 GitHub 仓库 HTTPS 地址') }
      if (tableUrl) parseFeishuUrl(tableUrl)
      let p = a.id && s.projects.find(p => p.id === a.id)
      if (a.id && !p) throw new Error('项目不存在')
      if (p && p.repo !== repo && s.tasks.some(t => t.projectId === p.id && t.environment)) throw new Error('请先清理已有开发环境')
      if (!p) { p = { id: randomUUID() }; s.projects.push(p) }
      const unchanged = p.feishu?.tableUrl === tableUrl
      const selfTestStatus = String(a.selfTestStatus ?? (unchanged ? p.feishu?.selfTestStatus : '') ?? '').trim()
      if (selfTestStatus && !p.feishu?.fields?.find(field => field.id === p.feishu.mapping?.status)?.options?.some(option => option.name === selfTestStatus)) {
        throw new Error('请选择当前表格的已有状态')
      }
      Object.assign(p, { name, repo, github: github === null ? p.github || '' : github, description: a.description === undefined ? p.description || '' : a.description.trim(), feishu: { ...(unchanged ? p.feishu : {}), tableUrl, projectField, projectValue, projectOperator, sync: unchanged ? p.feishu.sync : 'unverified' } })
      p.feishu.selfTestStatus = unchanged ? selfTestStatus : ''
      delete p.feishu.owner
      p.gitRemote = { name: repository.remoteName, url: repository.remoteUrl }
      return
    }
    if (a.type === 'task.create') {
      if (!s.projects.some(p => p.id === a.projectId)) throw new Error('请先选择项目')
      const version = versionKey(required(a.version, '版本'))
      const knownVersion = s.projects.find(p => p.id === a.projectId).versions?.some(v => v.name === version) || s.tasks.some(t => t.projectId === a.projectId && (t.versions?.length ? t.versions : [t.version]).includes(version))
      if (!knownVersion) segment(version)
      s.tasks.push({ id: randomUUID(), projectId: a.projectId, version, title: required(a.title, '标题'), priority: ['P0','P1','P2'].includes(a.priority) ? a.priority : 'P1', kind: a.kind === 'Bug' ? 'Bug' : '需求', stage: '待分析', design: '', sessions: [], history: [{ at: new Date().toISOString(), text: '创建本地任务' }] }); return
    }
    const t = s.tasks.find(t => t.id === a.taskId)
    if (!t) throw new Error('任务不存在')
    const p = s.projects.find(p => p.id === t.projectId)
    const log = text => t.history.push({ at: new Date().toISOString(), text })
    if(a.type==='task.images.send') {
      if(!t.images?.some(i=>i.status==='ready'))throw Error('没有可发送的截图，请先同步飞书')
      if(!this.executor?.sendImages)throw Error('请在 DSH 中打开任务会话')
      await this.executor.sendImages({task:t,sessionId:required(a.sessionId,'会话')})
      log('已向 AI 会话补充飞书截图'); return
    }
    if(a.type==='selftest.request'){
      if(!p.selftest?.server||!t.environment||!t.run?.sessionId||!this.executor?.deploySelftest)throw Error('请先配置项目自测环境并打开任务开发会话')
      if(t.checkpoint||t.stage==='已完成')throw Error('任务当前不能部署')
      if(['requested','dispatching','deploying'].includes(t.selftestRequest?.state))throw Error('部署请求正在处理中，请查看开发会话或读取服务器状态')
      const frontendScript=a.mode==='full'?p.selftest.frontend:''
      if(a.mode==='full'&&(!frontendScript||!p.selftest.envName))throw Error('请先在项目设置配置本机前端 npm script 和后端地址环境变量')
      const id=randomUUID()
      t.selftestRequest={id,redeploy:!!a.redeploy,state:'dispatching',at:new Date().toISOString(),frontendScript,frontendEnv:frontendScript?p.selftest.envName:undefined}
      await this.save(s)
      try{
        await this.executor.deploySelftest({task:t,project:p,requestId:id})
        t.selftestRequest.state='requested'
        t.selftestMessage='AI 正在准备部署，请在开发会话中查看进度'
      }catch(e){t.selftestRequest.state='failed';t.selftestMessage=e.message;await this.save(s);throw e}
      log(t.selftestMessage)
      return
    }
    if(a.type==='selftest.retry'){
      if(!['requested','dispatching'].includes(t.selftestRequest?.state))throw Error('当前部署请求不能重置')
      await this.executor.validateSession({task:t,sessionId:t.run.sessionId})
      t.selftestRequest.state='failed'
      t.selftestMessage='可以重新发起一键部署'
      log(t.selftestMessage)
      return
    }
    if (a.type==='selftest.record') {
      t.selftestMessage=String(a.message).slice(0,4096)
      if(t.selftestRequest)t.selftestRequest.state=a.state
      if(a.result)t.selftestResult=a.result
      log(t.selftestMessage);return
    }
    if (a.type === 'task.delivery.save') {
      const text = (key, max) => {
        const value = String(a[key] || '').trim()
        if (value.length > max) throw new Error('交付记录内容过长')
        return value
      }
      const address = key => {
        const value = text(key, 500)
        if (!value) return ''
        const url = new URL(value)
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('请填写不带凭据和查询参数的 HTTP(S) 地址')
        if (key === 'frontendUrl' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('前端自测地址须在本机')
        return url.href
      }
      const envName = text('envName', 100)
      if (envName && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) throw new Error('请输入前端环境变量名称')
      t.deliveryNotes = {
        backendUrl: address('backendUrl'), frontendUrl: address('frontendUrl'), envName,
        backendDeployment: text('backendDeployment', 2000), frontendStart: text('frontendStart', 2000),
        implementation: text('implementation', 12000),
        flow: text('flow', 1500).split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 12),
      }
      log('更新部署、自测和业务实现记录')
    } else if (a.type === 'task.pr.ready' || a.type === 'task.pr.syncReady') {
      if (t.checkpoint) throw new Error('请先处理待确认事项')
      const links = taskPullRequests(t)
      const { pullRequests } = await this.delivery(t)
      if (a.type === 'task.pr.ready') {
        const pr = pullRequests.find(pr => pr.url === a.url && links.includes(pr.url))
        if (!pr || pr.state !== 'OPEN') throw new Error('只能将已关联且开放的 PR 标为可评审')
        if(t.environment?.remote&&t.environment.baseBranch){
          await this.executor?.validateCleanup?.({task:t})
          t.branchSync=await syncTargetBranch(t.environment)
          if(t.branchSync.changed){
            t.reviewValidationRequired=t.branchSync.head
            if(t.run?.watch){t.run.watch.phase='attention';t.run.watch.detail='目标分支已更新，需要重新验证'}
          }
          await this.save(s)
          if(t.reviewValidationRequired){
            let result
            try{result=JSON.parse(await readArtifact(t.environment.path,['.dsh','runs'],t.run.id+'.json'))}catch{}
            const head=await git(t.environment.path,'rev-parse','HEAD')
            if(!result||result.status!=='ready'||result.sha!==head||result.messageId!==t.run?.watch?.messageId){
              throw Error('已同步目标分支，请在开发会话重新验证当前提交并更新交付结果，再结束 WIP')
            }
            delete t.reviewValidationRequired
          }
          await git(t.environment.path,'push','--',t.environment.remote,`refs/heads/${t.environment.branch}:refs/heads/${t.environment.branch}`)
        }
        if (pr.isDraft) await this.ready(pr.url)
        t.prHandoff = { state: 'waiting', at: new Date().toISOString() }
        // Persist the PR action independently of Feishu so retries never need to reopen a draft.
        log('结束 PR WIP：' + pr.url)
        await this.save(s)
      } else if (!t.prHandoff || t.prHandoff.state === 'verified') {
        throw new Error('没有待同步的 PR 交付')
      }
      const update = { state: 'waiting', at: new Date().toISOString(), allReadyAt:t.prHandoff?.allReadyAt || (selftestConfirmed(t)?t.prHandoff.at:undefined) }
      t.prHandoff = update
      try {
        const checked = a.type === 'task.pr.ready' ? (await this.delivery(t)).pullRequests : pullRequests
        if (!links.length || links.some(url => !checked.some(pr => pr.url === url && (pr.state === 'MERGED' || pr.state === 'OPEN' && pr.isDraft === false)))) {
          if(checked.some(pr=>pr.state==='UNKNOWN')){
            update.state='needs_review'
            update.message='暂时无法确认所有 PR 的状态，可以重试交付同步。'
          }else update.message = '等所有关联 PR 结束 WIP 后同步飞书'
          return
        }
        if (!update.allReadyAt) log('自测已确认，关联 PR 已就绪')
        update.allReadyAt ||= update.at
        setLocalStage(t,'待评审',{forwardOnly:true,writeBack:false})
        if (t.statusSync?.stage==='待自测') delete t.statusSync
        await this.save(s)
        if (!t.source) { update.state = 'local'; update.message = '关联 PR 已就绪'; return }
        if (t.source.inCurrentQuery === false) throw new Error('任务已不在当前飞书查询范围')
        const binding = await this.feishu.inspect(p.feishu.tableUrl, p.feishu.mapping)
        if (binding.baseToken !== t.source.baseToken || binding.tableId !== t.source.tableId) throw new Error('飞书表格绑定已更换')
        const options = binding.fields.find(field => field.id === binding.mapping.status)?.options || []
        const selected = a.type==='task.pr.syncReady' && typeof a.selfTestStatus==='string' ? a.selfTestStatus.trim() : ''
        const defaultTarget = options.some(option => option.name === '待评审') ? '待评审' : '自测完成'
        const target = selected || p.feishu.selfTestStatus || defaultTarget
        if (!options.some(option => option.name === target)) {
          update.state='needs_review'
          update.reason='status_mapping'
          update.statusOptions=options.map(option=>option.name)
          update.message='自测已记录，PR 已就绪。请选择飞书要同步到的状态。'
          return
        }
        if(selected)p.feishu.selfTestStatus=selected
        // The Feishu adapter reads the current record before writing. A stale
        // board snapshot must not prevent a valid transition or overwrite a later state.
        const result = await this.feishu.updateStatus(binding, t.source.recordId, target, '待自测')
        t.source.status = result.after
        t.source.syncedAt = new Date().toISOString()
        update.state = 'verified'
        update.message = '飞书已同步为「' + result.after + '」'
        log(update.message)
      } catch (error) {
        update.state = 'needs_review'
        update.message = error.message
      }
    } else if (a.type === 'task.prs.save') {
      const lines = String(a.links || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      if (lines.length > 20 || lines.some(line => !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9][0-9]*\/?$/i.test(line) || pullRequestLinks(line).length !== 1)) {
        throw new Error('每行填写一个 GitHub PR 链接，最多 20 条')
      }
      t.pullRequests = pullRequestLinks(lines.join('\n'))
      log('更新关联 PR')
    } else if (a.type === 'task.case.generate') {
      if (!this.executor?.caseGenerate) throw new Error('当前宿主尚未提供 case-gen 执行接口')
      if (!t.environment?.path || !t.run?.sessionId) throw new Error('请先完成开发并关联任务执行会话')
      if (!['verified', 'local'].includes(t.prHandoff?.state)) throw new Error('请等待所有关联 PR 完成自测 handoff 后再生成测试用例')
      if (['dispatching', 'running', 'completed'].includes(t.caseGeneration?.state)) return
      const outputPath = join(t.environment.path, '.dsh', 'cases', `${t.id}.md`)
      await mkdir(dirname(outputPath), { recursive: true, mode: 0o700 })
      t.caseGeneration = { id: randomUUID(), state: 'dispatching', outputPath, sessionId: t.run.sessionId, startedAt: new Date().toISOString() }
      await this.save(s)
      try {
        const result = await this.executor.caseGenerate({ task: t, project: p, sessionId: t.run.sessionId, outputPath })
        Object.assign(t.caseGeneration, { state: 'running', skillPath: result.skillPath })
        log('已调用项目 case-gen skill 生成测试用例，等待人工 review')
      } catch (e) {
        t.caseGeneration.state = 'failed'; t.caseGeneration.error = e.message
        log('case-gen 调用失败：' + e.message)
        throw e
      }
    } else if (a.type === 'task.case.poll') {
      const generation = t.caseGeneration
      if (!generation || !['dispatching', 'running'].includes(generation.state)) return
      try {
        const markdown = (await readFile(generation.outputPath, 'utf8')).trim()
        if (!markdown) return
        t.testCases = required(markdown, '测试用例')
        t.testCasesAt = new Date().toISOString()
        generation.state = 'completed'; generation.completedAt = t.testCasesAt
        if (!t.checkpoint) {
          t.checkpoint = { id: randomUUID(), question: 'case-gen 已生成测试用例，请打开「测试用例」逐条 review。', resume: '完成 review 后，在确认与恢复中填写结论；如需修改，让开发会话按意见更新用例。', at: t.testCasesAt, kind: 'case-review' }
        }
        log('测试用例已生成，已通知人工 review')
      } catch (e) {
        if (e.code !== 'ENOENT') { generation.state = 'failed'; generation.error = e.message; log('读取 case-gen 产物失败：' + e.message) }
      }
    } else if (a.type === 'task.tests.save') {
      t.testCases = required(a.markdown, '测试用例')
      t.testCasesAt = new Date().toISOString()
      log('保存测试用例')
    } else if (a.type === 'feishu.preview') {
      if (!t.source || !p.feishu.baseToken || t.source.baseToken !== p.feishu.baseToken || t.source.tableId !== p.feishu.tableId) throw new Error('请先拉取当前项目的飞书任务')
      const binding = await this.feishu.inspect(p.feishu.tableUrl, p.feishu.mapping)
      if (binding.baseToken !== t.source.baseToken || binding.tableId !== t.source.tableId) throw new Error('项目飞书表格已更换，请重新拉取任务')
      const status = binding.fields.find(f => f.id === binding.mapping.status)
      if (!status?.options.some(o => o.name === a.status)) throw new Error('请选择飞书已有状态')
      const record = await this.feishu.record(binding, t.source.recordId)
      t.remotePreview = { id: randomUUID(), before: cellText(record.fields[binding.mapping.status]), after: a.status, localStage: t.stage, expiresAt: Date.now() + 5 * 60 * 1000 }
      p.feishu = { ...p.feishu, ...binding }; return
    } else if (a.type === 'feishu.write') {
      const preview = t.remotePreview
      if (!preview || preview.id !== a.previewId || preview.expiresAt < Date.now() || preview.localStage !== t.stage) throw new Error('写回预览已失效，请重新预览')
      if (t.source.baseToken !== p.feishu.baseToken || t.source.tableId !== p.feishu.tableId) throw new Error('项目绑定已更换，拒绝写回')
      t.remoteWrites ||= []
      const entry = { ...preview, at: new Date().toISOString(), state: 'pending', recordId: t.source.recordId }
      t.remoteWrites.push(entry); delete t.remotePreview
      // Persist intent before making a remote change. Failed/uncertain writes are not retried automatically.
      await this.save(s)
      try {
        const result = await this.feishu.updateStatus(p.feishu, t.source.recordId, preview.after, preview.before)
        Object.assign(entry, { state: 'verified', ...result }); t.source.status = result.after; t.source.syncedAt = new Date().toISOString()
        delete t.statusSync
        acceptFeishuStage(t,p,result.after)
        log(`飞书状态写回并核验：${preview.before} → ${result.after}`)
      } catch(e) { entry.state = 'needs_review'; entry.error = e.message; throw e }
    } else if (a.type === 'task.stage') {
      if (!stages.includes(a.stage)) throw new Error('无效状态')
      if (t.checkpoint) throw new Error('请先处理待确认事项')
      setLocalStage(t,a.stage); log(`状态：${a.stage}`)
    } else if (a.type === 'task.status.retry') {
      if (!t.statusSync || !['pending','failed'].includes(t.statusSync.state)) throw Error('没有可重试的状态同步')
      t.statusSync.state='pending'
    } else if (a.type === 'task.status.acceptFeishu') {
      if (t.statusSync?.state!=='conflict') throw Error('没有待处理的状态冲突')
      const binding = await this.feishu.inspect(p.feishu.tableUrl, p.feishu.mapping)
      if (!t.source || binding.baseToken!==t.source.baseToken || binding.tableId!==t.source.tableId) throw Error('项目飞书表格已更换')
      const record=await this.feishu.record(binding,t.source.recordId)
      t.source.status=cellText(record.fields[binding.mapping.status])
      t.source.syncedAt=new Date().toISOString()
      const stage=stageFromFeishu(t.source.status,p,t.stage)
      if (!stage) throw Error('该飞书状态未对应研发阶段，可在飞书调整状态后再同步')
      t.stage=stage
      delete t.statusSync
      log('采用飞书状态「'+t.source.status+'」')
    } else if(a.type==='design.finalize'){
      if(!t.environment||!this.executor?.finalizeDesign)throw Error('请先开始设计讨论')
      const session=t.sessions.find(s=>s.id===a.sessionId&&s.phase==='设计'&&s.cwd===t.environment.path)
      if(!session)throw Error('请选择当前 worktree 的设计会话')
      if(['dispatching','requested'].includes(t.designAdoption?.state))throw Error('AI 正在整理文档，请在当前设计会话查看')
      const artifactName=randomUUID()+'.md'
      const directory=await artifactDirectory(t.environment.path,['.dsh','design'])
      const adoption={artifactName,revision:t.designRevision||0,previousDesign:t.design||'',state:'dispatching',sessionId:session.id}
      t.designAdoption=adoption
      await this.save(s)
      try{
        const result=await this.executor.finalizeDesign({task:t,session,outputPath:join(directory,artifactName)})
        Object.assign(session,{artifactName,outputPath:join(directory,artifactName),artifactDigest:undefined})
        if(result?.watch)session.watch=result.watch
        adoption.state='requested'
      }catch(error){adoption.state='failed';await this.save(s);throw error}
      log('已请求 AI 按设计 skill 整理并采纳 SDD')
    } else if (a.type === 'design.accept') {
      if(!t.designProposal||t.designProposal.digest!==a.digest)throw Error('AI 方案已变化，请刷新后确认')
      if(a.revision!==(t.designRevision||0))throw Error('设计稿已变化，请先核对编辑内容')
      await this.mutate(s,{type:'design.save',taskId:t.id,design:t.designProposal.markdown})
      delete t.designProposal
      setLocalStage(t,'待开发',{forwardOnly:true})
      log('采纳 AI 设计方案')
    } else if (a.type === 'design.save') {
      t.design = required(a.design, '设计内容'); t.designRevision = (t.designRevision || 0) + 1; log('保存设计草稿')
    } else if (a.type === 'design.archive') {
      if(versionConflict(t))throw Error('任务版本与归档环境不一致，请先对齐版本后再归档')
      if (!t.design) throw new Error('请先保存设计草稿')
      if(!t.environment){
        t.environment=await createTaskEnvironment(p,t,await taskBase(p,t.version,t.targetBranch))
        await this.save(s)
      }
      const base = t.environment.path
      if(await git(base,'branch','--show-current')!==t.environment.branch)throw Error('任务 worktree 分支已变化')
      let target = await realpath(base)
      for (const part of documentParts(t)) {
        target = join(target, part)
        try { const st = await lstat(target); if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('归档目录不能是符号链接或普通文件') }
        catch (e) { if (e.code !== 'ENOENT') throw e; await mkdir(target) }
      }
      const file = join(target, `design.r${t.designRevision}.md`)
      try { if ((await lstat(file)).isSymbolicLink()) throw new Error('归档文件不能是符号链接') } catch (e) { if (e.code !== 'ENOENT') throw e }
      const content = `# ${t.title}\n\n- 任务：${t.id}\n- 项目：${p.name}\n- 版本：${(t.versions || [t.version]).join(' / ')}\n- 修订：${t.designRevision}\n- 飞书表格：${p.feishu.tableUrl || '未绑定'}\n- 飞书记录：${t.source?.recordId || '本地任务'}\n- Sessions：${t.sessions.map(x => x.id).join(', ') || '无'}\n\n${t.design}\n`
      try{await writeFile(file,content,{flag:'wx'})}
      catch(error){
        if(error.code!=='EEXIST')throw error
        const existing=await readFile(file,'utf8')
        if(!existing.endsWith('\n\n'+t.design+'\n'))throw Error('该设计修订的归档已存在且内容不同，请保存为新修订')
      }
      t.archive = { path: file, revision: t.designRevision, at: new Date().toISOString() }; log('确认并归档设计（待 Git 提交）')
    } else if (a.type === 'task.targetBranch') {
      if (t.environment?.baseBranch) throw new Error('已创建 worktree，目标分支已固定')
      const branch = String(a.branch || '').trim()
      if (branch) await git(p.repo,'check-ref-format',`refs/heads/${branch}`).catch(()=>{throw new Error('GitHub 目标分支名称无效')})
      t.targetBranch = branch
    } else if(a.type==='task.version.align'){
      await this.alignTaskVersion(s,t,p,a.version)
    } else if (a.type === 'design.prepare') {
      if (!this.executor?.discuss) throw Error('当前宿主尚未提供设计对话接口')
      if (t.stage === '已完成') throw Error('已完成任务不能开始设计')
      if(t.run?.sessionId&&this.executor.validateSession)await this.executor.validateSession({task:t,sessionId:t.run.sessionId})
      await this.alignTaskVersion(s,t,p,a.version)
      if (!t.environment) {
        const version=(t.versions?.length?t.versions:[t.version]).includes(a.version)?a.version:t.version
        t.environment=await createTaskEnvironment(p,t,await taskBase(p,version,t.targetBranch))
        await this.save(s)
        log('为设计与开发准备共享任务 worktree')
      }
    } else if (a.type === 'task.prepare') {
      if (!this.executor) throw new Error('当前宿主尚未提供任务执行接口')
      if (t.checkpoint || t.stage === '已完成') throw new Error('请先处理确认点，且只能启动未完成任务')
      if (['submitted','dispatching'].includes(t.run?.state)) return
      await this.alignTaskVersion(s,t,p,a.version)
      const design = a.mode === 'design' ? required(a.design, '设计结论') : null
      if(this.executor.validateDesignIdle)await this.executor.validateDesignIdle({task:t})
      if (!t.environment) {
        const version = (t.versions?.length?t.versions:[t.version]).includes(a.version)?a.version:t.version
        t.environment = await createTaskEnvironment(p,t,await taskBase(p,version,t.targetBranch))
        // Keep the environment recoverable if archiving or session creation fails.
        await this.save(s)
      }
      if (design !== null) {
        if (t.design !== design) await this.mutate(s, { type: 'design.save', taskId: t.id, design })
        await this.mutate(s, { type: 'design.archive', taskId: t.id })
      }
      let requirement
      if(design===null){
        const target=await artifactDirectory(t.environment.path,documentParts(t))
        requirement=join(target,'requirement.md')
        try{if((await lstat(requirement)).isSymbolicLink())throw Error('需求文件不能是符号链接')}catch(e){if(e.code!=='ENOENT')throw e}
        await writeFile(requirement,`# ${t.title}\n\n任务 ${t.id}\n\n${t.description?.trim()||t.title}\n`)
      }else requirement=t.archive.path
      const path=relative(t.environment.path,requirement)
      if(await git(t.environment.path,'branch','--show-current')!==t.environment.branch)throw Error('任务 worktree 分支已变化')
      await git(t.environment.path,'add','--',path)
      const change=await git(t.environment.path,'diff','--cached','--name-only','--',path)
      if(change)await git(t.environment.path,'commit','--only','-m',design===null?'docs: record task objective':'docs: archive task design','--',path)
      t.branchSync=await syncTargetBranch(t.environment)
      await this.save(s)
      const requirementCommit=await git(t.environment.path,'rev-parse','HEAD')
      if(design!==null)t.archive.commit=requirementCommit
      t.run = {
        id: t.run?.id || randomUUID(), state: 'prepared', skill: 'rd-task-execute',
        at: new Date().toISOString(), sessionId: t.run?.sessionId, draftPR:t.run?.draftPR, requirementCommit,version:t.environment.version,baseBranch:t.environment.baseBranch,
        ...(design === null
          ? { mode: 'direct', objective: t.description?.trim() || t.title, design: '', designRevision: 0, archive: null }
          : { mode: 'design', objective: t.description?.trim() || t.title, design: t.design, designRevision: t.designRevision, archive: { ...t.archive } }),
      }
      log(design === null ? '直接开始：准备独立开发环境，跳过设计前置要求' : `提交设计修订 ${t.run.designRevision}：已归档至任务 worktree，准备自动开发`)
    } else if (a.type === 'task.session.prepare') {
      if (!t.environment || t.run?.state !== 'prepared' || !this.executor?.validateSession) throw new Error('请先准备开发任务')
      const sessionId = required(a.sessionId, 'Session ID')
      if (t.sessions.some(x=>x.id===sessionId&&x.phase==='设计')) throw Error('开发必须使用独立于设计的会话')
      if (s.tasks.some(other => other.id !== t.id && (other.run?.sessionId===sessionId || other.sessions.some(x=>x.id===sessionId)))) throw new Error('此会话已关联其他任务')
      await this.executor.validateSession({task:t,sessionId})
      if (t.run.sessionId && t.run.sessionId!==sessionId) throw new Error('已有开发会话，请重新打开')
      if (!t.run.sessionId) await this.executor.initializeDevelopmentSession?.({task:t,sessionId})
      t.run.sessionId = sessionId
    } else if (a.type === 'task.dispatch') {
      if (!this.executor || !t.environment || !t.run || t.run.id !== a.runId) throw new Error('请先准备任务，或刷新后重试')
      if (['submitted','dispatching'].includes(t.run.state)) return
      if(versionConflict(t)||t.run.needsPrepare)throw Error('目标版本已变化，请重新准备开发任务后重试')
      if (t.checkpoint || t.stage === '已完成') throw new Error('任务当前不能启动')
      const sessionId = required(a.sessionId, 'Session ID')
      if (t.sessions.some(x=>x.id===sessionId&&x.phase==='设计')) throw Error('开发必须使用独立于设计的会话')
      if (s.tasks.some(other => other.id !== t.id && (other.run?.sessionId===sessionId || other.sessions.some(x => x.id === sessionId)))) throw new Error('此会话已关联其他任务')
      if (t.run.sessionId && t.run.sessionId!==sessionId) throw new Error('请在已准备的开发会话提交')
      delete t.run.startError
      if (!t.run.sessionId) {
        await this.executor.initializeDevelopmentSession?.({task:t,sessionId})
        t.run.sessionId = sessionId
        await this.save(s)
      }
      if (t.environment.github && !t.run.draftPR) {
        await this.executor.validate({task:t,project:p,sessionId})
          const {path,branch,remote,github} = t.environment
        const url = await this.draftPR({task:t,project:{...p,github},push:async()=>{
          if (await git(path,'branch','--show-current') !== branch) throw new Error('当前 worktree 分支已变化')
          await git(path,'-c','credential.helper=','-c','credential.helper=!gh auth git-credential','push','--',remote,`refs/heads/${branch}:refs/heads/${branch}`)
            .catch(()=>{throw new Error('无法推送任务分支（已使用 gh 登录凭据），请检查 GitHub 登录、网络或写入权限后重试')})
        }})
        const link = pullRequestLinks(url).find(link => link.toLowerCase().startsWith(github.toLowerCase()+'/pull/'))
        if (!link) throw new Error('GitHub 未返回当前项目的 PR 链接')
        t.run.draftPR = link
        t.pullRequests = [...new Set([...(t.pullRequests || []),link])]
        log('已创建并关联 WIP PR：'+link)
        await this.save(s)
      }
      // Persist the dispatch intent before waking an Agent. An uncertain crash must never auto-send twice.
      const input = {task: {...t, design:t.run.design ?? t.design}, project:p, sessionId}
      const prepared = await this.executor.prepareRun?.(input)
      if (!prepared) await this.executor.validate(input)
      if (prepared?.message?.id) {
        await ignoreRuntimeArtifacts(t.environment.path)
        await artifactDirectory(t.environment.path,['.dsh','runs'])
        t.run.watch = {messageId:prepared.message.id,startSeq:prepared.startSeq,retries:0,phase:'queued',submittedAt:Date.now()}
      }
      t.run.state = 'dispatching'; t.run.sessionId = sessionId; await this.save(s)
      try {
        const submitted=await this.executor.submit({...input, ...prepared})
        if(submitted?.goal)t.run.goal=submitted.goal
        t.run.state = 'submitted'; t.run.submittedAt = new Date().toISOString(); setLocalStage(t,'开发中',{forwardOnly:true})
        if (!t.sessions.some(x => x.id === sessionId)) t.sessions.push({ id: sessionId, phase: '开发', at: t.run.submittedAt })
        log('任务已提交至 DSH 会话，由 rd-task-execute skill 执行')
      } catch (e) {
        // Submission may have reached the durable Agent inbox: keep the intent for manual inspection.
        t.run.error = e.message; await this.save(s); throw e
      }
    } else if (a.type === 'task.restart') {
      if (!t.environment || !t.run?.sessionId || t.checkpoint || t.stage === '已完成' ||
          (t.run.watch && !['attention','stopped'].includes(t.run.watch.phase))) throw new Error('当前任务不能重新发起')
      await this.executor.validateSession({task:t,sessionId:t.run.sessionId})
      if (!t.environment.github) {
        const base = await taskBase(p, t.environment.version || t.version, t.targetBranch)
        if (base.github) {
          const compatible = await git(p.repo,'merge-base','--is-ancestor',t.environment.base,base.base).then(()=>true,()=>false)
          if (compatible) {
            const {base:targetCommit,...destination} = base
            Object.assign(t.environment,destination)
          } else {
            const {path,base:oldBase} = t.environment
            if (await git(path,'status','--porcelain') || await git(path,'rev-parse','HEAD') !== oldBase) {
              throw new Error('旧 worktree 已有改动，且与目标版本历史不一致，请先迁移改动')
            }
            const replacement = await createTaskEnvironment(p,t,base,'-release')
            t.previousEnvironments ||= []
            t.previousEnvironments.push(t.environment)
            t.environment = replacement
          }
        }
      }
      t.run = {...t.run, state:'prepared', sessionId:undefined, watch:undefined, error:undefined,
        objective:t.run.objective || t.description?.trim() || t.title}
      log('保留原 worktree，准备通过新会话重新发起任务')
    } else if (a.type === 'task.branch.sync') {
      if(versionConflict(t))throw Error('任务版本已变化，不能继续同步旧目标分支')
      if(!t.environment)throw Error('尚未创建任务 worktree')
      await this.executor?.validateCleanup?.({task:t})
      await this.executor?.validateDesignIdle?.({task:t})
      t.branchSync=await syncTargetBranch(t.environment)
      if(t.branchSync.changed){
        t.reviewValidationRequired=t.branchSync.head
        if(t.run?.watch){t.run.watch.phase='attention';t.run.watch.detail='目标分支已更新，需要重新验证'}
      }
      log('同步目标分支：'+(t.branchSync.state==='merged'?'已合并最新代码':'已是最新'))
    } else if (a.type === 'task.resume') {
      if(versionConflict(t))throw Error('任务版本与开发目标不一致，请先处理版本迁移')
      if (t.checkpoint || !t.environment || t.stage === '已完成' || selftestConfirmed(t) || !t.run?.watch) throw new Error('任务当前不能续跑')
      const observation = await this.executor.observeRun({task:t,sessionId:t.run.sessionId})
      if(t.run.goal){
        if(['running','queued','waiting'].includes(observation.phase))throw Error('请先在原会话回答问题或处理当前请求，不重复恢复')
        await this.continueDevelopment(s,t,p)
        log('用户明确恢复原 Goal，继续开发');return
      }
      if (!['attention','stopped'].includes(observation.phase)&&!(observation.phase==='finished'&&t.run.watch.phase==='attention')) throw new Error('请先在原开发会话中核对当前运行状态')
      if (!await this.continueDevelopment(s, t, p)) throw new Error('会话已变化，请重新核对')
      log('在原开发会话中继续任务')
    } else if (a.type === 'environment.create') {
      if (!t.archive || t.archive.revision !== t.designRevision) throw new Error('请先归档最新设计')
      if(!t.environment)t.environment = await createTaskEnvironment(p,t,await taskBase(p,t.version,t.targetBranch))
      setLocalStage(t,'开发中',{forwardOnly:true}); log(`使用任务环境 ${t.environment.branch}`)
    } else if (a.type === 'environment.clean') {
      if (t.stage !== '已完成' || t.checkpoint) throw new Error('验收完成后才可清理')
      if (!t.environment) throw new Error('没有开发环境')
      const { path, branch } = t.environment
      if (await git(path, 'status', '--porcelain')) throw new Error('环境有未提交内容，保留现场')
      const head = await git(path, 'rev-parse', 'HEAD')
      const env=t.environment
      let target='HEAD'
      if(env.baseBranch&&env.remote){
        await git(p.repo,'fetch','--no-tags','--',env.remote,`refs/heads/${env.baseBranch}`)
        target=await git(p.repo,'rev-parse','FETCH_HEAD')
      }
      const merged=await git(p.repo,'merge-base','--is-ancestor',head,target).then(()=>true,()=>false)
      if(!merged){
        const commit=env.github?await this.mergedPR(t,head):null
        if(!commit)throw Error('任务提交尚未合入目标版本分支，保留环境')
        await git(p.repo,'merge-base','--is-ancestor',commit,target).catch(()=>{throw Error('PR 合并提交不在目标版本中，保留环境')})
      }
      if(this.executor?.validateCleanup)await this.executor.validateCleanup({task:t})
      await git(p.repo, 'worktree', 'remove', path)
      await git(p.repo,'update-ref','-d',`refs/heads/${branch}`,head)
      t.previousEnvironments ||= []; t.previousEnvironments.push(t.environment); delete t.environment; log('清理已合入的 worktree 和本地分支')
    } else if (a.type === 'session.design') {
      if (!this.executor?.discuss) throw new Error('当前宿主尚未提供设计对话接口')
      if (!t.environment) throw Error('请先准备设计 worktree')
      if(t.run?.sessionId&&this.executor.validateSession)await this.executor.validateSession({task:t,sessionId:t.run.sessionId})
      const id = required(a.sessionId, 'Session ID')
      if (id===t.run?.sessionId||t.sessions.some(x=>x.id===id&&x.phase==='开发')) throw Error('设计必须使用独立于开发的会话')
      if (s.tasks.some(other => other.id !== t.id && (other.run?.sessionId===id||other.sessions.some(x => x.id === id)))) throw new Error('此会话已关联其他任务')
      const existing=t.sessions.find(x=>x.id===id)
      if(existing){
        if(existing.state==='submitted')return
        if(!['dispatching','failed'].includes(existing.state)||!await this.executor.canRetryDiscussion?.({task:t,sessionId:id}))throw Error('设计消息发送状态待核对，请打开原会话确认，避免重复提交')
      }
      await this.executor.validateDiscussion({ task: t, project: p, sessionId: id })
      const artifactName=createHash('sha256').update(id).digest('hex').slice(0,24)+'.md'
      await ignoreRuntimeArtifacts(t.environment.path)
      const directory=await artifactDirectory(t.environment.path,['.dsh','design'])
      // Persist intent before delivery so reconnecting cannot duplicate a design request.
      const session=existing||{ id, phase:'设计',preset:'ptc',cwd:t.environment.path,artifactName,outputPath:join(directory,artifactName),at:new Date().toISOString() }
      if(!existing)t.sessions.push(session)
      session.state='dispatching';delete session.error
      
      await this.save(s)
      try {
        const submitted=await this.executor.discuss({ task:t,project:p,sessionId:id,outputPath:session.outputPath })
        if(submitted?.watch)session.watch=submitted.watch
        session.imageWarning=submitted?.imageWarning
        session.state='submitted';setLocalStage(t,'设计中',{forwardOnly:true});log('已将内置设计提示词、任务与现有设计发送至原生设计会话')
        if(session.imageWarning)log(session.imageWarning)
      } catch(error) {
        session.state='failed';session.error=error.message
        await this.save(s)
        throw error
      }
    } else if (a.type === 'session.link') {
      const id = required(a.sessionId, 'Session ID')
      if(s.tasks.some(other=>other.id!==t.id&&(other.run?.sessionId===id||other.sessions.some(x=>x.id===id))))throw Error('此会话已关联其他任务')
      if (!t.sessions.some(x => x.id === id)) t.sessions.push({ id, phase: a.phase === '开发' ? '开发' : '设计', at: new Date().toISOString() }); log('关联 DSH Session')
    } else if (a.type === 'checkpoint.create') {
      if (t.checkpoint) throw new Error('已有待确认事项')
      const designSession = [...(t.sessions || [])].reverse().find(x => x.phase === '设计')
      t.checkpoint = { id: randomUUID(), question: required(a.question, '确认事项'), resume: required(a.resume, '恢复步骤'), sessionId: a.sessionId || (t.stage==='设计中'?designSession?.id:t.run?.sessionId)||designSession?.id||'', at: new Date().toISOString() }; log('保存人工确认点')
    } else if (a.type === 'checkpoint.resolve') {
      if (!t.checkpoint || t.checkpoint.id !== a.checkpointId) throw new Error('确认事项已变化，请刷新')
      const answer = required(a.answer, '处理结论')
      const checkpoint = t.checkpoint
      t.decisions ||= []; t.decisions.push({ ...checkpoint, answer, resolvedAt: new Date().toISOString() }); delete t.checkpoint; log('确认已记录，任务可继续')
      const sessionId = checkpoint.sessionId
      if(sessionId&&sessionId===t.run?.sessionId&&this.executor?.continueRun){
        try{
          if(!await this.continueDevelopment(s,t,p,null,answer))throw Error('开发会话已变化')
          log('确认结论已发送回原开发会话')
        }catch(e){t.developmentResumeError=e.message;log('开发会话未能恢复：'+e.message)}
        return
      }
      if (sessionId && this.executor?.resumeDiscussion) {
        try {
          const resumed=await this.executor.resumeDiscussion({task:t,project:p,sessionId,answer})
          const discussion=t.sessions.find(session=>session.id===sessionId&&session.phase==='设计')
          if(discussion&&resumed?.watch){
            discussion.watch={...resumed.watch,decisionId:checkpoint.id}
            discussion.retryDispatching=false
            t.designWatch={phase:'queued',detail:'已收到确认，继续设计'}
          }
          delete t.designResumeError
          log('确认结论已发送回设计会话，AI 将继续整理方案')
        } catch (e) {
          t.designResumeError = e.message
          t.designWatch={phase:'attention',detail:'设计会话未能自动恢复：'+e.message}
          log('设计会话未能自动恢复：' + e.message)
        }
      }
    } else throw new Error('未知操作')
  }
}
