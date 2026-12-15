import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import { cliEnv, findCli } from './feishu.mjs'

const exec = promisify(execFile)
const version = '1.0.100'
const checksums = {
  'darwin-arm64': 'd068a27f608335016a8a7fb1b3cd1fccfb96bda92075a027e2bf1c4c23134e30',
  'darwin-amd64': '7f5d442e5da3ae62b03a5b552880b651637b16b2eed91b588afaca6d72a6643a',
  'linux-arm64': '166e95ffaec34f82123f50316480250329884c09e71a6f92313047e2c5c3fa5d',
  'linux-amd64': 'cd7363f731c9e5dd2becd909837922cffea8aad229d581a84eb13c6aa0ce6808',
  'windows-arm64': '69bdaad4925567165086109b2ee02352dc81dc6b90e994095b14638e5cb8709e',
  'windows-amd64': '93118ca1992b4e5f1a40c14301f6fbde703d5e9160a9113099e409b4bd1c1d8d',
}
const windows = process.platform === 'win32'
const platform = windows ? 'windows' : process.platform
const release = platform + '-' + (process.arch === 'x64' ? 'amd64' : process.arch)
const binary = windows ? 'lark-cli.exe' : 'lark-cli'
const timeout = 10 * 60 * 1000
const cliOptions = { env: cliEnv, windowsHide: true }
const scopes = ['base:app:read', 'base:block:read', 'base:field:read', 'base:record:read', 'base:record:update', 'wiki:node:retrieve']
export const managedCli = root => join(root, 'bin', binary)

async function installCli(target) {
  if (!checksums[release]) throw new Error('当前系统架构暂无 lark-cli 安装包')
  const asset = `lark-cli-${version}-${release}.${windows ? 'zip' : 'tar.gz'}`
  const url = `https://github.com/larksuite/cli/releases/download/v${version}/${asset}`
  const response = await fetch(url, { signal: AbortSignal.timeout(90000) })
  if (!response.ok) throw new Error('无法下载 lark-cli，请检查网络后重试')
  const archive = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(archive).digest('hex') !== checksums[release]) throw new Error('lark-cli 安装包校验失败')
  await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  const temp = await mkdtemp(join(dirname(target), '.install-'))
  try {
    const archivePath = join(temp, asset)
    await writeFile(archivePath, archive)
    const { stdout: files } = await exec('tar', ['-tf', archivePath], { timeout: 10000 })
    const entry = files.split(/\r?\n/).find(path => path === binary || path === './' + binary)
    if (!entry) throw new Error('安装包中没有 lark-cli 程序')
    const { stdout } = await exec('tar', ['-xOf', archivePath, entry], { encoding: 'buffer', maxBuffer: 100 * 1024 * 1024, timeout: 20000 })
    const staged = join(temp, binary)
    await writeFile(staged, stdout, { mode: 0o755 })
    await exec(staged, ['--version'], { ...cliOptions, timeout: 5000 })
    await rename(staged, target)
  } finally { await rm(temp, { recursive: true, force: true }) }
}

function linkFrom(text) {
  const value = text.trim()
  if (/\s/.test(value)) return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && /(^|\.)(feishu\.cn|larksuite\.com|larkoffice\.com)$/.test(url.hostname)) return value
  } catch {}
  return null
}

export class FeishuSetup {
  constructor(root, feishu) {
    this.bin = managedCli(root)
    this.feishu = feishu
    this.state = { phase: 'unchecked' }
  }
  snapshot() {
    if (this.state.phase === 'authorize' && this.state.expiresAt <= Date.now()) {
      this.deviceCode = null
      this.state = { phase: 'needsAuthorization', error: '授权已过期，请重新发起' }
    }
    return this.state
  }
  async check() {
    const bin = await findCli(this.bin)
    if (!bin) return { phase: 'missing' }
    try {
      const identity = await this.feishu.identity({ bin })
      return { phase: 'connected', name: identity.name }
    } catch (error) {
      if (error.code === 'not_configured') return { phase: 'needsApp' }
      if (error.code === 'user_not_verified' || error.code === 'not_logged_in' || error.code === 'token_expired') return { phase: 'needsAuthorization' }
      throw new Error('飞书连接验证失败，请检查本机配置或网络')
    }
  }
  start(action) {
    if (this.job) throw new Error('飞书连接操作正在进行')
    const previous = this.snapshot()
    const allowed = {
      check: ['unchecked', 'missing', 'needsApp', 'needsAuthorization', 'connected'],
      install: ['missing'],
      initialize: ['needsApp'],
      authorize: ['connected', 'needsAuthorization'],
      complete: ['authorize'],
    }
    if (!allowed[action]?.includes(previous.phase)) throw new Error('请先检查当前飞书连接状态')
    this.state = { ...previous, phase: 'working', action, error: undefined }
    this.job = this.run(action, previous).catch(error => {
      this.state = {
        phase: action === 'complete' ? 'needsAuthorization' : previous.phase,
        error: error.uiMessage || {
          check: '飞书连接验证失败，请检查本机配置或网络',
          install: 'lark-cli 安装失败，请检查网络、系统归档工具和目录权限后重试',
          initialize: '飞书应用初始化失败或已过期，请重试',
          authorize: '无法发起飞书授权，请检查应用权限或网络',
          complete: '飞书授权未完成或已过期，请重新发起',
        }[action],
      }
    }).finally(() => { this.job = null })
    return this.snapshot()
  }
  async run(action, previous) {
    if (action === 'install') await installCli(this.bin)
    if (action === 'initialize') await this.initialize()
    if (action === 'authorize') {
      const result = await this.feishu.run(['auth', 'login', '--scope', scopes.join(' '), '--no-wait', '--json'])
      const url = linkFrom(result.verification_url || '')
      if (!url || typeof result.device_code !== 'string' || !result.device_code || !(result.expires_in > 0)) throw new Error('invalid authorization response')
      const expiresAt = Date.now() + result.expires_in * 1000
      this.state = { phase: 'authorize', url, qr: await this.qrcode(url), expiresAt }
      this.deviceCode = result.device_code
      return
    }
    if (action === 'complete') {
      const deviceCode = this.deviceCode
      this.deviceCode = null
      if (!deviceCode) throw new Error('expired authorization')
      await this.feishu.run(['auth', 'login', '--device-code', deviceCode, '--json'], {
        exec: { timeout: Math.max(1, Math.min(timeout, previous.expiresAt - Date.now())) },
      })
    }
    try { this.state = await this.check() } catch {
      this.state = { phase:'unchecked', error:'飞书连接验证失败，请重新检查本机授权' }
    }
  }
  async qrcode(url) {
    const temp = await mkdtemp(join(tmpdir(), 'dsh-lark-qr-'))
    try {
      await this.feishu.run(['auth', 'qrcode', url, '--output', 'qr.png'], { exec: { cwd: temp, timeout: 10000 } })
        .catch(async () => {
          // Older CLI versions print a status line instead of JSON.
          await readFile(join(temp, 'qr.png'))
        })
      return 'data:image/png;base64,' + (await readFile(join(temp, 'qr.png'))).toString('base64')
    } finally { await rm(temp, { recursive: true, force: true }) }
  }
  async initialize() {
    const bin = await findCli(this.bin)
    if (!bin) throw new Error('lark-cli missing')
    const child = spawn(bin, ['config', 'init', '--new'], { ...cliOptions, timeout, stdio: ['ignore', 'ignore', 'pipe'] })
    this.registration = child
    let challenge
    const lines = createInterface({ input: child.stderr })
    lines.on('line', line => {
      if (challenge) return
      const url = linkFrom(line)
      if (!url) return
      this.state = { phase: 'register', url }
      challenge = this.qrcode(url).then(qr => { this.state = { phase: 'register', url, qr } }).catch(() => {})
    })
    try {
      const code = await new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('close', resolve)
      })
      await challenge
      if (code !== 0) throw new Error('app initialization failed')
    } finally { this.registration = null; lines.close() }
  }
  dispose() {
    this.registration?.kill()
    this.deviceCode = null
  }
}
