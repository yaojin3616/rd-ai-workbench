// Feishu labels may include dates and release notes. Only one unambiguous
// three-part release number becomes a stable key; custom labels stay intact.
export function versionKey(value) {
  const label=String(value||'').trim()
  const matches=[...new Set([...label.matchAll(/(?<![\d.])(\d+\.\d+\.\d+(?:-[\da-z]+(?:[.-][\da-z]+)*)?)(?![\d.])/gi)].map(m=>m[1].toLowerCase()))]
  return matches.length===1?matches[0]:label
}
export const taskVersions=task=>[...new Set((task.versions?.length?task.versions:[task.version||'未分配版本']).map(versionKey))]
export function versionConflict(task) {
  if(!task.environment?.version||taskVersions(task).includes(versionKey(task.environment.version)))return undefined
  return {current:taskVersions(task),bound:versionKey(task.environment.version),locked:['submitted','dispatching'].includes(task.run?.state)||!!task.run?.draftPR||!!task.pullRequests?.length||!!task.pr}
}
export function normalizeVersions(state) {
  for(const p of state.projects||[]){
    if(!p.versions)continue
    const groups=new Map()
    for(const entry of p.versions){
      const name=versionKey(entry.name)
      const previous=groups.get(name)
      if(previous){previous.sourceLabels=[...new Set([...(previous.sourceLabels||[]),entry.name,...(entry.sourceLabels||[])])];continue}
      groups.set(name,{...entry,name,sourceLabels:entry.sourceLabels||[entry.name]})
    }
    p.versions=[...groups.values()]
  }
  for(const task of state.tasks||[]){
    if(task.source&&!task.source.versionLabels)task.source.versionLabels=task.versions?.length?[...task.versions]:[task.version||'未分配版本']
    task.versions=taskVersions(task);task.version=task.versions[0]
    if(task.environment){task.environment.versionLabel||=task.environment.version;task.environment.version=versionKey(task.environment.version)}
    task.versionConflict=versionConflict(task)
  }
  return state
}
