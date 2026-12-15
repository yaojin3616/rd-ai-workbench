import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { SKILL_NAME } from './executor.mjs'

const exec = promisify(execFile)
export const developmentSkill = {
  id: SKILL_NAME,
  name: '任务开发与验证',
  description: '按设计实现，在任务分支运行验证并交付验收。',
}

export function pullRequestLinks(value) {
  const matches = String(value || '').matchAll(/https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9][0-9]*)(?=$|[/?#\s),，;；>\]])/gi)
  const links = new Map()
  for (const [, owner, repo, number] of matches) {
    if ([owner,repo].some(segment => segment === '.' || segment === '..')) continue
    const url = `https://github.com/${owner}/${repo}/pull/${number}`
    links.set(url.toLowerCase(), url)
  }
  return [...links.values()]
}

export const taskPullRequests = task => pullRequestLinks([task.pr, ...(task.pullRequests || [])].join('\n'))
const ghOptions = { timeout: 12000, maxBuffer: 2 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1' } }

export async function mergedTaskPullRequest(task,head) {
  for(const url of taskPullRequests(task)){
    if(!url.toLowerCase().startsWith(task.environment.github.toLowerCase()+'/pull/'))continue
    const {stdout}=await exec('gh',['pr','view',url,'--json','state,headRefOid,headRefName,baseRefName,mergeCommit'],ghOptions)
    const pr=JSON.parse(stdout)
    if(pr.state==='MERGED'&&pr.headRefOid===head&&pr.headRefName===task.environment.branch&&
      pr.baseRefName===task.environment.baseBranch&&/^[a-f0-9]{40,64}$/i.test(pr.mergeCommit?.oid||''))return pr.mergeCommit.oid
  }
  return null
}

export async function ensureDraftPullRequest({task, project, push}) {
  const {branch, baseBranch} = task.environment
  const repo = project.github.replace('https://github.com/', '')
  const options = {...ghOptions,cwd:task.environment.path}
  const gh = async args => (await exec('gh', args, options)).stdout.trim()
  const find = async () => {
    const matches = JSON.parse(await gh(['pr','list','--repo',repo,'--state','all','--head',branch,
      '--json','url,state,isDraft,baseRefName,headRepositoryOwner,headRepository']))
      .filter(pr => pr.headRepositoryOwner?.login?.toLowerCase() === repo.split('/')[0].toLowerCase() &&
        pr.headRepository?.name?.toLowerCase() === repo.split('/')[1].toLowerCase())
    const open = matches.find(pr => pr.state === 'OPEN')
    if (open?.baseRefName === baseBranch && open.isDraft) return open.url
    if (matches.length) throw new Error('任务分支已有 PR，请核对目标分支和草稿状态')
  }
  const existing = await find()
  await push()
  if (existing) return existing
  try {
    return await gh(['pr','create','--repo',repo,'--draft','--base',baseBranch,'--head',branch,
      '--title='+task.title.replace(/\s+/g,' ').slice(0,240),
      '--body',`工作台任务 ${task.id}\n\n目标版本 ${task.environment.version || task.version}`])
  } catch {
    const recovered = await find()
    if (recovered) return recovered
    throw new Error('GitHub 未能创建 WIP PR，请检查仓库权限、目标分支和推送结果')
  }
}

export async function readyPullRequest(url) {
  try { await exec('gh', ['pr', 'ready', url], ghOptions) }
  catch { throw new Error('无法在 GitHub 结束 WIP，请检查权限或刷新 PR 状态') }
}

async function changedFiles(environment) {
  if (!environment?.path || !/^[a-f0-9]{40,64}$/i.test(environment.base || '')) return []
  const run = async args => (await exec('git', ['-C', environment.path, ...args], {
    timeout: 5000, maxBuffer: 2 * 1024 * 1024,
  })).stdout.split('\0').filter(Boolean)
  try {
    return [...new Set([
      ...await run(['diff', '--no-ext-diff', '--name-only', '-z', environment.base, '--']),
      ...await run(['ls-files', '--others', '--exclude-standard', '-z']),
    ])]
  } catch { return [] }
}

export async function readDelivery(task) {
  const links = taskPullRequests(task).slice(0, 40)
  const pullRequests = []
  // Limit simultaneous GitHub requests and preserve source order.
  for (let i = 0; i < links.length; i += 5) {
    pullRequests.push(...await Promise.all(links.slice(i, i + 5).map(async url => {
      try {
        const { stdout } = await exec('gh', ['pr', 'view', url, '--json',
          'title,state,isDraft,reviewDecision,statusCheckRollup,headRefName,files'], ghOptions)
        const { title, state, isDraft, reviewDecision, statusCheckRollup, headRefName, files } = JSON.parse(stdout)
        const checks = (statusCheckRollup || []).map(check => check.conclusion || check.state || check.status)
        const ci = checks.some(value => ['FAILURE','ERROR','CANCELLED','TIMED_OUT','ACTION_REQUIRED','STARTUP_FAILURE','STALE'].includes(value)) ? 'failed'
          : checks.some(value => !['SUCCESS','NEUTRAL','SKIPPED'].includes(value)) ? 'pending'
            : checks.length ? 'passed' : 'none'
        return { url, title, state, isDraft, reviewDecision, headRefName, ci, files: (files || []).map(file => file.path) }
      } catch { return { url, state: 'UNKNOWN' } }
    })))
  }
  const files = [...new Set([...await changedFiles(task.environment), ...pullRequests.flatMap(pr => pr.files || [])])]
  return { skill: developmentSkill, pullRequests, files: files.slice(0, 150), fileCount: files.length }
}
