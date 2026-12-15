export const stages = ['待分析', '设计中', '待开发', '开发中', '待自测', '待评审', '待生产验证', '已完成']

const statusByStage = {
  待分析: ['未开始'],
  设计中: ['待讨论', '进行中'],
  待开发: ['设计已完成'],
  开发中: ['进行中'],
  待自测: ['待自测'],
  待评审: ['待评审', '自测完成'],
  待生产验证: ['待生产验证'],
  已完成: ['完成'],
}

export function stageFromFeishu(status, project, current) {
  if (!status) return undefined
  if (['完成','归档','不是 BUG','已不是bug','无法复现'].includes(status)) return '已完成'
  if (status === project?.feishu?.selfTestStatus || status === '自测完成') return '待评审'
  if (status === '进行中') {
    const field = project?.feishu?.fields?.find(field => field.id === project.feishu.mapping?.status)
    return current === '设计中' && !field?.options?.some(option => option.name === '待讨论') ? current : '开发中'
  }
  if (status === '待复现') return '待分析'
  return stages.find(stage => statusByStage[stage][0] === status)
}

export function feishuStatusFor(stage, project, options) {
  const configured = stage === '待评审' && project?.feishu?.selfTestStatus
  if (configured) return options.includes(configured) ? configured : undefined
  return statusByStage[stage]?.find(status => options.includes(status))
}

export function setLocalStage(task, stage, {forwardOnly = false, writeBack = true} = {}) {
  if (task.stage === stage || (forwardOnly && stages.indexOf(task.stage) >= stages.indexOf(stage))) return false
  task.stage = stage
  if (writeBack && task.source) {
    const previous = task.statusSync
    task.statusSync = {
      state: 'pending', stage,
      expected: previous && previous.state !== 'verified' ? previous.expected : task.source.status,
    }
  }
  return true
}

export function acceptFeishuStage(task, project, status) {
  if (task.statusSync && task.statusSync.state !== 'verified') {
    const sync = task.statusSync
    if (sync.target && status === sync.target) task.statusSync = {...sync, state:'verified', message:undefined}
    else if (status !== sync.expected) {
      task.statusSync = {...sync, state:'conflict', message:'飞书已更新为「'+status+'」'}
    }
    return
  }
  const stage = stageFromFeishu(status, project, task.stage)
  if (stage) task.stage = stage
}
