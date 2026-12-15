import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {delimiter,join,dirname} from 'node:path'
const exec=promisify(execFile)
// Desktop's Electron-as-Node wrapper leaks ELECTRON_RUN_AS_NODE into a dev
// Electron child. Prefer a genuine Node executable for project npm scripts.
export async function projectNodeEnvironment(environment){
 const env={...environment}
 delete env.ELECTRON_RUN_AS_NODE
 const pathKey=Object.keys(env).find(key=>key.toLowerCase()==='path')||'PATH'
 const name=process.platform==='win32'?'node.exe':'node'
 const candidates=[...new Set([process.execPath,...(environment[pathKey]||'').split(delimiter).map(dir=>join(dir,name)),...(process.platform==='darwin'?['/opt/homebrew/bin/node','/usr/local/bin/node']:[])])]
 let fallback
 for(const binary of candidates){
  if(binary.includes('.desktop-bin'))continue
  try{
   const {stdout}=await exec(binary,['-p','JSON.stringify({electron:!!process.versions.electron,major:+process.versions.node.split(".")[0]})'],{env:{...env,ELECTRON_RUN_AS_NODE:'1'},timeout:2000,windowsHide:true})
   const version=JSON.parse(stdout)
   if(version.electron)continue
   fallback||=binary
   if(!(env.HTTPS_PROXY||env.https_proxy)||version.major>=24){env[pathKey]=dirname(binary)+delimiter+(env[pathKey]||'');return {env,node:binary}}
  }catch{}
 }
 if(fallback){env[pathKey]=dirname(fallback)+delimiter+(env[pathKey]||'');return {env,node:fallback}}
 return {env:environment,node:''}
}
