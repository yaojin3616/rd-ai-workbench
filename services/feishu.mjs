const apiRoot = process.env.FEISHU_API_ROOT || 'https://open.feishu.cn/open-apis'
let cachedToken = { value: '', expiresAt: 0 }

async function request(path, options = {}) {
  const response = await fetch(`${apiRoot}${path}`, { ...options, headers: { 'content-type': 'application/json', ...(options.headers || {}) } })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.code) throw new Error(`feishu ${response.status} ${data.msg || response.statusText}`)
  return data
}

export async function tenantToken() {
  if (cachedToken.value && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value
  if (!process.env.FEISHU_APP_ID || !process.env.FEISHU_APP_SECRET) throw new Error('FEISHU_APP_ID/FEISHU_APP_SECRET not configured')
  const data = await request('/auth/v3/tenant_access_token/internal', { method: 'POST', body: JSON.stringify({ app_id: process.env.FEISHU_APP_ID, app_secret: process.env.FEISHU_APP_SECRET }) })
  cachedToken = { value: data.tenant_access_token, expiresAt: Date.now() + Number(data.expire || 3600) * 1000 }
  return cachedToken.value
}

function authHeaders(token) { return { Authorization: `Bearer ${token}` } }

export async function listAssignedTasks() {
  const token = await tenantToken()
  const app = process.env.FEISHU_BASE_TOKEN; const table = process.env.FEISHU_TABLE_ID
  if (!app || !table) throw new Error('FEISHU_BASE_TOKEN/FEISHU_TABLE_ID not configured')
  const ownerField = process.env.FEISHU_OWNER_FIELD || '负责人'; const titleField = process.env.FEISHU_TITLE_FIELD || '事项'; const typeField = process.env.FEISHU_KIND_FIELD || '类型'; const priorityField = process.env.FEISHU_PRIORITY_FIELD || '优先级'; const idField = process.env.FEISHU_EXTERNAL_ID_FIELD || ''
  const ownerId = process.env.FEISHU_OWNER_OPEN_ID
  const active = new Set((process.env.FEISHU_ACTIVE_STATES || '未开始,进行中,待生产验证,待自测,待评审,待复现').split(',').map(x => x.trim()).filter(Boolean))
  const scalar = value => Array.isArray(value) ? value[0] : value
  const items = []; let pageToken = ''
  do {
    const query = new URLSearchParams({ page_size: '100' }); if (pageToken) query.set('page_token', pageToken)
    const data = await request(`/bitable/v1/apps/${encodeURIComponent(app)}/tables/${encodeURIComponent(table)}/records?${query}`, { headers: authHeaders(token) })
    items.push(...(data.data?.items || [])); pageToken = data.data?.has_more ? data.data?.page_token || '' : ''
    if (data.data?.has_more && !pageToken) throw new Error('Feishu pagination returned has_more without page_token')
  } while (pageToken)
  return items.map(record => {
    const fields = record.fields || {}; const owners = Array.isArray(fields[ownerField]) ? fields[ownerField] : []
    return { id: idField ? scalar(fields[idField]) || record.record_id : record.record_id, record_id: record.record_id, title: scalar(fields[titleField]) || '未命名任务', kind: scalar(fields[typeField]) || (String(scalar(fields[titleField]) || '').match(/bug/i) ? 'Bug' : '需求'), priority: scalar(fields[priorityField]) || 'P2', state: scalar(fields[process.env.FEISHU_STATUS_FIELD || '状态']) || '', owner: owners.map(x => x.name || x.id).join(', '), ownerIds: owners.map(x => x.id) }
  }).filter(item => (!ownerId || item.ownerIds.includes(ownerId)) && (!item.state || active.has(item.state)))
}

export async function askHuman({ text, externalId }) {
  const token = await tenantToken(); const receiveId = process.env.HUMAN_CHECKPOINT_OPEN_ID
  if (!receiveId) throw new Error('HUMAN_CHECKPOINT_OPEN_ID not configured')
  const data = await request('/im/v1/messages?receive_id_type=open_id', { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ receive_id: receiveId, msg_type: 'text', content: JSON.stringify({ text: `[研发工作台 checkpoint]\n${text}\n\n请回复：批准 ${externalId} 或 拒绝 ${externalId}` }) }) })
  return { messageId: data.data?.message_id, chatId: data.data?.chat_id, sentAt: Date.now() }
}

export async function pollHuman({ chatId, sentAt }) {
  if (!chatId) return null
  const token = await tenantToken(); const query = new URLSearchParams({ container_id_type: 'chat', container_id: chatId, page_size: '50', sort_type: 'ByCreateTimeAsc' })
  const data = await request(`/im/v1/messages?${query}`, { headers: authHeaders(token) })
  const sender = process.env.HUMAN_CHECKPOINT_OPEN_ID
  for (const message of data.data?.items || []) {
    const created = Number(message.create_time || 0)
    if (created && created < sentAt) continue
    if (sender && message.sender?.id !== sender) continue
    const content = typeof message.body?.content === 'string' ? message.body.content : JSON.stringify(message.body?.content || '')
    if (/批准|同意|继续|approve|approved/i.test(content)) return { approved: true, content }
    if (/拒绝|暂停|不同意|reject|denied/i.test(content)) return { approved: false, content }
  }
  return null
}
