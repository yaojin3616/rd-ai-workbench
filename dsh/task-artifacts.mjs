import {mkdir,lstat,realpath,readFile} from 'node:fs/promises'
import {join} from 'node:path'

export async function artifactDirectory(root, parts) {
  let path=await realpath(root)
  for(const part of parts){
    path=join(path,part)
    try{await mkdir(path)}catch(error){if(error.code!=='EEXIST')throw error}
    const stat=await lstat(path)
    if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('任务产物目录必须是 worktree 内的普通目录')
  }
  return path
}

export async function readArtifact(root,parts,name) {
  let path=await realpath(root)
  for(const part of parts){
    path=join(path,part)
    const stat=await lstat(path)
    if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('任务产物目录无效')
  }
  path=join(path,name)
  const stat=await lstat(path)
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>80000)throw Error('任务产物必须是小于 80 KB 的普通文件')
  return (await readFile(path,'utf8')).trim()
}
