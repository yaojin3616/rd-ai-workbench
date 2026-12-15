import {createHash} from 'node:crypto'
const attention=new Set(['waiting','attention','uncertain','detached','unavailable'])
export function selftestConfirmed(task){
 const handoff=task.prHandoff
 return !!handoff?.allReadyAt || ['local','verified'].includes(handoff?.state) ||
   handoff?.message==='请在项目设置选择「自测完成」对应的飞书状态'
}
export function interventionFor(task){
 if(task.stage==='已完成')return undefined
 let kind,reason,sessionId,key
 if(task.checkpoint){kind='decision';reason=task.checkpoint.question;sessionId=task.checkpoint.sessionId;key=task.checkpoint.id}
 else if(task.versionConflict){kind='version';reason='任务版本 '+task.versionConflict.current.join('/')+' 与开发版本 '+task.versionConflict.bound+' 不一致，需要处理迁移';sessionId=task.run?.sessionId;key=JSON.stringify(task.versionConflict)}
 else if(!selftestConfirmed(task)) {
  const run=attention.has(task.run?.watch?.phase)?task.run:undefined
  const design=!run&&attention.has(task.designWatch?.phase)?task.designWatch:undefined
  if(run||design){kind=run?'development':'design';const watch=run?.watch||design;reason=watch.detail||'会话需要人工检查';sessionId=run?.sessionId||task.sessions?.findLast(s=>s.phase==='设计')?.id;key=(run?.id||sessionId)+'/'+(watch.messageId||'')+'/'+reason}
  else if(task.run?.startError){kind='startup';reason=task.run.startError;sessionId=task.run.sessionId;key=task.run.id+'/'+reason}
 }
 if(!kind)return undefined
 const id=createHash('sha256').update(JSON.stringify([task.id,kind,key])).digest('hex').slice(0,32)
 return {id,status:'needs_human',kind,reason:String(reason).slice(0,1500),sessionId}
}
export function refreshInterventions(state){
 for(const task of state.tasks||[]){
  const next=interventionFor(task)
  if(next){
   const same=task.intervention?.fingerprint===next.id
   if(!same)task.interventionRevision=(task.interventionRevision||0)+1
   const id=createHash('sha256').update(next.id+'/'+task.interventionRevision).digest('hex').slice(0,32)
   task.intervention={...next,id,fingerprint:next.id,since:same?task.intervention.since:new Date().toISOString()}
  }else task.intervention=undefined
  task.displayStatus=next?'需人工介入':task.stage
 }
 const config=state.notifications
 if(!config?.enabled||!config.openId)return state
 config.ledger||={}
 for(const task of state.tasks||[]){
  const item=task.intervention
  if(!item||config.baseline?.includes(item.id)||config.ledger[item.id])continue
  const project=state.projects.find(p=>p.id===task.projectId)
  config.ledger[item.id]={id:item.id,taskId:task.id,openId:config.openId,state:'pending',attempts:0,createdAt:Date.now(),text:['工作台 · 需人工介入','项目：'+(project?.name||''),'任务：'+task.title,'版本：'+task.version,'事项：'+item.reason,'请打开 DSH 工作台「需我处理」，在原任务会话中确认后继续。'].join('\n')}
 }
 return state
}
