import { test } from 'node:test'
function frozenMessage(input) {
  const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.values(value).forEach(freeze);Object.freeze(value)}return value}
  return freeze(structuredClone({...input,id:'test-message-'+Math.random(),role:'user'}))
}

import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncTaskImages, taskImage, imageContent, MAX_IMAGE_BYTES } from '../dsh/task-images.mjs'
import { Feishu } from '../dsh/feishu.mjs'
import { createExecutor, WORKBENCH_ID } from '../dsh/executor.mjs'

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7i8AAAAASUVORK5CYII=','base64')
const binding={baseToken:'base',tableId:'tbl',mapping:{title:'title'},fields:[{id:'issue',name:'issue截图',type:'attachment'},{id:'accept',name:'待验收截图',type:'attachment'}]}
const record={id:'record',fields:{issue:[{file_token:'token1',name:'image.png',size:png.length}],accept:[{file_token:'token2',name:'验收.png',size:png.length}]}}
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'task-images-'));t.after(()=>rm(root,{recursive:true,force:true}));return root}

test('projects every attachment field and downloads with user identity and record scope',async()=>{
 const calls=[]
 const api=new Feishu({run:async args=>{calls.push(args);return {ok:true,data:{data:[['title',record.fields.issue,record.fields.accept]],field_id_list:['title','issue','accept'],record_id_list:['record']}}}})
 await api.mine(binding,'ou_me');await api.record(binding,'record');await api.downloadAttachment(binding,'record','token1','/tmp/test.png')
 for(const args of calls.slice(0,2))for(const id of ['issue','accept'])assert.ok(args.includes(id))
 assert.deepEqual(calls[2],['base','+record-download-attachment','--base-token','base','--table-id','tbl','--record-id','record','--file-token','token1','--output','./test.png','--as','user','--format','json'])
})
test('downloads/cache/dedup preserves field source; remote removal is reflected; failures are visible',async t=>{
 const root=await fixture(t);let downloads=0
 const api={downloadAttachment:async(b,r,token,path)=>{downloads++;await writeFile(path,png)}}
 const images=await syncTaskImages(root,api,binding,record)
 assert.deepEqual(images.map(i=>[i.fieldName,i.status]),[['issue截图','ready'],['待验收截图','ready']])
 await syncTaskImages(root,api,binding,record);assert.equal(downloads,2)
 assert.deepEqual((await taskImage(root,{images},images[0].id)).data,png)
 await assert.rejects(taskImage(root,{images},'../secret'),/未同步成功/)
 const removed=await syncTaskImages(root,api,binding,{...record,fields:{issue:record.fields.issue}});assert.equal(removed.length,1)
 const failures=await syncTaskImages(root,{downloadAttachment:async()=>{throw Error('缺少读取权限')}},binding,{id:'other',fields:{issue:[{file_token:'bad',name:'bad.png'},{file_token:'pdf',name:'doc.pdf'},{file_token:'big',name:'big.png',size:MAX_IMAGE_BYTES+1}]}})
 assert.deepEqual(failures.map(i=>i.status),['error','unsupported','error'])
 assert.equal(failures[0].error,'缺少读取权限')
})
test('rejects non-images and symlinks instead of exposing arbitrary bytes',async t=>{
 const root=await fixture(t)
 let images=await syncTaskImages(root,{downloadAttachment:async(b,r,t,p)=>writeFile(p,'<html>error</html>')},binding,record)
 assert.ok(images.every(i=>i.status==='error'))
 const secret=join(root,'secret');await writeFile(secret,png)
 images=await syncTaskImages(root,{downloadAttachment:async(b,r,t,p)=>symlink(secret,p)},binding,record)
 assert.ok(images.every(i=>i.status==='error'))
})
test('design, development, continuation, and explicit followup deliver durable image blocks',async t=>{
 const root=await fixture(t)
 const images=await syncTaskImages(root,{downloadAttachment:async(b,r,t,p)=>writeFile(p,png)},binding,record)
 const sent=[],batches=[]
 const agent={status:'idle',session:{header:{cwd:root},seq:1,eventAt:()=>null},followup:m=>sent.push(m),inject:()=>{}}
 const attachments={saveImages:async inputs=>{batches.push(inputs);return inputs.map((x,i)=>({attachmentId:'image'+i,mediaType:x.mediaType,bytes:x.data.length,width:1,height:1}))}}
 const ctx={attachments,desktopWorkbenchOwnership:{read:async()=>({added:[WORKBENCH_ID],sessionBindings:{session:WORKBENCH_ID}})},agents:{get:()=>agent},skills:{get:async()=>({provider:'rd-ai-workbench',invocation:{userInvocable:true}})}}
 const executor=createExecutor(ctx,{createUserMessage:frozenMessage,renderSkillContent:()=>'',imageRoot:root})
 const task={id:'t',images,title:'需求',sessions:[{id:'session',cwd:root}],environment:{path:root},run:{id:'r'}}
 const input={task,sessionId:'session',project:{name:'P'}}
 await executor.discuss(input);await executor.submit(input);await executor.resumeDiscussion({...input,answer:'继续'});await executor.sendImages(input)
 const prepared=await executor.prepareRun(input);sent.push(prepared.message)
 for(const message of sent){assert.equal(message.content.filter(c=>c.type==='image').length,2);assert.match(JSON.stringify(message),/issue截图/);assert.doesNotMatch(JSON.stringify(message),/base64|file_token/)}
 assert.ok(batches.every(batch=>batch.every(i=>i.data.equals(png))))
 attachments.saveImages=async()=>{throw Error('图片服务暂不可用')}
 const fallback=await executor.discuss(input)
 assert.match(fallback.imageWarning,/图片服务暂不可用/)
 assert.match(sent.at(-1).content[0].text,/敏捷 SDD/)
 assert.match(sent.at(-1).content.at(-1).text,/本轮未成功收到截图/)
 assert.equal(await executor.canRetryDiscussion(input),false)
 agent.session.eventAt=()=>({type:'agent-preset/selected'})
 assert.equal(await executor.canRetryDiscussion(input),true)
 agent.session.eventAt=()=>({type:'user/message',data:{}})
 assert.equal(await executor.canRetryDiscussion(input),false)

 await assert.rejects(executor.sendImages({...input,sessionId:'unrelated'}),/不属于当前任务/)
 await assert.rejects(imageContent(root,task,undefined),/未提供图片附件服务/)
 const missing=await imageContent(root,{images:[{status:'error',name:'lost.png',error:'权限不足'}]},undefined)
 assert.match(missing[0].text,/不能假设已看到/)
})

test('workbench sync persists images and serves only attachments belonging to the requested task',async t=>{
 const {Workbench}=await import('../dsh/workbench.mjs')
 const root=await fixture(t)
 const store=new Workbench(root,{feishu:{identity:async()=>({openId:'ou_me'}),inspect:async()=>binding,mine:async()=>({records:[record],complete:true}),downloadAttachment:async(b,r,t,p)=>writeFile(p,png)}})
 await store.save({schema:1,feishu:{},projects:[{id:'project',feishu:{tableUrl:'https://example.feishu.cn/base/base'}}],tasks:[]})
 const state=await store.action({type:'feishu.sync',projectId:'project'})
 const task=state.tasks[0]
 assert.equal(task.images.length,2)
 assert.equal((await store.read()).tasks[0].images[0].status,'ready')
 const result=await store.action({type:'task.image',taskId:task.id,imageId:task.images[0].id})
 assert.equal(result.url,'data:image/png;base64,'+png.toString('base64'))
 await assert.rejects(store.action({type:'task.image',taskId:'other',imageId:task.images[0].id}),/任务不存在/)
})
