import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const exec=promisify(execFile)
const git=async(cwd,...args)=>(await exec('git',['-C',cwd,...args],{timeout:30000,maxBuffer:1048576})).stdout.trim()

export async function syncTargetBranch(environment,{allowDirty=false}={}){
  const {path,branch,remote,baseBranch}=environment
  if(!remote||!baseBranch)return {state:'unconfigured',changed:false}
  if(await git(path,'branch','--show-current')!==branch)throw Error('任务 worktree 分支已变化，无法同步目标分支')
  for(const name of ['MERGE_HEAD','REBASE_HEAD','CHERRY_PICK_HEAD']){
    const active=await git(path,'rev-parse','--verify',name).then(()=>true,()=>false)
    if(active)throw Error('任务正在合并、变基或拣选提交，请先处理当前操作')
  }
  await git(path,'fetch','--no-tags','--',remote,`refs/heads/${baseBranch}`)
  const target=await git(path,'rev-parse','FETCH_HEAD')
  const head=await git(path,'rev-parse','HEAD')
  if(await git(path,'merge-base','--is-ancestor',target,head).then(()=>true,()=>false))return {state:'current',target,head,changed:false}
  if(await git(path,'status','--porcelain')){
    if(allowDirty)return {state:'dirty',target,head,changed:false}
    throw Error('目标分支有更新，但任务 worktree 有未提交改动，请先提交后再同步')
  }
  try{await git(path,'merge','--no-edit',target)}
  catch{throw Error('同步目标分支发生冲突，已保留 worktree，请在原会话解决冲突并提交')}
  return {state:'merged',target,head:await git(path,'rev-parse','HEAD'),changed:true}
}
