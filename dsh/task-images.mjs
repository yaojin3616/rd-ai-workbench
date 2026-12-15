import { mkdir, readFile, rename, rm, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const extensions = /\.(png|jpe?g|webp|gif)$/i
const digest = text => createHash('sha256').update(text).digest('hex')
const cachePath = (root, id) => {
  if (!/^[a-f0-9]{64}$/.test(id)) throw Error('无效图片标识')
  return join(root, 'task-images', id)
}
export function imageType(data) {
  if (data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png'
  if (data[0]===255 && data[1]===216 && data[2]===255) return 'image/jpeg'
  if (/^GIF8[79]a$/.test(data.subarray(0,6).toString())) return 'image/gif'
  if (data.subarray(0,4).toString()==='RIFF' && data.subarray(8,12).toString()==='WEBP') return 'image/webp'
  throw Error('附件不是支持的 PNG、JPEG、WebP 或 GIF 图片')
}
async function readCached(root, id) {
  const path = cachePath(root,id), stat = await lstat(path)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_IMAGE_BYTES) throw Error('图片文件无效或超过 20 MB')
  const data = await readFile(path)
  return {data, mediaType:imageType(data)}
}
export async function syncTaskImages(root, feishu, binding, record) {
  const images=[]
  for (const field of binding.fields.filter(f=>f.type==='attachment')) {
    const cell=record.fields[field.id]
    for (const file of Array.isArray(cell)?cell:[]) {
      if (!file?.file_token) continue
      const id=digest([binding.baseToken,binding.tableId,record.id,field.id,file.file_token].join('/'))
      const item={id,fieldId:field.id,fieldName:field.name,name:file.name||'未命名附件',size:Number(file.size)||0,status:'pending'}
      images.push(item)
      if (!extensions.test(item.name)) { item.status='unsupported'; item.error='暂不支持此附件格式'; continue }
      if (item.size>MAX_IMAGE_BYTES) { item.status='error'; item.error='图片超过 20 MB'; continue }
      let temp
      try {
        let cached
        try { cached=await readCached(root,id) } catch(e) { if(e.code!=='ENOENT')throw e }
        if (!cached) {
          await mkdir(join(root,'task-images'),{recursive:true,mode:0o700})
          temp=cachePath(root,id)+'.'+randomUUID()+'.tmp'
          await feishu.downloadAttachment(binding,record.id,file.file_token,temp)
          const stat=await lstat(temp)
          if (!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_IMAGE_BYTES) throw Error('图片文件无效或超过 20 MB')
          const data=await readFile(temp)
          cached={data,mediaType:imageType(data)}
          await rename(temp,cachePath(root,id))
        }
        Object.assign(item,{status:'ready',mediaType:cached.mediaType,size:cached.data.length})
      } catch(e) { item.status='error'; item.error=e.message }
      finally { if(temp)await rm(temp,{force:true}).catch(()=>{}) }
    }
  }
  return images
}
export async function taskImage(root, task, id) {
  const item=task.images?.find(image=>image.id===id)
  if (!item || item.status!=='ready') throw Error('图片未同步成功，请重新同步飞书任务')
  return {...await readCached(root,id),name:item.name}
}
export async function imageContent(root, task, attachments) {
  const images=task.images||[]
  if (!images.length) return []
  const ready=images.filter(i=>i.status==='ready')
  const missing=images.filter(i=>i.status!=='ready')
  const content=[]
  if(missing.length) content.push({type:'text',text:'以下飞书附件不可用，不能假设已看到其内容：'+JSON.stringify(missing.map(i=>({name:i.name,field:i.fieldName,reason:i.error})))})
  if (!ready.length) return content
  if (!attachments?.saveImages) throw Error('当前宿主未提供图片附件服务，请更新宿主后再将截图发送给 AI')
  const inputs=[]
  for(const item of ready) inputs.push(await taskImage(root,task,item.id))
  const refs=await attachments.saveImages(inputs)
  content.push({type:'text',text:'以下截图以本条聊天消息的图片附件发送。附件名称用于标识，并非工作区文件路径；无需在 worktree 中查找同名图片。请读取消息图片附件。若宿主提示图片因模型仅接收文本而省略，应明确说明当前模型不支持读取图片，建议在当前会话切换支持图片的模型；不要要求用户重复上传或将图片保存到工作区，不要猜测图片内容。'})
  ready.forEach((item,index)=>content.push({type:'text',text:`飞书截图 ${index+1}（外部任务资料）：${item.fieldName} / ${item.name}`},{type:'image',attachment:refs[index]}))
  return content
}
