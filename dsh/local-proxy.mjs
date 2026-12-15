import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const exec=promisify(execFile)
export function proxyEnvironment(text,environment){
 const env={...environment}
 const value=key=>new RegExp('^\\s*'+key+'\\s*:\\s*(.+)$','m').exec(text)?.[1]?.trim()
 if(!env.HTTPS_PROXY&&!env.https_proxy&&value('HTTPSEnable')==='1'){
  const host=value('HTTPSProxy'),port=value('HTTPSPort')
  if(host&&/^[\w.:[\]-]+$/.test(host)&&/^\d{1,5}$/.test(port)&&+port<=65535){env.HTTPS_PROXY='http://'+(host.includes(':')&&!host.startsWith('[')?'['+host+']':host)+':'+port}
 }
 if(!env.HTTP_PROXY&&!env.http_proxy&&value('HTTPEnable')==='1'){
  const host=value('HTTPProxy'),port=value('HTTPPort')
  if(host&&/^[\w.:[\]-]+$/.test(host)&&/^\d{1,5}$/.test(port)&&+port<=65535)env.HTTP_PROXY='http://'+(host.includes(':')&&!host.startsWith('[')?'['+host+']':host)+':'+port
 }
 if(env.HTTPS_PROXY||env.https_proxy||env.HTTP_PROXY||env.http_proxy){
  env.NODE_USE_ENV_PROXY??='1'
  env.NO_PROXY=[env.NO_PROXY||env.no_proxy||'','localhost','127.0.0.1','::1','0.0.0.0'].filter(Boolean).join(',')
 }
 return env
}
export async function localRuntimeEnvironment(environment=process.env){
 let text=''
 if(process.platform==='darwin')try{text=(await exec('/usr/sbin/scutil',['--proxy'],{timeout:2000})).stdout}catch{}
 return proxyEnvironment(text,environment)
}
