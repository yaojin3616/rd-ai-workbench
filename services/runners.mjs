import { spawn } from 'node:child_process'

function command(name, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(name, args, { ...options, shell: false })
    let stdout = ''; let stderr = ''
    const timeoutMs = Number(process.env.RD_RUN_TIMEOUT_MS || 30 * 60 * 1000)
    const timer = timeoutMs > 0 ? setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`${name} timed out after ${timeoutMs}ms`)) }, timeoutMs) : null
    child.stdout?.on('data', chunk => { stdout += chunk })
    child.stderr?.on('data', chunk => { stderr += chunk })
    child.on('error', error => { if (timer) clearTimeout(timer); reject(error) })
    child.on('close', code => { if (timer) clearTimeout(timer); code === 0 ? resolve({ code, stdout, stderr }) : reject(new Error(`${name} exited ${code}: ${stderr.slice(-2000)}`)) })
  })
}

export async function runCodex({ prompt, cwd }) {
  if (process.env.RD_EXECUTION_ENABLED !== 'true') return { mode: 'disabled', reason: 'RD_EXECUTION_ENABLED is not true' }
  const remote = process.env.CODEX_SSH_HOST
  const args = remote ? [remote, process.env.CODEX_BIN || 'codex', 'exec', '--json', prompt] : ['exec', '--json', prompt]
  const result = await command(remote ? (process.env.SSH_BIN || 'ssh') : (process.env.CODEX_BIN || 'codex'), args, { cwd: cwd || process.env.RD_WORKSPACE || process.cwd() })
  return { mode: 'codex', ...result }
}

export async function runDsh({ prompt, cwd }) {
  if (process.env.RD_EXECUTION_ENABLED !== 'true') return { mode: 'disabled', reason: 'RD_EXECUTION_ENABLED is not true' }
  const remote = process.env.DSH_SSH_HOST
  const container = process.env.DSH_DOCKER_CONTAINER
  const commandArgs = [process.env.DSH_BIN || 'dsh', '--profile', process.env.DSH_PROFILE || 'headless', prompt]
  const args = remote ? (container ? [remote, 'docker', 'exec', container, ...commandArgs] : [remote, ...commandArgs]) : commandArgs
  const result = await command(remote ? (process.env.SSH_BIN || 'ssh') : (process.env.DSH_BIN || 'dsh'), args, { cwd: cwd || process.env.RD_WORKSPACE || process.cwd() })
  return { mode: 'dsh', ...result }
}
