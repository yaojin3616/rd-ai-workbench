import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const manifest = JSON.parse(await readFile(`${root}/package.json`, 'utf8'))
const workbench = JSON.parse(await readFile(`${root}/workbench.json`, 'utf8'))
if (workbench.version !== manifest.version || workbench.entry !== manifest.exports['./client']) {
  throw new Error('workbench.json 的版本和客户端入口必须与 package.json 一致')
}
const source=await readFile(`${root}/src/client.js`,'utf8')
await writeFile(`${root}/src/client.js`,source.replace(/const workbenchVersion = '[^']*'/, `const workbenchVersion = '${manifest.version}'`))
execFileSync(process.execPath, ['--check', `${root}/src/client.js`], { stdio: 'inherit' })
await mkdir(`${root}/lib`, { recursive: true })
await copyFile(`${root}/src/client.js`, `${root}/lib/client.js`)
console.log('built lib/client.js')
