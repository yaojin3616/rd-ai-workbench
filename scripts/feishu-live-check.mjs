// Explicit live integration command; never discovered by node --test.
import { parseArgs } from 'node:util'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Workbench } from '../dsh/workbench.mjs'
import { Feishu, rowsFrom } from '../dsh/feishu.mjs'

const { values } = parseArgs({ options: { root: { type: 'string' }, repo: { type: 'string' }, url: { type: 'string' }, 'write-test': { type: 'boolean', default: false } } })
if (!values.root || !values.repo || !values.url) throw new Error('需要 --root <本地数据目录> --repo <Git仓库> --url <飞书表格链接>')
const root = resolve(values.root), feishu = new Feishu(), store = new Workbench(root, { feishu })
await store.action({ type: 'feishu.status' })
let state = await store.read()
let project = state.projects.find(p => p.feishu.tableUrl === values.url && p.repo === values.repo)
if (!project) {
  state = await store.action({ type: 'project.save', name: 'dsh-desktop', repo: values.repo, tableUrl: values.url })
  project = state.projects.at(-1)
}
state = await store.action({ type: 'feishu.sync', projectId: project.id })
project = state.projects.find(p => p.id === project.id)
const report = { at: new Date().toISOString(), identity: state.feishu.name, table: project.feishu.title, tableName: project.feishu.tableName, before: project.feishu.lastSync, verification: [] }
if (values['write-test']) {
  const binding = project.feishu
  const title = '[工作台联调测试] 飞书任务读取与状态回写（rd-ai-live-20261118）'
  const lookup = await feishu.call('+record-list', [...feishu.coordinates(binding), '--filter-json', JSON.stringify({ logic: 'and', conditions: [[binding.mapping.title, '==', title]] }), '--field-id', binding.mapping.title, '--limit', '100'])
  const records = rowsFrom(lookup)
  if (lookup.has_more || records.length > 1) throw new Error('测试记录不唯一，停止写入')
  let recordId = records[0]?.id
  if (!recordId) {
    const fields = { [binding.mapping.title]: title, [binding.mapping.status]: '未开始', [binding.mapping.owner]: [{ id: state.feishu.openId }], [binding.mapping.priority]: 'P2', [binding.mapping.description]: '自动联调专用记录。本轮用户已要求真实飞书数据测试，仅验证工作台读取、去重导入与状态写回；不代表真实研发需求已开发或验收。测试结束后归档，既有业务任务不修改。' }
    const created = await feishu.call('+record-batch-create', [...feishu.coordinates(binding), '--json', JSON.stringify({ create_records: [fields] })])
    recordId = created.record_id_list?.[0]
    if (!recordId || created.ignored_fields?.length) throw new Error('测试记录创建结果不完整，请人工核对；不自动重复创建')
    report.created = true
  } else report.created = false
  report.testRecordId = recordId
  await mkdir(root, { recursive: true, mode: 0o700 })
  const reportFile = join(root, 'feishu-live-test.json')
  await writeFile(reportFile, JSON.stringify(report, null, 2), { mode: 0o600 })
  state = await store.action({ type: 'feishu.sync', projectId: project.id })
  const task = state.tasks.find(t => t.projectId === project.id && t.source?.recordId === recordId)
  if (!task) throw new Error('测试记录未出现在我的任务查询中')
  for (const status of ['进行中', '完成', '归档']) {
    state = await store.action({ type: 'feishu.preview', taskId: task.id, status })
    const preview = state.tasks.find(t => t.id === task.id).remotePreview
    state = await store.action({ type: 'feishu.write', taskId: task.id, previewId: preview.id })
    const written = state.tasks.find(t => t.id === task.id).remoteWrites.at(-1)
    report.verification.push(written)
    await writeFile(reportFile, JSON.stringify(report, null, 2), { mode: 0o600 })
  }
  const countBefore = state.tasks.length
  state = await store.action({ type: 'feishu.sync', projectId: project.id })
  if (state.tasks.length !== countBefore) throw new Error('重复拉取产生了重复任务')
  report.deduplication = 'passed'
}
report.after = state.projects.find(p => p.id === project.id).feishu.lastSync
await mkdir(root, { recursive: true, mode: 0o700 })
await writeFile(join(root, 'feishu-live-test.json'), JSON.stringify(report, null, 2), { mode: 0o600 })
console.log(JSON.stringify(report, null, 2))
