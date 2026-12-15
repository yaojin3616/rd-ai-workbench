import { dirname, basename } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export const cliEnv = { ...process.env, LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1' }
export const cliNames = process.platform === 'win32' ? ['lark-cli.exe'] : ['lark-cli', '/opt/homebrew/bin/lark-cli', '/usr/local/bin/lark-cli']
export async function findCli(managedBin) {
  for (const bin of [managedBin, ...cliNames].filter(Boolean)) {
    try {
      await exec(bin, ['--version'], { timeout: 5000, env: cliEnv, windowsHide: true })
      return bin
    } catch {}
  }
  return null
}
export const fieldLabels = { title: '事项', status: '状态', versions: '版本', priority: '优先级', owner: '负责人', products: '涉及产品线', pr: 'PR 链接', description: '备注', updatedAt: '更新时间' }

export function rowsFrom(data) {
  if (!Array.isArray(data.data) || !Array.isArray(data.record_id_list) || !Array.isArray(data.field_id_list) || data.data.length !== data.record_id_list.length) throw new Error('飞书记录响应结构不完整，未导入')
  return data.data.map((values, i) => {
    if (values.length !== data.field_id_list.length) throw new Error('飞书记录字段数量不一致，未导入')
    return { id: data.record_id_list[i], fields: Object.fromEntries(data.field_id_list.map((id, j) => [id, values[j]])) }
  })
}
export const cellText = value => Array.isArray(value) ? value.map(v => typeof v === 'string' ? v : v?.name || v?.text || '').filter(Boolean).join(' / ') : value == null ? '' : String(value)

export function parseFeishuUrl(value) {
  let url
  try { url = new URL(value) } catch {}
  if (url?.protocol !== 'https:' || url.username || url.password ||
    !/(^|\.)feishu\.cn$|(^|\.)larksuite\.com$|(^|\.)larkoffice\.com$/.test(url.hostname)) {
    throw new Error('请使用飞书多维表格的 HTTPS 链接')
  }
  return url
}

function cliError(detail, fallback) {
  const error = new Error(detail?.message || fallback)
  error.code = detail?.subtype
  error.apiCode = Number(detail?.code)
  error.hint = detail?.hint
  error.scopes = Array.isArray(detail?.missing_scopes)
    ? detail.missing_scopes.filter(scope => typeof scope === 'string' && /^[a-z][a-z0-9_:.-]+$/i.test(scope))
    : []
  return error
}

export class Feishu {
  constructor({ run, managedBin } = {}) { this.run = run || (async (args, options = {}) => {
    try {
      const bin = options.bin || await findCli(managedBin)
      if (!bin) throw Object.assign(new Error('未安装 lark-cli'), { code: 'ENOENT' })
      const { stdout } = await exec(bin, args, { timeout: 90000, maxBuffer: 12 * 1024 * 1024, env: cliEnv, windowsHide: true, ...options.exec })
      return JSON.parse(stdout)
    } catch (e) {
      let detail
      try { detail = JSON.parse(e.stderr)?.error } catch {}
      // Never forward raw process diagnostics or credential files to the client.
      const diagnostic = String(e.stderr || '')
      const fallback = e.code === 'ENOENT' ? '未安装 lark-cli'
        : /unknown (?:command|flag)/i.test(diagnostic) ? '本机 lark-cli 版本不支持此操作，请更新后重试'
        : e.killed ? '飞书请求超时，请检查网络后重试'
        : '飞书请求失败，请检查网络和本机授权'
      const error = cliError(detail, fallback)
      error.code ||= e.code
      throw error
    }
  }) }
  async call(command, args = [], options) {
    const result = await this.run(['base', command, ...args, '--as', 'user', '--format', 'json'], options)
    if (result.ok !== true) throw cliError(result.error, '飞书请求未成功')
    return result.data
  }
  async identity(options) {
    const result = await this.run(['auth', 'status', '--json', '--verify'], options)
    const u = result.identities?.user
    if (!result.verified || !u?.verified || !u.openId) {
      const code = u?.verified === false && u.openId && !['expired','needs_reauth','unauthenticated'].includes(u.status) ? 'verify_failed' : 'user_not_verified'
      throw Object.assign(new Error('请检查本机飞书用户授权'), { code })
    }
    return { openId: u.openId, name: u.userName, status: 'connected', verifiedAt: new Date().toISOString() }
  }
  async notifySelf({openId,text,id}) {
    const identity=await this.identity()
    if(identity.openId!==openId)throw Error('飞书登录用户已变化，请重新开启自己的通知')
    const result=await this.run(['im','+messages-send','--user-id',identity.openId,'--as','bot','--text',text,'--idempotency-key',id,'--format','json'],{exec:{timeout:20000}})
    if(result.ok!==true)throw cliError(result.error,'飞书通知未发送成功')
    if(!result.data?.message_id)throw Error('飞书未返回消息回执，请检查投递状态')
    return result.data
  }
  async listTables(value) {
    const url = parseFeishuUrl(value)
    const lookup = async (stage, command, args) => {
      try { return await this.call(command, args) }
      catch (error) {
        let message = error.message
        if (error.code === 'missing_scope' || error.apiCode === 99991679) {
          const scopes = error.scopes?.length ? `（${error.scopes.join('、')}）` : ''
          message = `当前飞书应用或账号缺少授权范围${scopes}，请在设置中检查授权`
        } else if (error.apiCode === 91403 || error.code === 'permission_denied') {
          message = '当前飞书账号没有读取权限，请用同一账号打开目标表并确认已获访问权限'
        }
        throw new Error(`${stage}失败。${message}`)
      }
    }
    const resolved = await lookup('识别飞书链接', '+url-resolve', ['--url', url.href])
    if (!resolved?.base_token) throw new Error('无法识别飞书多维表格，请检查项目绑定的链接')
    if (resolved.block_type === 'table' && resolved.table_id) {
      return {
        selectedId: resolved.table_id,
        tables: [{ id: resolved.table_id, name: resolved.block_name || resolved.table_id, url: url.href }],
      }
    }
    const { blocks } = await lookup('读取飞书数据表目录', '+base-block-list', ['--base-token', resolved.base_token, '--type', 'table'])
    if (!Array.isArray(blocks)) throw new Error('飞书数据表列表响应不完整')
    const selectedId = resolved.block_id
    const tables = blocks.filter(block => block.type === 'table' && typeof block.id === 'string' && block.id)
      .map(block => {
        const tableUrl = new URL(url)
        tableUrl.searchParams.set('table', block.id)
        if (url.searchParams.get('table') !== block.id) tableUrl.searchParams.delete('view')
        return { id: block.id, name: block.name || block.id, url: tableUrl.href }
      })
    return { tables, selectedId: tables.some(table => table.id === selectedId) ? selectedId : '' }
  }
  async inspect(url, configured = {}) {
    const resolved = await this.call('+url-resolve', ['--url', url])
    if (!resolved?.base_token) throw new Error('无法识别飞书多维表格，请检查项目绑定的链接')
    if (resolved.block_type && resolved.block_type !== 'table' && resolved.block_type !== 'unknown') {
      throw new Error('链接选中的资源不是数据表，请在飞书打开任务数据表后复制地址')
    }
    let tableId = resolved.table_id
    let tableName = resolved.block_name
    if (resolved.block_type !== 'table' || !tableId) {
      const candidate = tableId || resolved.block_id
      if (!candidate) throw new Error('链接未指定任务数据表，请在飞书打开具体数据表后复制带 table 参数的地址')
      const { blocks } = await this.call('+base-block-list', ['--base-token', resolved.base_token, '--type', 'table'])
      const table = blocks?.find(block => block.id === candidate && block.type === 'table')
      if (!table) throw new Error('链接选中的资源不是可读取的数据表，请检查项目绑定的链接')
      tableId = table.id
      tableName = table.name || tableName
    }
    const fields = []
    for (let offset = 0;;) {
      const data = await this.call('+field-list', ['--base-token', resolved.base_token, '--table-id', tableId, '--limit', '200', '--offset', String(offset)])
      const page = data.fields
      if (!Array.isArray(page)) throw new Error('飞书字段响应结构不完整')
      fields.push(...page)
      if (!data.has_more && (!data.total || fields.length >= data.total)) break
      if (!page.length) throw new Error('飞书字段分页没有进展')
      offset += page.length
    }
    const mapping = {}
    for (const [key, label] of Object.entries(fieldLabels)) {
      const f = fields.find(f => f.id === configured[key] || (!configured[key] && f.name === label))
      if (f) mapping[key] = f.id
    }
    const byId = id => fields.find(f => f.id === id)
    if (byId(mapping.title)?.type !== 'text' || byId(mapping.owner)?.type !== 'user' || byId(mapping.status)?.type !== 'select') throw new Error('请配置文本标题、人员负责人及选项状态字段映射')
    return { baseToken: resolved.base_token, tableId, viewId: resolved.view_id || '', title: resolved.title, tableName, mapping, fields, inspectedAt: new Date().toISOString() }
  }
  coordinates(binding) { return ['--base-token', binding.baseToken, '--table-id', binding.tableId] }
  async mine(binding, owner) {
    if (!/^ou_[a-zA-Z0-9]+$/.test(owner)) throw new Error('未获取到飞书授权用户身份，请重新检查本机授权')
    const filter = { logic: 'and', conditions: [[binding.mapping.owner, 'intersects', [{ id: owner }]]] }
    const projection = [...new Set([...Object.values(binding.mapping), ...(binding.fields || []).filter(f => f.type === 'attachment').map(f => f.id)] )].flatMap(id => ['--field-id', id])
    const records = [], seen = new Set()
    let rev
    for (let offset = 0;;) {
      const data = await this.call('+record-list', [...this.coordinates(binding), '--filter-json', JSON.stringify(filter), ...projection, '--limit', '100', '--offset', String(offset)])
      const page = rowsFrom(data)
      if (rev !== undefined && data.rev !== undefined && data.rev !== rev) throw new Error('飞书表格在分页时发生变化，请重新拉取')
      rev = data.rev
      for (const record of page) { if (seen.has(record.id)) throw new Error('飞书分页重复，请重新拉取'); seen.add(record.id); records.push(record) }
      if (!data.has_more) return { records, rev, owner, filter, complete: true }
      if (!page.length || records.length > 20000) throw new Error('飞书分页异常或任务过多，请缩小查询范围')
      offset += page.length
    }
  }
  async record(binding, id) {
    const data = await this.call('+record-get', [...this.coordinates(binding), '--record-id', id, ...[...new Set([...Object.values(binding.mapping), ...(binding.fields || []).filter(f => f.type === 'attachment').map(f => f.id)] )].flatMap(id => ['--field-id', id])])
    const record = rowsFrom(data).find(r => r.id === id)
    if (!record) throw new Error('飞书记录不存在或无访问权限')
    return record
  }
  async downloadAttachment(binding, recordId, token, output) {
    return this.call('+record-download-attachment', [...this.coordinates(binding), '--record-id', recordId, '--file-token', token, '--output', './'+basename(output)], { exec: { cwd: dirname(output) } })
  }
  async updateStatus(binding, recordId, value, expected) {
    const status = binding.fields.find(f => f.id === binding.mapping.status)
    if (!status?.options?.some(o => o.name === value)) throw new Error('状态不在飞书已有选项中')
    const current = await this.record(binding, recordId)
    const before = cellText(current.fields[binding.mapping.status])
    if (before === value) return { before, after: value, unchanged: true }
    if (before !== expected) {
      throw Object.assign(new Error(`飞书状态已变为“${before}”，请重新预览后再同步`), {code:'STATUS_CONFLICT', currentStatus:before})
    }
    const result = await this.call('+record-batch-update', [...this.coordinates(binding), '--json', JSON.stringify({ update_records: { [recordId]: { [binding.mapping.status]: status.multiple ? [value] : value } } })])
    if (result.ignored_fields?.length) throw new Error('飞书忽略了写入字段，请检查权限及字段类型')
    const verified = await this.record(binding, recordId)
    if (cellText(verified.fields[binding.mapping.status]) !== value) throw new Error('状态写入后核验未通过，请刷新飞书记录，不要盲目重试')
    return { before, after: value, verifiedAt: new Date().toISOString() }
  }
}
