import { createServer } from 'node:http'
import { readFile, access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Workbench } from '../dsh/workbench.mjs'
import { Feishu } from '../dsh/feishu.mjs'
import { FeishuSetup, managedCli } from '../dsh/feishu-setup.mjs'
import { LocalSelftest } from '../dsh/local-selftest.mjs'
import { Selftest } from '../dsh/selftest.mjs'

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const port = Number(process.env.PORT || 4317)
const candidates = [process.env.HOST_NODE_MODULES, join(projectRoot, 'node_modules'), join(homedir(), 'Code/actions-runner-bisheng-windows/_work/bisheng-desktop/bisheng-desktop/node_modules')].filter(Boolean)
let modules
for (const candidate of candidates) {
  try { await access(join(candidate, 'react/umd/react.development.js')); await access(join(candidate, 'react-dom/umd/react-dom.development.js')); modules = candidate; break } catch {}
}
if (!modules) throw Error('请设置 HOST_NODE_MODULES，指向包含 React 18 和 react-dom 的 node_modules 目录')
const root = process.env.LIVE_WORKBENCH_ROOT || join(homedir(), 'Library/Application Support/dsh-desktop/harness/rd-ai-workbench')
await access(join(root, 'personal-workbench.json'))
const store = new Workbench(root)
const local = new LocalSelftest()
const selftest = new Selftest(store)
const setup = new FeishuSetup(root, new Feishu({ managedBin: managedCli(root) }))
const label = '真实任务预览 · 只读'
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>个人研发工作台 · 本地预览</title><style>html,body{height:100%;margin:0}body{display:flex;flex-direction:column;font:13px -apple-system,sans-serif;background:#f8f9fc;color:#253046}.preview-bar{padding:9px 16px;background:#edf0ff;border-bottom:1px solid #dce1f3;display:flex;gap:20px;flex-wrap:wrap}#root{flex:1;min-height:0}</style><div class="preview-bar"><strong>${label}</strong></div><div id="root"></div><script src="/react.js"></script><script src="/react-dom.js"></script><script>window.__ModuleLoader__={load(m){m.factory(()=>React).apply({effect:f=>f(),desktopWorkbenches:{register:(meta,App)=>{ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App,{previewReadOnly:true}));return()=>{}}}})}};</script><script src="/client.js"></script></html>`
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const json = (status, data) => { res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify(data)) }
  try {
    if (req.url === '/api/rd-ai-workbench/state' && req.method === 'GET') return json(200, await store.read())
    if (req.url === '/api/rd-ai-workbench/feishu-setup' && req.method === 'GET') {
      if (setup.snapshot().phase === 'unchecked' && !setup.snapshot().error) setup.start('check')
      return json(200, setup.snapshot())
    }
    if (req.url === '/api/rd-ai-workbench/action' && req.method === 'POST') {
      if (req.headers.origin && req.headers.origin !== `http://127.0.0.1:${port}`) return json(403, {error:'不接受外部页面请求'})
      let body = ''; for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 262144) return json(413,{error:'请求过长'}) }
      const action = JSON.parse(body)
      if(action.type==='selftest.run'&&action.operation==='plan')return json(200,await selftest.run(action))
      if(action.type==='selftest.run'&&action.operation==='local.inspect'){
        const state=await store.read(),task=state.tasks.find(t=>t.id===action.taskId),project=state.projects.find(p=>p.id===task?.projectId)
        if(!task||!project)return json(404,{error:'任务不存在'})
        return json(200,await local.run(task,project,action))
      }
      if (action.type === 'project.inspect' || action.type === 'task.delivery' || action.type === 'task.image') {
        try { return json(200, await store.action(action)) } catch(e) { return json(400,{error:e.message}) }
      }
      return json(403, {error:'真实任务预览为只读'})
    }
    const file = {'/react.js':join(modules,'react/umd/react.development.js'), '/react-dom.js':join(modules,'react-dom/umd/react-dom.development.js'), '/client.js':join(projectRoot,'src/client.js')}[req.url]
    if (req.method !== 'GET' || !file && req.url !== '/') return json(404,{error:'Not found'})
    res.setHeader('Content-Type',file ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8')
    res.end(file ? await readFile(file) : html)
  } catch (e) { json(500, {error:e.message}) }
})
await new Promise((resolve,reject) => { server.once('error',reject); server.listen(port,'127.0.0.1',resolve) })
console.log(`${label}: http://127.0.0.1:${port}\n数据目录: ${root}`)
